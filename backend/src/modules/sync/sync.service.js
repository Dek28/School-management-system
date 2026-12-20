import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { ERROR_CODES, SYNC_PROTOCOL_VERSION, SYNC_RESULTS } from '@sms/shared';
import { withTenant } from '../../database/tenant.js';
import { ApiError } from '../../utils/ApiError.js';
import { auditSchool } from '../audit/audit.service.js';
import { changesAfter, currentPosition, decodeCursor, encodeCursor } from './cursor.js';
import { DECISION, decide } from './strategies.js';
import { handlerFor, handlerForTable, isWritable, readableHandlers } from './registry.js';

/** Oldest client protocol the server still accepts pushes from. */
export const MIN_CLIENT_PROTOCOL_VERSION = 1;
export const PUSH_MAX_OPERATIONS = 100;

const { APPLIED, DUPLICATE, CONFLICT, REJECTED, DEFERRED } = SYNC_RESULTS;

/** One queued operation as a device sends it (brief §6.2). Unknown fields are dropped. */
export const operationSchema = z
  .object({
    opId: z.string().uuid(),
    schoolId: z.string().uuid().optional(),
    userId: z.string().uuid().optional(),
    deviceId: z.string().uuid(),
    entityType: z.string().min(1).max(60),
    entityId: z.string().uuid(),
    opType: z.enum(['CREATE', 'UPDATE', 'ARCHIVE', 'DELETE']),
    payload: z.record(z.string(), z.unknown()).default({}),
    baseVersion: z.number().int().min(0).nullable().default(null),
    dependsOn: z.array(z.string().uuid()).max(20).default([]),
    createdAtLocal: z.number().int().nonnegative().optional(),
    schemaVersion: z.number().int().positive().optional(),
  })
  .strip();

export const pushSchema = z
  .object({
    protocolVersion: z.number().int().positive(),
    operations: z.array(z.unknown()).min(1).max(PUSH_MAX_OPERATIONS),
  })
  .strict();

const result = (op, status, extra = {}) => ({
  opId: op.opId ?? null,
  entityType: op.entityType ?? null,
  entityId: op.entityId ?? null,
  status,
  ...extra,
});
const rejected = (op, code, message, details) =>
  result(op, REJECTED, { code, message, ...(details && { details }) });

const isPrismaError = (err) => err instanceof Prisma.PrismaClientKnownRequestError;
// Errors that mean "this operation can never succeed as sent" (constraints, bad values).
const PERMANENT_DB_CODES = new Set(['P2000', 'P2002', 'P2003', 'P2004', 'P2011', 'P2023']);
const isCheckViolation = (err) =>
  /check_violation|violates check constraint|23514/.test(String(err?.message));

/**
 * Row lock for the rest of the transaction (SELECT … FOR UPDATE). The table name comes from the
 * entity registry, never from the request, so it is safe to interpolate.
 */
function lockRow(tx, handler, schoolId, id) {
  return tx.$queryRawUnsafe(
    `SELECT 1 FROM "${handler.table}" WHERE school_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
    schoolId,
    id,
  );
}

/**
 * `onApplied(tx, auth, op)` runs inside the same transaction as an applied operation. A local school
 * server uses it to queue the operation for the cloud, so nothing accepted locally can go unqueued.
 */
export function createSyncService({ prisma, logger, onApplied = null }) {
  const tenant = (auth, fn) =>
    withTenant(prisma, auth.schoolId, fn, { userId: auth.userId, timeout: 15_000 });

  // ── Device binding ─────────────────────────────────────────────────────────────────────
  /** The device must be registered to this membership and not revoked (SYNC_STRATEGY §7). */
  async function requireDevice(auth, deviceId) {
    if (!deviceId || !z.string().uuid().safeParse(deviceId).success) {
      throw new ApiError(403, ERROR_CODES.DEVICE_NOT_REGISTERED, 'Register this device first');
    }
    return tenant(auth, async (tx) => {
      const device = await tx.registeredDevice.findUnique({
        where: { schoolId_id: { schoolId: auth.schoolId, id: deviceId } },
      });
      if (!device || device.membershipId !== auth.membershipId) {
        throw new ApiError(403, ERROR_CODES.DEVICE_NOT_REGISTERED, 'Register this device first');
      }
      if (device.revokedAt) {
        throw new ApiError(403, ERROR_CODES.DEVICE_REVOKED, 'This device was removed');
      }
      await tx.registeredDevice.update({
        where: { schoolId_id: { schoolId: auth.schoolId, id: deviceId } },
        data: { lastSeenAt: new Date() },
      });
      return device;
    });
  }

  // ── Push ───────────────────────────────────────────────────────────────────────────────
  function replay(done, auth, op) {
    // Never reveal another account's stored result.
    if (done.membershipId !== auth.membershipId) {
      return rejected(op, 'OPERATION_ID_IN_USE', 'This operation id was already used');
    }
    return {
      ...done.result,
      status: done.status === APPLIED ? DUPLICATE : done.status,
      duplicate: true,
    };
  }

  const record = (tx, auth, deviceId, op, outcome) =>
    tx.processedOperation.create({
      data: {
        schoolId: auth.schoolId,
        operationId: op.opId,
        deviceId,
        membershipId: auth.membershipId,
        entityType: op.entityType.slice(0, 60),
        entityId: op.entityId,
        opType: op.opType,
        status: outcome.status,
        result: outcome,
      },
    });

  /** Decides and applies ONE operation inside the given tenant transaction. */
  async function decideAndApply(tx, auth, deviceId, op) {
    const handler = handlerFor(op.entityType);
    if (!handler) return rejected(op, 'UNKNOWN_ENTITY', `Unknown entity type "${op.entityType}"`);

    // Dependencies (e.g. an enrolment after its student) must have been applied first.
    for (const depId of op.dependsOn) {
      const dep = await tx.processedOperation.findUnique({
        where: { schoolId_operationId: { schoolId: auth.schoolId, operationId: depId } },
        select: { status: true },
      });
      if (!dep) return result(op, DEFERRED, { code: 'DEPENDENCY_PENDING', dependsOn: depId });
      if (dep.status !== APPLIED) {
        return rejected(op, 'DEPENDENCY_REJECTED', 'An earlier change this one depends on failed');
      }
    }

    if (!isWritable(handler)) {
      const d = decide(handler.strategy, { op });
      return rejected(op, d.code, d.message);
    }
    const permission = handler.writePermissions[op.opType];
    if (!permission) {
      return rejected(op, 'OPERATION_NOT_ALLOWED', `${op.opType} is not allowed for this entity`);
    }
    // Re-authorised now, with the permissions the server holds today (offline data is untrusted).
    if (!auth.permissions.has(permission)) {
      return rejected(op, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this');
    }
    let data = null;
    const schema = handler.payload[op.opType];
    if (schema) {
      const parsed = schema.safeParse(op.payload);
      if (!parsed.success) {
        return rejected(op, ERROR_CODES.VALIDATION_ERROR, 'Invalid data', parsed.error.flatten());
      }
      data = parsed.data;
    }

    // Lock the row first: two devices updating it at once must see each other's version.
    if (handler.lock) await handler.lock(tx, op.entityId);
    if (op.opType !== 'CREATE') await lockRow(tx, handler, auth.schoolId, op.entityId);
    const current = await handler.find(tx, auth, op.entityId);
    // UNIQUE_KEY entities: a CREATE may find the record that already holds the same key.
    const byKey = op.opType === 'CREATE' && current && handler.matchesKey?.(current, data);
    const decision = decide(handler.strategy, {
      op,
      current,
      byKey: byKey ? current : null,
      sameValue: Boolean(byKey && handler.sameValue(current, data)),
    });

    if (decision.kind === DECISION.REJECT) return rejected(op, decision.code, decision.message);
    if (decision.kind === DECISION.ALREADY_DONE) {
      return result(op, APPLIED, {
        serverVersion: current.version,
        serverRecord: handler.present(current),
      });
    }
    if (decision.kind === DECISION.CONFLICT) {
      const serverRecord = handler.present(current);
      const conflict = await tx.syncConflict.create({
        data: {
          schoolId: auth.schoolId,
          operationId: op.opId,
          deviceId,
          membershipId: auth.membershipId,
          entityType: handler.entityType,
          entityId: op.entityId,
          opType: op.opType,
          reason: decision.reason,
          baseVersion: op.baseVersion,
          serverVersion: current.version,
          clientPayload: data ?? {},
          serverRecord,
        },
      });
      await auditSchool(tx, auth.schoolId, {
        action: 'sync.conflict.created',
        entityType: handler.entityType,
        entityId: op.entityId,
        metadata: {
          conflictId: conflict.id,
          operationId: op.opId,
          reason: decision.reason,
          deviceId,
        },
        userId: auth.userId,
      });
      return result(op, CONFLICT, {
        code: decision.reason,
        conflictId: conflict.id,
        serverVersion: current.version,
        serverRecord,
      });
    }

    let row;
    if (op.opType === 'CREATE') row = await handler.create(tx, auth, op.entityId, data);
    else if (op.opType === 'UPDATE') row = await handler.update(tx, current, data, auth);
    else if (op.opType === 'ARCHIVE') row = await handler.archive(tx, current);
    else
      return rejected(op, 'OPERATION_NOT_ALLOWED', `${op.opType} is not allowed for this entity`);
    return result(op, APPLIED, { serverVersion: row.version, serverRecord: handler.present(row) });
  }

  async function processOne(auth, deviceId, raw) {
    const parsed = operationSchema.safeParse(raw);
    if (!parsed.success) {
      return rejected(
        raw ?? {},
        ERROR_CODES.VALIDATION_ERROR,
        'Invalid operation',
        parsed.error.flatten(),
      );
    }
    const op = parsed.data;
    // Envelope checks: never trust the school, user or device written by the client.
    if (op.deviceId !== deviceId)
      return rejected(op, 'DEVICE_MISMATCH', 'Operation from another device');
    if (op.schoolId && op.schoolId !== auth.schoolId) {
      return rejected(op, 'WRONG_SCHOOL', 'Operation belongs to another school');
    }
    if (op.userId && op.userId !== auth.userId) {
      return rejected(op, 'WRONG_USER', 'Operation belongs to another user');
    }

    const findDone = (tx) =>
      tx.processedOperation.findUnique({
        where: { schoolId_operationId: { schoolId: auth.schoolId, operationId: op.opId } },
      });
    try {
      return await tenant(auth, async (tx) => {
        const done = await findDone(tx);
        if (done) return replay(done, auth, op);
        const outcome = await decideAndApply(tx, auth, deviceId, op);
        // DEFERRED is not final: the device sends the same operation again later.
        if (outcome.status !== DEFERRED) await record(tx, auth, deviceId, op, outcome);
        if (outcome.status === APPLIED && onApplied) await onApplied(tx, auth, op);
        return outcome;
      });
    } catch (err) {
      if (isPrismaError(err) && err.code === 'P2002') {
        // The same operation may have been applied concurrently (a retried request): the winner
        // commits its record and ledger entry together, so if the ledger has it, replay it.
        const done = await tenant(auth, findDone);
        if (done) return replay(done, auth, op);
      }
      // A business rule refused the change (e.g. an impossible date of birth): retrying cannot
      // help, so it is final and the device shows the reason.
      const ruleRefusal = err instanceof ApiError && err.status < 500;
      if (
        ruleRefusal ||
        (isPrismaError(err) && PERMANENT_DB_CODES.has(err.code)) ||
        isCheckViolation(err)
      ) {
        const code = ruleRefusal
          ? err.code
          : err.code === 'P2002'
            ? 'ALREADY_EXISTS'
            : 'CONSTRAINT_VIOLATION';
        const outcome = rejected(
          op,
          code,
          ruleRefusal ? err.message : 'The server could not accept this change',
        );
        try {
          await tenant(auth, (tx) => record(tx, auth, deviceId, op, outcome));
        } catch {
          // Recording is best effort; the device will retry and get the same answer.
        }
        return outcome;
      }
      logger?.warn({ err, opId: op.opId }, 'sync push: temporary failure');
      return result(op, DEFERRED, { code: 'TEMPORARY_ERROR', message: 'Try again later' });
    }
  }

  /** Applies a batch in order; each operation commits or fails on its own. */
  async function push(auth, deviceId, body) {
    if (body.protocolVersion < MIN_CLIENT_PROTOCOL_VERSION) {
      throw new ApiError(409, ERROR_CODES.CLIENT_TOO_OLD, 'Update the app before synchronising');
    }
    const results = [];
    const seen = new Set();
    for (const raw of body.operations) {
      // The same op twice in one batch: process once, report twice.
      const id = raw?.opId;
      if (id && seen.has(id)) {
        const first = results.find((r) => r.opId === id);
        results.push({
          ...first,
          status: first.status === APPLIED ? DUPLICATE : first.status,
          duplicate: true,
        });
        continue;
      }
      if (id) seen.add(id);
      results.push(await processOne(auth, deviceId, raw));
    }
    const counts = results.reduce(
      (acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }),
      {},
    );
    logger?.info({ schoolId: auth.schoolId, deviceId, counts }, 'sync push');
    return { results, serverTime: new Date().toISOString() };
  }

  // ── Pull ───────────────────────────────────────────────────────────────────────────────
  async function pull(auth, { cursor: rawCursor, limit }) {
    const cursor = decodeCursor(rawCursor);
    const readable = new Set(readableHandlers(auth).map((h) => h.table));
    return tenant(auth, async (tx) => {
      const rows = await changesAfter(tx, auth.schoolId, cursor, limit);
      const last = rows.at(-1);
      const next = last ? { txid: last.txid, seq: last.seq } : cursor;

      // Current state of every changed record, fetched per entity type in the caller's scope.
      const idsByTable = new Map();
      for (const r of rows) {
        if (!readable.has(r.entityType)) continue;
        if (!idsByTable.has(r.entityType)) idsByTable.set(r.entityType, new Set());
        idsByTable.get(r.entityType).add(r.entityId);
      }
      const current = new Map();
      for (const [table, ids] of idsByTable) {
        const handler = handlerForTable(table);
        for (const row of await handler.findMany(tx, auth, [...ids]))
          current.set(`${table}:${row.id}`, row);
      }

      // State-based feed: one entry per record, in the order of its LAST change in this page.
      const changes = new Map();
      for (const r of rows) {
        if (!readable.has(r.entityType)) continue;
        const handler = handlerForTable(r.entityType);
        const key = `${r.entityType}:${r.entityId}`;
        const row = current.get(key);
        let change = null;
        if (row) {
          change = {
            entityType: handler.entityType,
            entityId: r.entityId,
            op: row.archivedAt ? 'ARCHIVE' : 'UPSERT',
            version: row.version,
            record: handler.present(row),
          };
        } else if (r.op === 'DELETE') {
          change = {
            entityType: handler.entityType,
            entityId: r.entityId,
            op: 'DELETE',
            version: r.version,
            record: null,
          };
        }
        // Not found and not deleted: outside the caller's scope (e.g. another user's note).
        changes.delete(key);
        if (change) changes.set(key, change);
      }
      return {
        changes: [...changes.values()],
        cursor: encodeCursor(next),
        hasMore: rows.length === limit,
        serverTime: new Date().toISOString(),
      };
    });
  }

  // ── Bootstrap ──────────────────────────────────────────────────────────────────────────
  /**
   * Without `entityType`: returns the cursor to pull from AFTER the download, captured BEFORE any
   * page is read (anything changed meanwhile is pulled again; nothing is missed), and the entity
   * types to download. With `entityType`: one page of that type, in id order.
   */
  async function bootstrap(auth, { entityType, after, limit }) {
    const readable = readableHandlers(auth);
    if (!entityType) {
      const position = await tenant(auth, (tx) => currentPosition(tx, auth.schoolId));
      return {
        cursor: encodeCursor(position),
        entityTypes: readable.map((h) => h.entityType),
        protocolVersion: SYNC_PROTOCOL_VERSION,
      };
    }
    const handler = readable.find((h) => h.entityType === entityType);
    if (!handler) throw new ApiError(404, ERROR_CODES.NOT_FOUND, 'Unknown entity type');
    const rows = await tenant(auth, (tx) => handler.page(tx, auth, after, limit));
    return {
      entityType,
      items: rows.map((r) => handler.present(r)),
      next: rows.length === limit ? rows.at(-1).id : null,
    };
  }

  // ── Status ─────────────────────────────────────────────────────────────────────────────
  async function status(auth, device) {
    const manage = auth.permissions.has('sync.conflicts.manage');
    const [openConflicts, pending] = await tenant(auth, (tx) =>
      Promise.all([
        tx.syncConflict.count({
          where: {
            schoolId: auth.schoolId,
            status: 'OPEN',
            ...(!manage && { membershipId: auth.membershipId }),
          },
        }),
        tx.syncConflict.count({
          where: { schoolId: auth.schoolId, status: 'OPEN', deviceId: device.id },
        }),
      ]),
    );
    return {
      serverTime: new Date().toISOString(),
      protocolVersion: SYNC_PROTOCOL_VERSION,
      minClientProtocolVersion: MIN_CLIENT_PROTOCOL_VERSION,
      pushMaxOperations: PUSH_MAX_OPERATIONS,
      device: { id: device.id, grantExpiresAt: device.grantExpiresAt, revokedAt: device.revokedAt },
      openConflicts,
      openConflictsThisDevice: pending,
      canManageConflicts: manage,
      entityTypes: readableHandlers(auth).map((h) => ({
        entityType: h.entityType,
        strategy: h.strategy,
        operations: Object.keys(h.writePermissions).filter((o) =>
          auth.permissions.has(h.writePermissions[o]),
        ),
      })),
    };
  }

  // ── Conflicts ──────────────────────────────────────────────────────────────────────────
  const findAny = (tx, auth, handler, id) => handler.findForReview(tx, auth.schoolId, id);

  async function presentConflicts(tx, auth, rows) {
    const memberships = await tx.schoolMembership.findMany({
      where: { schoolId: auth.schoolId, id: { in: [...new Set(rows.map((c) => c.membershipId))] } },
      select: { id: true, user: { select: { fullName: true } } },
    });
    const names = new Map(memberships.map((m) => [m.id, m.user.fullName]));
    return Promise.all(
      rows.map(async (c) => {
        const handler = handlerFor(c.entityType);
        const live =
          handler && c.status === 'OPEN' ? await findAny(tx, auth, handler, c.entityId) : null;
        return {
          id: c.id,
          operationId: c.operationId,
          deviceId: c.membershipId === auth.membershipId ? c.deviceId : undefined,
          entityType: c.entityType,
          entityId: c.entityId,
          opType: c.opType,
          reason: c.reason,
          baseVersion: c.baseVersion,
          serverVersion: c.serverVersion,
          clientPayload: c.clientPayload,
          serverRecord: c.serverRecord,
          currentRecord: live ? handler.present(live) : null,
          status: c.status,
          resolution: c.resolution,
          resolvedAt: c.resolvedAt,
          createdAt: c.createdAt,
          version: c.version,
          submittedBy: names.get(c.membershipId) ?? null,
          mine: c.membershipId === auth.membershipId,
          canResolve: c.status === 'OPEN' && Boolean(handler?.canResolve(auth, c)),
        };
      }),
    );
  }

  function conflictScope(auth) {
    return {
      schoolId: auth.schoolId,
      ...(!auth.permissions.has('sync.conflicts.manage') && { membershipId: auth.membershipId }),
    };
  }

  async function listConflicts(auth, { status: wanted, limit }) {
    return tenant(auth, async (tx) => {
      const rows = await tx.syncConflict.findMany({
        where: { ...conflictScope(auth), ...(wanted !== 'ALL' && { status: wanted }) },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
      return presentConflicts(tx, auth, rows);
    });
  }

  async function resolveConflict(auth, id, { resolution, values, currentVersion }) {
    return tenant(auth, async (tx) => {
      const conflict = await tx.syncConflict.findFirst({ where: { ...conflictScope(auth), id } });
      if (!conflict) throw new ApiError(404, ERROR_CODES.NOT_FOUND, 'Conflict not found');
      if (conflict.status !== 'OPEN') {
        throw new ApiError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          'This conflict is already resolved',
        );
      }
      const handler = handlerFor(conflict.entityType);
      if (!handler?.canResolve(auth, conflict)) {
        throw new ApiError(403, ERROR_CODES.FORBIDDEN, 'You may not resolve this conflict');
      }
      await lockRow(tx, handler, auth.schoolId, conflict.entityId);
      let row = await findAny(tx, auth, handler, conflict.entityId);
      const before = row ? handler.present(row) : null;

      if (resolution !== 'SERVER') {
        const permission = handler.writePermissions[conflict.opType];
        if (!permission || !auth.permissions.has(permission)) {
          throw new ApiError(
            403,
            ERROR_CODES.FORBIDDEN,
            'You do not have permission to apply this change',
          );
        }
        if (!row) throw new ApiError(409, ERROR_CODES.CONFLICT, 'The record no longer exists');
        // The reviewer must have seen the record as it is now; otherwise review again.
        if (currentVersion !== row.version) {
          throw new ApiError(
            409,
            ERROR_CODES.VERSION_CONFLICT,
            'The record changed again; review the latest version',
          );
        }
        if (conflict.opType === 'ARCHIVE') {
          if (resolution === 'MERGED') {
            throw new ApiError(422, ERROR_CODES.VALIDATION_ERROR, 'An archive cannot be merged');
          }
          if (!row.archivedAt) row = await handler.archive(tx, row);
        } else {
          const schema = handler.payload.UPDATE;
          const source = resolution === 'CLIENT' ? conflict.clientPayload : values;
          const parsed = schema.safeParse(source ?? {});
          if (!parsed.success) {
            throw new ApiError(
              422,
              ERROR_CODES.VALIDATION_ERROR,
              'Invalid data',
              parsed.error.flatten(),
            );
          }
          row = await handler.update(tx, row, parsed.data, auth);
        }
      }

      const updated = await tx.syncConflict.updateMany({
        where: { schoolId: auth.schoolId, id, status: 'OPEN', version: conflict.version },
        data: { status: 'RESOLVED', resolution, resolvedById: auth.userId, resolvedAt: new Date() },
      });
      if (updated.count !== 1) {
        throw new ApiError(
          409,
          ERROR_CODES.VERSION_CONFLICT,
          'Someone else resolved this conflict',
        );
      }
      await auditSchool(tx, auth.schoolId, {
        action: 'sync.conflict.resolved',
        entityType: conflict.entityType,
        entityId: conflict.entityId,
        before,
        after: row ? handler.present(row) : null,
        metadata: { conflictId: id, resolution, operationId: conflict.operationId },
        userId: auth.userId,
      });
      const [fresh] = await presentConflicts(tx, auth, [
        await tx.syncConflict.findFirst({ where: { schoolId: auth.schoolId, id } }),
      ]);
      return { conflict: fresh, record: row ? handler.present(row) : null };
    });
  }

  return { requireDevice, push, pull, bootstrap, status, listConflicts, resolveConflict };
}
