import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SYNC_STATES } from '@sms/shared';
import { deleteSchoolDb, openSchoolDb } from './schoolDb.js';
import { createRepository } from './repository.js';
import { deviceDb, ensureProfile } from './deviceDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from './connectivity.js';
import {
  discardOperation,
  nextBatch,
  retryDelay,
  retryFailed,
  runSync,
  SYNC_STATUS,
} from './syncManager.js';

const S = SYNC_STATES;
const ME = { permissions: ['school.read'], offlineSession: false };

/**
 * In-memory stand-in for the sync API with the same rules as the real one: operation-id
 * idempotency, version checks with conflicts, an ordered change feed and conflict resolution.
 */
function fakeServer() {
  const notes = new Map();
  const processed = new Map();
  const conflicts = new Map();
  const feed = [];
  const srv = {
    notes,
    feed,
    conflicts,
    applyCount: 0,
    failNextPush: null, // 'before' | 'after' (response lost after the server applied)
    reject: new Set(), // texts the server refuses
    log(note) {
      feed.push({ seq: feed.length + 1, note: { ...note } });
    },
    serverEdit(id, text) {
      const n = notes.get(id);
      n.text = text;
      n.version += 1;
      srv.log(n);
    },
    resolve(conflictId, resolution) {
      const c = conflicts.get(conflictId);
      c.status = 'RESOLVED';
      c.resolution = resolution;
      if (resolution === 'CLIENT') srv.serverEdit(c.entityId, c.clientPayload.text);
    },
    push(ops) {
      return ops.map((op) => {
        if (processed.has(op.opId)) {
          const r = processed.get(op.opId);
          return { ...r, status: r.status === 'APPLIED' ? 'DUPLICATE' : r.status, duplicate: true };
        }
        let r;
        const cur = notes.get(op.entityId);
        if (srv.reject.has(op.payload?.text)) {
          r = {
            opId: op.opId,
            status: 'REJECTED',
            code: 'VALIDATION_ERROR',
            message: 'Not allowed',
          };
        } else if (op.opType === 'CREATE') {
          const n = { id: op.entityId, text: op.payload.text, archivedAt: null, version: 1 };
          notes.set(n.id, n);
          srv.applyCount += 1;
          srv.log(n);
          r = { opId: op.opId, status: 'APPLIED', serverVersion: 1, serverRecord: { ...n } };
        } else if (op.baseVersion !== cur.version) {
          const id = `c-${conflicts.size + 1}`;
          conflicts.set(id, {
            id,
            operationId: op.opId,
            entityType: op.entityType,
            entityId: op.entityId,
            clientPayload: op.payload,
            status: 'OPEN',
            mine: true,
          });
          r = {
            opId: op.opId,
            status: 'CONFLICT',
            code: 'VERSION_MISMATCH',
            conflictId: id,
            serverVersion: cur.version,
            serverRecord: { ...cur },
          };
        } else {
          if (op.opType === 'UPDATE') cur.text = op.payload.text;
          if (op.opType === 'ARCHIVE') cur.archivedAt = new Date().toISOString();
          cur.version += 1;
          srv.applyCount += 1;
          srv.log(cur);
          r = {
            opId: op.opId,
            status: 'APPLIED',
            serverVersion: cur.version,
            serverRecord: { ...cur },
          };
        }
        if (r.status !== 'DEFERRED') processed.set(op.opId, r);
        return r;
      });
    },
  };

  const json = (data, status = 200) =>
    Promise.resolve({
      ok: status < 400,
      status,
      json: async () => (status < 400 ? { success: true, data } : { success: false, error: data }),
    });
  srv.fetch = vi.fn(async (url, init = {}) => {
    const u = new URL(String(url), 'http://localhost');
    const path = u.pathname.replace(/^.*\/api\/v1/, '');
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === '/sync/devices') {
      return json({
        deviceId: body.deviceId,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        offlineDays: 7,
        context: {
          user: { id: 'u1' },
          school: { id: 's1' },
          roles: [],
          permissions: ['school.read'],
        },
      });
    }
    if (path === '/sync/status') return json({ minClientProtocolVersion: 1, protocolVersion: 1 });
    if (path === '/sync/push') {
      if (srv.failNextPush === 'before') {
        srv.failNextPush = null;
        throw new TypeError('Failed to fetch');
      }
      const results = srv.push(body.operations);
      if (srv.failNextPush === 'after') {
        srv.failNextPush = null;
        throw new TypeError('Failed to fetch'); // applied, but the answer never arrived
      }
      return json({ results });
    }
    if (path === '/sync/bootstrap') {
      if (!u.searchParams.get('entityType')) {
        return json({ cursor: String(feed.length), entityTypes: ['test.note'] });
      }
      return json({ items: [...notes.values()].map((n) => ({ ...n })), next: null });
    }
    if (path === '/sync/pull') {
      const after = Number(u.searchParams.get('cursor') ?? 0);
      const rows = feed.filter((f) => f.seq > after);
      return json({
        changes: rows.map((f) => ({
          entityType: 'test.note',
          entityId: f.note.id,
          op: f.note.archivedAt ? 'ARCHIVE' : 'UPSERT',
          version: f.note.version,
          record: f.note,
        })),
        cursor: String(rows.at(-1)?.seq ?? after),
        hasMore: false,
      });
    }
    if (path === '/sync/conflicts') return json([...conflicts.values()]);
    if (path === '/school' || path === '/dashboard') return json({});
    return json({ code: 'NOT_FOUND', message: 'not found' }, 404);
  });
  return srv;
}

let db;
let profile;
let repo;
let srv;
const sync = () => runSync({ db, profile, me: ME });
const op = async () => (await db.outbox.toArray())[0];

beforeEach(async () => {
  await deviceDb.profiles.clear();
  await deleteSchoolDb('s1', 'u1');
  db = openSchoolDb('s1', 'u1');
  profile = await ensureProfile('s1', 'u1');
  repo = createRepository(db, {
    table: 'testRecords',
    entityType: 'test.note',
    deviceId: profile.deviceId,
  });
  srv = fakeServer();
  vi.stubGlobal('fetch', srv.fetch);
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => vi.unstubAllGlobals());

describe('client sync engine', () => {
  it('sends a record created and edited offline in order, without a false conflict', async () => {
    const { record } = await repo.create({ text: 'v1' });
    await repo.update({ id: record.id, text: 'v2' });
    await repo.update({ id: record.id, text: 'v3' });

    const out = await sync();
    expect(out).toMatchObject({ status: SYNC_STATUS.SYNC_COMPLETE, pushed: 3, pending: 0 });
    expect(srv.notes.get(record.id)).toMatchObject({ text: 'v3', version: 3 });
    expect(srv.conflicts.size).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    const local = await db.testRecords.get(record.id);
    expect(local).toMatchObject({ text: 'v3', version: 3, _syncState: S.CONFIRMED });
    expect(local._server).toMatchObject({ version: 3 });
  });

  it('a failed request keeps the change, backs off, and a retry sends it once', async () => {
    await repo.create({ text: 'net down' });
    srv.failNextPush = 'before';
    const out = await sync();
    expect(out.status).toBe(SYNC_STATUS.SYNC_FAILED);
    const failed = await op();
    expect(failed).toMatchObject({ status: S.FAILED, retryCount: 1 });
    expect(failed.nextRetryAt).toBeGreaterThan(Date.now());
    // Still backing off: nothing to send yet; "Retry" makes it due now.
    expect(await nextBatch(db)).toHaveLength(0);
    await retryFailed(db);
    expect(await nextBatch(db)).toHaveLength(1);
    expect((await sync()).status).toBe(SYNC_STATUS.SYNC_COMPLETE);
    expect(srv.notes.size).toBe(1);
    expect(srv.applyCount).toBe(1);
  });

  it('a lost response is resent with the same id and is not applied twice', async () => {
    const { record } = await repo.create({ text: 'lost answer' });
    srv.failNextPush = 'after';
    await sync();
    expect(srv.applyCount).toBe(1);
    await retryFailed(db);
    await sync();
    expect(srv.applyCount).toBe(1);
    expect(srv.notes.size).toBe(1);
    expect((await db.testRecords.get(record.id))._syncState).toBe(S.CONFIRMED);
  });

  it('holds a conflict for review, never overwrites, and settles after resolution', async () => {
    const { record } = await repo.create({ text: 'base' });
    await sync();
    srv.serverEdit(record.id, 'edited elsewhere'); // server now at version 2
    await repo.update({ id: record.id, text: 'my offline edit' });
    await repo.update({ id: record.id, text: 'my second edit' });

    const out = await sync();
    expect(out.status).toBe(SYNC_STATUS.CONFLICTS_PENDING);
    expect(out.conflicts).toBe(1);
    const local = await db.testRecords.get(record.id);
    // The local edit is kept and marked; the server copy is remembered next to it.
    expect(local).toMatchObject({ text: 'my second edit', _syncState: S.CONFLICTED });
    expect(local._server).toMatchObject({ text: 'edited elsewhere', version: 2 });
    // The second edit waits behind the conflicted one.
    expect(await nextBatch(db)).toHaveLength(0);
    expect(srv.notes.get(record.id).text).toBe('edited elsewhere');

    // A reviewer keeps the server version. The first conflict settles; the queued second edit
    // goes out in the same run, but it was built on the rejected edit, so it is held for review
    // too instead of silently replacing what the reviewer kept.
    srv.resolve('c-1', 'SERVER');
    const again = await sync();
    expect(srv.conflicts.get('c-1').status).toBe('RESOLVED');
    expect(srv.conflicts.get('c-2')).toMatchObject({
      status: 'OPEN',
      clientPayload: { text: 'my second edit' },
    });
    expect(again.conflicts).toBe(1);
    expect(srv.notes.get(record.id)).toMatchObject({ text: 'edited elsewhere', version: 2 });
    expect(await db.outbox.count()).toBe(1);

    // Accepting the device's change this time settles everything.
    srv.resolve('c-2', 'CLIENT');
    const done = await sync();
    expect(done.status).toBe(SYNC_STATUS.SYNC_COMPLETE);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.conflicts.count()).toBe(0);
    expect(await db.testRecords.get(record.id)).toMatchObject({
      text: 'my second edit',
      version: 3,
      _syncState: S.CONFIRMED,
    });
  });

  it('a rejected change can be discarded, restoring the last server copy', async () => {
    const { record } = await repo.create({ text: 'ok' });
    await sync();
    srv.reject.add('forbidden text');
    await repo.update({ id: record.id, text: 'forbidden text' });
    await sync();
    const rejected = await op();
    expect(rejected).toMatchObject({ status: S.REJECTED, lastError: 'Not allowed' });
    expect((await db.testRecords.get(record.id))._syncState).toBe(S.REJECTED);

    await discardOperation(db, rejected.opId);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.testRecords.get(record.id)).toMatchObject({
      text: 'ok',
      _syncState: S.CONFIRMED,
    });

    // A rejected CREATE that the server never had disappears when discarded.
    srv.reject.add('never stored');
    const { record: gone } = await repo.create({ text: 'never stored' });
    await sync();
    await discardOperation(db, (await op()).opId);
    expect(await db.testRecords.get(gone.id)).toBeUndefined();
  });

  it('downloads other devices’ changes once, keeping local unconfirmed edits', async () => {
    srv.notes.set('n1', { id: 'n1', text: 'from the server', archivedAt: null, version: 1 });
    srv.log(srv.notes.get('n1'));
    await sync(); // bootstrap
    expect(await db.testRecords.get('n1')).toMatchObject({
      text: 'from the server',
      _syncState: S.CONFIRMED,
    });
    const cursor = (await db.meta.get('pullCursor')).value;

    srv.serverEdit('n1', 'changed on another device');
    await sync();
    expect((await db.testRecords.get('n1')).text).toBe('changed on another device');
    expect((await db.meta.get('pullCursor')).value).not.toBe(cursor);
    // Bootstrap ran once only.
    const boots = srv.fetch.mock.calls.filter(
      ([u]) => String(u).includes('/sync/bootstrap') && !String(u).includes('entityType'),
    );
    expect(boots).toHaveLength(1);
  });

  it('does nothing offline and in an offline session', async () => {
    await repo.create({ text: 'queued' });
    __setConnectivityForTests({ network: CONNECTIVITY.OFFLINE });
    expect((await sync()).status).toBe(SYNC_STATUS.SYNC_FAILED);
    __setConnectivityForTests({ network: CONNECTIVITY.ONLINE });
    expect((await runSync({ db, profile, me: { ...ME, offlineSession: true } })).status).toBe(
      SYNC_STATUS.SYNC_FAILED,
    );
    expect(srv.fetch).not.toHaveBeenCalled();
    expect((await op()).status).toBe(S.PENDING);
  });

  it('backs off 5 s, 15 s, 45 s … up to 15 minutes', () => {
    const mid = () => 0.5; // no jitter
    expect([1, 2, 3, 4].map((n) => retryDelay(n, mid))).toEqual([5000, 15000, 45000, 135000]);
    expect(retryDelay(20, mid)).toBe(15 * 60_000);
  });
});

describe('outbox order', () => {
  it('keeps changes made in the same millisecond in the order they were made', async () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const { record } = await repo.create({ text: 'a' });
    for (const text of ['b', 'c', 'd', 'e']) await repo.update({ id: record.id, text });
    spy.mockRestore();
    const ops = await db.outbox.orderBy('createdAtLocal').toArray();
    expect(ops.map((o) => o.payload.text)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
