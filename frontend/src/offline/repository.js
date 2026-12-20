import { SYNC_STATES } from '@sms/shared';

/**
 * Reusable local data repository (docs/OFFLINE_ARCHITECTURE.md §5). Every local change writes the
 * record AND its outbox operation in ONE Dexie transaction: either both persist or neither does,
 * so a reload or crash can never leave a change that will not be sent, or an operation without
 * its record.
 *
 * Outbox entry: { opId, schoolId, userId, deviceId, entityType, entityId, opType, payload,
 *                 baseVersion, createdAtLocal, status, retryCount, nextRetryAt, dependsOn, lastError }
 */
export const OP_TYPES = Object.freeze(['CREATE', 'UPDATE', 'ARCHIVE', 'DELETE']);

/** States that mean "this device holds changes the server has not accepted yet". */
export const UNSYNCED_STATES = Object.freeze([
  SYNC_STATES.SAVED_LOCALLY,
  SYNC_STATES.PENDING,
  SYNC_STATES.SYNCING,
  SYNC_STATES.FAILED,
  SYNC_STATES.CONFLICTED,
  SYNC_STATES.REJECTED,
]);

const strip = (record) =>
  Object.fromEntries(Object.entries(record).filter(([k]) => !k.startsWith('_')));

export function createRepository(db, { table, entityType, deviceId }) {
  if (!db[table]) throw new Error(`Unknown local store "${table}"`);
  const store = db[table];

  async function write(record, opType, { dependsOn = [] } = {}) {
    if (!OP_TYPES.includes(opType)) throw new Error(`Unknown operation "${opType}"`);
    // Records belong to the database's school; anything else is refused before it is stored.
    if (record.schoolId && record.schoolId !== db.schoolId) {
      throw new Error('Record belongs to another school');
    }
    return db.transaction('rw', store, db.outbox, async () => {
      const existing = record.id ? await store.get(record.id) : undefined;
      if (opType === 'CREATE' && existing) throw new Error('Record already exists');
      if (opType !== 'CREATE' && !existing) throw new Error('Record not found');
      const baseVersion = existing ? (existing._baseVersion ?? existing.version ?? 0) : 0;
      // The outbox is sent in createdAtLocal order, so two changes made within the same
      // millisecond must not tie (a tie would fall back to the random opId and could reorder
      // them). Reading the newest entry inside this transaction keeps the order strict.
      const last = await db.outbox.orderBy('createdAtLocal').last();
      const now = Math.max(Date.now(), (last?.createdAtLocal ?? 0) + 1);
      const next = {
        ...existing,
        ...record,
        id: record.id ?? crypto.randomUUID(),
        schoolId: db.schoolId,
        version: existing?.version ?? 0,
        _baseVersion: baseVersion,
        _syncState: SYNC_STATES.PENDING,
        _updatedAtLocal: now,
        ...(opType === 'CREATE' && { createdAtLocal: now }),
        ...(opType === 'ARCHIVE' && { archivedAtLocal: now }),
      };
      await store.put(next);
      const op = {
        opId: crypto.randomUUID(),
        schoolId: db.schoolId,
        userId: db.userId,
        deviceId,
        entityType,
        entityId: next.id,
        opType,
        payload: strip(next),
        baseVersion,
        createdAtLocal: now,
        status: SYNC_STATES.PENDING,
        retryCount: 0,
        nextRetryAt: null,
        dependsOn,
        lastError: null,
      };
      await db.outbox.add(op);
      return { record: next, op };
    });
  }

  return {
    list: () => store.toArray(),
    get: (id) => store.get(id),
    count: () => store.count(),
    create: (record, opts) => write(record, 'CREATE', opts),
    update: (record, opts) => write(record, 'UPDATE', opts),
    archive: (id, opts) => write({ id }, 'ARCHIVE', opts),
  };
}

/** Outbox operations not yet accepted by the server, oldest first. */
export async function unsyncedOperations(db) {
  const ops = await db.outbox.orderBy('createdAtLocal').toArray();
  return ops.filter((o) => UNSYNCED_STATES.includes(o.status));
}

export async function unsyncedCount(db) {
  return db.outbox.where('status').anyOf(UNSYNCED_STATES).count();
}

/** Emergency escape hatch: everything this device has not synchronised, as a JSON document. */
export async function exportUnsynced(db, { profile } = {}) {
  const operations = await unsyncedOperations(db);
  const conflicts = await db.conflicts.toArray();
  return {
    format: 'sms-unsynced-export',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    schoolId: db.schoolId,
    userId: db.userId,
    deviceId: profile?.deviceId ?? null,
    operations,
    conflicts,
  };
}

export async function localCounts(db, stores) {
  const entries = await Promise.all(stores.map(async (s) => [s, await db[s].count()]));
  return Object.fromEntries(entries);
}
