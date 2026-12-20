import { SYNC_PROTOCOL_VERSION, SYNC_RESULTS, SYNC_STATES } from '@sms/shared';
import { api } from '../services/apiClient.js';
import { isReachable } from './connectivity.js';
import { updateProfile } from './deviceDb.js';
import { ENTITY_STORES, saveSnapshot } from './schoolDb.js';
import { unsyncedCount } from './repository.js';
import { requestPersistence } from './storage.js';

/**
 * Client side of the synchronisation engine (docs/SYNC_STRATEGY.md). One run:
 *   1. renew the device registration and offline grant,
 *   2. check protocol compatibility (GET /sync/status),
 *   3. PUSH the outbox in order (one operation per record per round, so a record's later edits
 *      are rebased on the version the server confirmed), with retry back-off,
 *   4. download: BOOTSTRAP once, then PULL from the stored cursor; cursor and records are written
 *      in one Dexie transaction, so a crash never skips or half-applies a page,
 *   5. reconcile conflicts that reviewers resolved on the server,
 *   6. refresh the saved dashboard / school views.
 * Local changes that are not yet confirmed are never overwritten by downloaded data; the server
 * copy is kept beside them in `_server` until the change is confirmed, discarded or resolved.
 */
export const SYNC_STATUS = Object.freeze({
  IDLE: 'IDLE',
  SYNCING: 'SYNCING',
  SYNC_COMPLETE: 'SYNC_COMPLETE',
  SYNC_FAILED: 'SYNC_FAILED',
  CONFLICTS_PENDING: 'CONFLICTS_PENDING',
});

const S = SYNC_STATES;
const PUSH_BATCH = 50;
const MAX_PUSH_ROUNDS = 25;
const PULL_LIMIT = 200;
const BOOTSTRAP_LIMIT = 500;

/** Back-off: 5 s, 15 s, 45 s … capped at 15 min, with ±20 % jitter (SYNC_STRATEGY §6). */
export function retryDelay(retryCount, random = Math.random) {
  const base = Math.min(15 * 60_000, 5_000 * 3 ** Math.max(0, retryCount - 1));
  return Math.round(base * (0.8 + random() * 0.4));
}

let inFlight = 0;
/** True while a sync run is writing; service-worker updates wait for this to be false. */
export const isSyncInFlight = () => inFlight > 0;

const deviceLabel = () => {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
};

const storeFor = (db, entityType) => {
  const name = ENTITY_STORES[entityType];
  return name ? db[name] : null;
};
const BLOCKING = [S.CONFLICTED, S.REJECTED];
const UNCONFIRMED = [S.SAVED_LOCALLY, S.PENDING, S.SYNCING, S.FAILED, S.CONFLICTED, S.REJECTED];

/** A server record as stored locally: confirmed, with its own server copy. */
const confirmed = (entityType, record, schoolId, local) => ({
  ...record,
  ...(/^(school|academic|timetable|grading)\.|\.settings$|^exam(\.paper)?$|^payment\.method$/.test(
    entityType,
  ) && {
    entityType,
  }),
  // Indexed field: Dexie leaves records without it out of ordered lists.
  createdAtLocal:
    local?.createdAtLocal ?? (record.createdAt ? Date.parse(record.createdAt) : Date.now()),
  schoolId,
  _syncState: S.CONFIRMED,
  _baseVersion: record.version,
  _server: record,
});

// ── Push ─────────────────────────────────────────────────────────────────────────────────
/**
 * Operations to send now: oldest first, at most one per record, none for a record whose
 * earlier operation is waiting for review (conflict or rejection), none still backing off.
 */
export async function nextBatch(db, now = Date.now(), limit = PUSH_BATCH) {
  const ops = await db.outbox.orderBy('createdAtLocal').toArray();
  const taken = new Set();
  const batch = [];
  for (const op of ops) {
    const key = `${op.entityType}:${op.entityId}`;
    // The first op of each record decides: later ones wait for it, whatever its state.
    if (taken.has(key)) continue;
    taken.add(key);
    if (BLOCKING.includes(op.status)) continue;
    if (op.status === S.FAILED && op.nextRetryAt && op.nextRetryAt > now) continue;
    if (![S.PENDING, S.FAILED, S.SYNCING].includes(op.status)) continue;
    batch.push(op);
    if (batch.length >= limit) break;
  }
  return batch;
}

const wire = (op) => ({
  opId: op.opId,
  schoolId: op.schoolId,
  userId: op.userId,
  deviceId: op.deviceId,
  entityType: op.entityType,
  entityId: op.entityId,
  opType: op.opType,
  payload: op.payload,
  baseVersion: op.opType === 'CREATE' ? null : op.baseVersion,
  dependsOn: op.dependsOn ?? [],
  createdAtLocal: op.createdAtLocal,
});

async function setRecordState(db, op, patch) {
  const store = storeFor(db, op.entityType);
  if (!store) return;
  const rec = await store.get(op.entityId);
  if (rec) await store.put({ ...rec, ...patch });
}

/** Applies the server's answers for one batch in a single local transaction. */
export async function applyPushResults(db, sent, results, now = Date.now()) {
  const stores = [...new Set(sent.map((o) => ENTITY_STORES[o.entityType]).filter(Boolean))];
  await db.transaction('rw', [db.outbox, db.conflicts, ...stores.map((s) => db[s])], async () => {
    for (const op of sent) {
      const r = results.find((x) => x.opId === op.opId);
      if (!r) continue;
      if (r.status === SYNC_RESULTS.APPLIED || r.status === SYNC_RESULTS.DUPLICATE) {
        await db.outbox.delete(op.opId);
        // Later queued edits of this record were based on the version this op started from.
        const later = await db.outbox
          .where('[entityType+entityId]')
          .equals([op.entityType, op.entityId])
          .toArray();
        for (const next of later) {
          await db.outbox.update(next.opId, { baseVersion: r.serverVersion });
        }
        const store = storeFor(db, op.entityType);
        if (store && r.serverRecord) {
          const local = await store.get(op.entityId);
          if (later.length && local) {
            // More local edits on top: keep them, remember the server copy.
            await store.put({
              ...local,
              version: r.serverVersion,
              _baseVersion: r.serverVersion,
              _server: r.serverRecord,
            });
          } else {
            await store.put(confirmed(op.entityType, r.serverRecord, op.schoolId, local));
          }
        }
      } else if (r.status === SYNC_RESULTS.CONFLICT) {
        await db.outbox.update(op.opId, {
          status: S.CONFLICTED,
          lastError: r.code ?? 'CONFLICT',
          conflictId: r.conflictId,
        });
        await db.conflicts.put({
          id: r.conflictId,
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          reason: r.code,
          serverRecord: r.serverRecord ?? null,
          status: 'OPEN',
          createdAtLocal: now,
        });
        await setRecordState(db, op, {
          _syncState: S.CONFLICTED,
          ...(r.serverRecord && { _server: r.serverRecord }),
        });
      } else if (r.status === SYNC_RESULTS.REJECTED) {
        await db.outbox.update(op.opId, {
          status: S.REJECTED,
          lastError: r.message ?? r.code ?? 'Rejected',
          errorCode: r.code ?? null,
        });
        await setRecordState(db, op, { _syncState: S.REJECTED });
      } else {
        const retryCount = (op.retryCount ?? 0) + 1;
        await db.outbox.update(op.opId, {
          status: S.FAILED,
          retryCount,
          nextRetryAt: now + retryDelay(retryCount),
          lastError: r.message ?? r.code ?? 'Try again later',
        });
        await setRecordState(db, op, { _syncState: S.FAILED });
      }
    }
  });
}

async function markSending(db, ops) {
  await db.transaction('rw', db.outbox, async () => {
    for (const op of ops) await db.outbox.update(op.opId, { status: S.SYNCING });
  });
}

/** A request that never got an answer: back to FAILED with back-off (same opId on retry). */
async function markUnsent(db, ops, message, now = Date.now()) {
  await db.transaction('rw', db.outbox, async () => {
    for (const op of ops) {
      const retryCount = (op.retryCount ?? 0) + 1;
      await db.outbox.update(op.opId, {
        status: S.FAILED,
        retryCount,
        nextRetryAt: now + retryDelay(retryCount),
        lastError: message,
      });
    }
  });
}

async function pushAll(db, headers, onProgress) {
  let sent = 0;
  const total = await db.outbox.where('status').anyOf([S.PENDING, S.FAILED, S.SYNCING]).count();
  for (let round = 0; round < MAX_PUSH_ROUNDS; round++) {
    const batch = await nextBatch(db);
    if (!batch.length) break;
    await markSending(db, batch);
    let res;
    try {
      res = await api('/sync/push', {
        method: 'POST',
        headers,
        body: { protocolVersion: SYNC_PROTOCOL_VERSION, operations: batch.map(wire) },
      });
    } catch (err) {
      await markUnsent(db, batch, err.message);
      throw err;
    }
    await applyPushResults(db, batch, res.data.results);
    sent += batch.length;
    onProgress?.({ phase: 'push', done: Math.min(sent, total), total });
    // Everything still waiting is backing off or blocked: stop instead of spinning.
    if (res.data.results.every((r) => r.status === SYNC_RESULTS.DEFERRED)) break;
  }
  return sent;
}

// ── Download ─────────────────────────────────────────────────────────────────────────────
/** Writes downloaded records, never replacing a local change that is not confirmed yet. */
export async function applyRecords(db, changes) {
  for (const c of changes) {
    const store = storeFor(db, c.entityType);
    if (!store) continue;
    const local = await store.get(c.entityId);
    const pending = local && UNCONFIRMED.includes(local._syncState);
    if (c.op === 'DELETE') {
      if (!pending) await store.delete(c.entityId);
      continue;
    }
    if (pending) {
      await store.put({ ...local, _server: c.record });
    } else if (!local || (local.version ?? 0) <= c.record.version) {
      await store.put(confirmed(c.entityType, c.record, db.schoolId, local));
    }
  }
}

const touchedStores = (db) => [...new Set(Object.values(ENTITY_STORES))].map((s) => db[s]);

async function bootstrap(db, headers, onProgress) {
  const start = await api('/sync/bootstrap', { headers });
  const { cursor, entityTypes } = start.data;
  let done = 0;
  for (const entityType of entityTypes) {
    let after = null;
    do {
      const q = new URLSearchParams({ entityType, limit: String(BOOTSTRAP_LIMIT) });
      if (after) q.set('after', after);
      const page = await api(`/sync/bootstrap?${q}`, { headers });
      await db.transaction('rw', touchedStores(db), () =>
        applyRecords(
          db,
          page.data.items.map((record) => ({
            entityType,
            entityId: record.id,
            op: 'UPSERT',
            record,
          })),
        ),
      );
      done += page.data.items.length;
      onProgress?.({ phase: 'download', done });
      after = page.data.next;
    } while (after);
  }
  // Only now: an interrupted bootstrap starts again rather than pulling from a half download.
  await db.meta.put({ key: 'pullCursor', value: cursor, bootstrappedAt: Date.now() });
}

async function pullAll(db, headers, onProgress) {
  let received = 0;
  for (;;) {
    const cursor = (await db.meta.get('pullCursor'))?.value;
    const q = new URLSearchParams({ limit: String(PULL_LIMIT) });
    if (cursor) q.set('cursor', cursor);
    const res = await api(`/sync/pull?${q}`, { headers });
    const { changes, cursor: next, hasMore } = res.data;
    await db.transaction('rw', [db.meta, ...touchedStores(db)], async () => {
      await applyRecords(db, changes);
      await db.meta.put({ key: 'pullCursor', value: next, pulledAt: Date.now() });
    });
    received += changes.length;
    onProgress?.({ phase: 'download', done: received });
    if (!hasMore) return received;
  }
}

// ── Conflicts resolved elsewhere ────────────────────────────────────────────────────────
/**
 * Conflicts of this device's operations that a reviewer has resolved: the queued operation is
 * done; the record takes the server copy (which already reflects the chosen resolution).
 */
export async function reconcileConflicts(db, serverConflicts) {
  const byId = new Map(serverConflicts.map((c) => [c.id, c]));
  const local = await db.conflicts.toArray();
  const stores = [...new Set(local.map((c) => ENTITY_STORES[c.entityType]).filter(Boolean))];
  let settled = 0;
  await db.transaction('rw', [db.outbox, db.conflicts, ...stores.map((s) => db[s])], async () => {
    for (const c of local) {
      const server = byId.get(c.id);
      if (!server) continue;
      if (server.status !== 'RESOLVED') {
        await db.conflicts.put({ ...c, ...server, opId: c.opId, createdAtLocal: c.createdAtLocal });
        continue;
      }
      await db.outbox.delete(c.opId);
      await db.conflicts.delete(c.id);
      settled += 1;
      const store = storeFor(db, c.entityType);
      const rec = store && (await store.get(c.entityId));
      if (!rec) continue;
      const stillQueued = await db.outbox
        .where('[entityType+entityId]')
        .equals([c.entityType, c.entityId])
        .count();
      const serverCopy = rec._server ?? c.serverRecord;
      if (stillQueued || !serverCopy) await store.put({ ...rec, _syncState: S.PENDING });
      else await store.put(confirmed(c.entityType, serverCopy, db.schoolId, rec));
    }
  });
  return settled;
}

/** Manual "Retry": failed operations are sent at the next run instead of waiting. */
export async function retryFailed(db) {
  const failed = await db.outbox.where('status').equals(S.FAILED).toArray();
  await db.transaction('rw', db.outbox, async () => {
    for (const op of failed) await db.outbox.update(op.opId, { nextRetryAt: null });
  });
  return failed.length;
}

/**
 * Gives up a rejected change: the operation is removed and the record goes back to the last
 * server copy (or disappears if the server never had it). Later queued changes of the same
 * record are discarded with it, because they were built on top of it.
 */
export async function discardOperation(db, opId) {
  const op = await db.outbox.get(opId);
  if (!op) return;
  const store = storeFor(db, op.entityType);
  await db.transaction('rw', [db.outbox, db.conflicts, ...(store ? [store] : [])], async () => {
    const chain = await db.outbox
      .where('[entityType+entityId]')
      .equals([op.entityType, op.entityId])
      .filter((o) => o.createdAtLocal >= op.createdAtLocal)
      .toArray();
    await db.outbox.bulkDelete(chain.map((o) => o.opId));
    if (op.conflictId) await db.conflicts.delete(op.conflictId);
    if (!store) return;
    const rec = await store.get(op.entityId);
    if (!rec) return;
    const remaining = await db.outbox
      .where('[entityType+entityId]')
      .equals([op.entityType, op.entityId])
      .count();
    if (remaining) return;
    if (rec._server) await store.put(confirmed(op.entityType, rec._server, db.schoolId, rec));
    else await store.delete(op.entityId);
  });
}

/** A run interrupted mid-push (tab closed) leaves SYNCING ops: they are simply sent again. */
async function recoverInterrupted(db) {
  const stuck = await db.outbox.where('status').equals(S.SYNCING).toArray();
  if (!stuck.length) return;
  await db.transaction('rw', db.outbox, async () => {
    for (const op of stuck) await db.outbox.update(op.opId, { status: S.PENDING });
  });
}

/** Whether an operation is ready to be sent now. */
export async function hasDueOperations(db, now = Date.now()) {
  return (await nextBatch(db, now, 1)).length > 0;
}

/**
 * One sync run for the active school. Returns { status, lastSyncAt?, error?, pending,
 * conflicts, failed, pushed?, received?, revoked? }. Never throws.
 */
export async function runSync({ db, profile, me, onProgress }) {
  const counts = async () => {
    try {
      return {
        pending: await unsyncedCount(db),
        conflicts: await db.outbox.where('status').equals(S.CONFLICTED).count(),
        failed: await db.outbox.where('status').anyOf([S.FAILED, S.REJECTED]).count(),
      };
    } catch {
      return { pending: 0, conflicts: 0, failed: 0 };
    }
  };
  if (me.offlineSession || !isReachable()) {
    return {
      status: SYNC_STATUS.SYNC_FAILED,
      error: 'No connection to the server',
      ...(await counts()),
    };
  }
  inFlight += 1;
  try {
    await recoverInterrupted(db);

    // 1. Device registration: offline grant + permission snapshot for this device.
    let grant = null;
    try {
      const res = await api('/sync/devices', {
        method: 'POST',
        body: { deviceId: profile.deviceId, label: deviceLabel() },
      });
      grant = res.data;
    } catch (err) {
      if (err.code === 'DEVICE_REVOKED') {
        await updateProfile(profile.schoolId, profile.userId, {
          revoked: true,
          grant: null,
          lastOnlineAt: Date.now(),
        });
        return {
          status: SYNC_STATUS.SYNC_FAILED,
          error: 'This device was removed',
          revoked: true,
          ...(await counts()),
        };
      }
      throw err;
    }
    const now = Date.now();
    const patch = {
      revoked: false,
      context: grant.context,
      grant: {
        issuedAt: grant.issuedAt,
        expiresAt: grant.expiresAt,
        offlineDays: grant.offlineDays,
      },
      lastOnlineAt: now,
      lastUsedAt: now,
    };
    // Ask once for persistent storage, after the user has signed in (never on first paint).
    if (profile.persisted == null) patch.persisted = await requestPersistence();
    await updateProfile(profile.schoolId, profile.userId, patch);
    await db.context.put({ key: 'me', ...grant.context, savedAt: now });

    const headers = { 'X-Device-Id': profile.deviceId };
    // 2. Compatibility.
    const status = await api('/sync/status', { headers });
    if (status.data.minClientProtocolVersion > SYNC_PROTOCOL_VERSION) {
      return {
        status: SYNC_STATUS.SYNC_FAILED,
        error: 'Update the app to synchronise',
        ...(await counts()),
      };
    }

    // 3. Upload, 4. download, 5. conflicts resolved by reviewers.
    let pushed = await pushAll(db, headers, onProgress);
    if (!(await db.meta.get('pullCursor'))) await bootstrap(db, headers, onProgress);
    let received = await pullAll(db, headers, onProgress);
    const conflicts = await api('/sync/conflicts?status=ALL&limit=200');
    const settled = await reconcileConflicts(
      db,
      conflicts.data.filter((c) => c.mine),
    );
    // Changes that waited behind a now-settled conflict go out in this same run.
    if (settled > 0 && (await hasDueOperations(db))) {
      pushed += await pushAll(db, headers, onProgress);
      received += await pullAll(db, headers, onProgress);
    }

    // 6. Saved copies of the views the API offers today.
    if (new Set(me.permissions).has('school.read')) {
      const [school, dashboard] = await Promise.all([api('/school'), api('/dashboard')]);
      await saveSnapshot(db, 'school', school.data);
      await saveSnapshot(db, 'dashboard', dashboard.data);
    }

    const c = await counts();
    await updateProfile(profile.schoolId, profile.userId, { lastSyncAt: Date.now() });
    return {
      status: c.conflicts > 0 ? SYNC_STATUS.CONFLICTS_PENDING : SYNC_STATUS.SYNC_COMPLETE,
      lastSyncAt: Date.now(),
      pushed,
      received,
      ...c,
    };
  } catch (err) {
    return { status: SYNC_STATUS.SYNC_FAILED, error: err.message, ...(await counts()) };
  } finally {
    inFlight -= 1;
  }
}
