import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SYNC_PROTOCOL_VERSION } from '@sms/shared';
import { hasTestDb } from '../db/helpers.js';
import { withTenant } from '../../src/database/tenant.js';
import { buildWorld } from './world.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!hasTestDb)('synchronisation engine', () => {
  let w;
  let admin; // { session, deviceId }
  let teacher;
  let adminB;

  async function device(session) {
    const deviceId = randomUUID();
    const res = await w.api().post('/api/v1/sync/devices').set(session.auth).send({ deviceId });
    if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    return { session, deviceId, headers: { ...session.auth, 'X-Device-Id': deviceId } };
  }

  const op = (d, fields) => ({
    opId: randomUUID(),
    deviceId: d.deviceId,
    entityType: 'test.note',
    entityId: randomUUID(),
    opType: 'CREATE',
    payload: { text: 'hello' },
    baseVersion: null,
    createdAtLocal: Date.now(),
    ...fields,
  });

  const push = (d, operations, protocolVersion = SYNC_PROTOCOL_VERSION) =>
    w.api().post('/api/v1/sync/push').set(d.headers).send({ protocolVersion, operations });
  const results = async (d, operations) => {
    const res = await push(d, operations);
    if (res.status !== 200) throw new Error(`push ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data.results;
  };
  const pull = (d, cursor, limit) =>
    w
      .api()
      .get('/api/v1/sync/pull')
      .query({ ...(cursor && { cursor }), ...(limit && { limit }) })
      .set(d.headers);
  /** Pulls until hasMore is false; returns { changes, cursor }. */
  async function pullAll(d, cursor) {
    const changes = [];
    let c = cursor;
    for (;;) {
      const res = await pull(d, c);
      if (res.status !== 200) throw new Error(`pull ${res.status} ${JSON.stringify(res.body)}`);
      changes.push(...res.body.data.changes);
      c = res.body.data.cursor;
      if (!res.body.data.hasMore) return { changes, cursor: c };
    }
  }
  const notesIn = (schoolId) => w.owner.syncTestNote.findMany({ where: { schoolId } });

  beforeAll(async () => {
    w = await buildWorld();
    admin = await device(w.adminA);
    teacher = await device(await w.login('teacher@a.example.test'));
    adminB = await device(w.adminB);
  });
  afterAll(() => w?.close());

  describe('device binding and authentication', () => {
    it('refuses unregistered, foreign and revoked devices, and expired sessions', async () => {
      const none = await w.api().get('/api/v1/sync/status').set(w.adminA.auth);
      expect(none.status).toBe(403);
      expect(none.body.error.code).toBe('DEVICE_NOT_REGISTERED');

      // The teacher's device id used with the admin's session.
      const foreign = await w
        .api()
        .get('/api/v1/sync/status')
        .set({ ...w.adminA.auth, 'X-Device-Id': teacher.deviceId });
      expect(foreign.body.error.code).toBe('DEVICE_NOT_REGISTERED');

      const spare = await device(w.adminA);
      await w.api().delete(`/api/v1/sync/devices/${spare.deviceId}`).set(w.adminA.auth);
      const revoked = await push(spare, [op(spare)]);
      expect(revoked.status).toBe(403);
      expect(revoked.body.error.code).toBe('DEVICE_REVOKED');

      const expired = await w
        .api()
        .post('/api/v1/sync/push')
        .set({ Authorization: 'Bearer not-a-token', 'X-Device-Id': admin.deviceId })
        .send({ protocolVersion: 1, operations: [op(admin)] });
      expect(expired.status).toBe(401);
    });

    it('reports status, protocol and entity types', async () => {
      const res = await w.api().get('/api/v1/sync/status').set(admin.headers);
      expect(res.status).toBe(200);
      const s = res.body.data;
      expect(s.protocolVersion).toBe(SYNC_PROTOCOL_VERSION);
      expect(s.device.id).toBe(admin.deviceId);
      expect(s.canManageConflicts).toBe(true);
      const note = s.entityTypes.find((e) => e.entityType === 'test.note');
      expect(note).toMatchObject({
        strategy: 'VERSION_REVIEW',
        operations: ['CREATE', 'UPDATE', 'ARCHIVE'],
      });
      expect(s.entityTypes.find((e) => e.entityType === 'school.settings').operations).toEqual([]);
    });

    it('refuses clients that are too old and oversize batches', async () => {
      const old = await push(admin, [op(admin)], 0);
      expect(old.status).toBe(422); // protocolVersion must be positive
      const big = await push(
        admin,
        Array.from({ length: 101 }, () => op(admin)),
      );
      expect(big.status).toBe(422);
    });
  });

  describe('push: idempotency and duplicate prevention', () => {
    it('applies a create once; replays and in-batch repeats are duplicates', async () => {
      const create = op(admin, { payload: { text: 'first' } });
      const [r1] = await results(admin, [create]);
      expect(r1).toMatchObject({ status: 'APPLIED', serverVersion: 1 });
      expect(r1.serverRecord).toMatchObject({ id: create.entityId, text: 'first', version: 1 });

      const [r2, r3] = await results(admin, [create, create]);
      expect(r2).toMatchObject({ status: 'DUPLICATE', duplicate: true, serverVersion: 1 });
      expect(r3.status).toBe('DUPLICATE');
      const rows = await w.owner.syncTestNote.count({ where: { id: create.entityId } });
      expect(rows).toBe(1);
    });

    it('an interrupted request retried with the same operation ids changes nothing twice', async () => {
      const a = op(admin, { payload: { text: 'interrupted' } });
      await results(admin, [a]); // the server applied it; pretend the response was lost
      const b = op(admin, { payload: { text: 'after retry' } });
      const out = await results(admin, [a, b]);
      expect(out.map((r) => r.status)).toEqual(['DUPLICATE', 'APPLIED']);
      expect(
        await w.owner.syncTestNote.count({ where: { id: { in: [a.entityId, b.entityId] } } }),
      ).toBe(2);
    });

    it('concurrent submissions of one operation apply it exactly once', async () => {
      const a = op(admin, { payload: { text: 'race' } });
      const all = await Promise.all(Array.from({ length: 10 }, () => results(admin, [a])));
      const statuses = all.map(([r]) => r.status).sort();
      expect(statuses.filter((s) => s === 'APPLIED')).toHaveLength(1);
      expect(statuses.filter((s) => s === 'DUPLICATE')).toHaveLength(9);
      expect(await w.owner.syncTestNote.count({ where: { id: a.entityId } })).toBe(1);
      expect(await w.owner.processedOperation.count({ where: { operationId: a.opId } })).toBe(1);
    });

    it('never returns another account’s stored result for a reused operation id', async () => {
      const a = op(admin, { payload: { text: 'private' } });
      await results(admin, [a]);
      const [r] = await results(teacher, [{ ...a, deviceId: teacher.deviceId }]);
      expect(r).toMatchObject({ status: 'REJECTED', code: 'OPERATION_ID_IN_USE' });
      expect(JSON.stringify(r)).not.toContain('private');
    });
  });

  describe('push: validation, authorisation and school isolation', () => {
    it('treats offline data as untrusted', async () => {
      const mine = op(teacher, { payload: { text: 'teacher note' } });
      await results(teacher, [mine]);
      const out = await results(admin, [
        op(admin, { payload: { text: '   ' } }),
        op(admin, { entityType: 'library.loan' }),
        op(admin, { entityType: 'school.settings', opType: 'UPDATE', baseVersion: 1 }),
        op(admin, { opType: 'DELETE', entityId: mine.entityId }),
        // Someone else's note: invisible, so "not found" (no existence leak).
        op(admin, {
          opType: 'UPDATE',
          entityId: mine.entityId,
          baseVersion: 1,
          payload: { text: 'hijack' },
        }),
        op(admin, { schoolId: w.schoolB }),
        op(admin, { deviceId: teacher.deviceId }),
        { opId: 'nope' },
      ]);
      expect(out.map((r) => r.code)).toEqual([
        'VALIDATION_ERROR',
        'UNKNOWN_ENTITY',
        'READ_ONLY',
        'OPERATION_NOT_ALLOWED',
        'NOT_FOUND',
        'WRONG_SCHOOL',
        'DEVICE_MISMATCH',
        'VALIDATION_ERROR',
      ]);
      expect(out.every((r) => r.status === 'REJECTED')).toBe(true);
      const note = await w.owner.syncTestNote.findFirst({ where: { id: mine.entityId } });
      expect(note.text).toBe('teacher note');
    });

    it('never lets one school touch another school’s records', async () => {
      const a = op(admin, { payload: { text: 'school A only' } });
      await results(admin, [a]);
      // School B targets A's id: B's scope has no such record.
      const [upd] = await results(adminB, [
        op(adminB, {
          opType: 'UPDATE',
          entityId: a.entityId,
          baseVersion: 1,
          payload: { text: 'from B' },
        }),
      ]);
      expect(upd.code).toBe('NOT_FOUND');
      // The same id may exist independently in school B (ids are per school).
      const [create] = await results(adminB, [
        op(adminB, { entityId: a.entityId, payload: { text: 'B copy' } }),
      ]);
      expect(create.status).toBe('APPLIED');
      const [inA] = await notesIn(w.schoolA).then((ns) => ns.filter((n) => n.id === a.entityId));
      expect(inA.text).toBe('school A only');
      const { changes } = await pullAll(adminB);
      expect(
        changes.filter((c) => c.entityType === 'test.note').map((c) => c.record.text),
      ).not.toContain('school A only');
    });

    it('re-checks permissions at push time (permission removed after going offline)', async () => {
      const role = await w
        .api()
        .post('/api/v1/roles')
        .set(w.adminA.auth)
        .send({ name: 'Sync tester', permissions: ['school.read', 'reports.export'] });
      expect(role.status).toBe(201);
      await w.invite(w.adminA, 'tester@a.example.test', [role.body.data.id], 'Sync Tester');
      const tester = await device(await w.login('tester@a.example.test'));
      const create = op(tester, { payload: { text: 'tester note' } });
      expect((await results(tester, [create]))[0].status).toBe('APPLIED');

      const patched = await w
        .api()
        .patch(`/api/v1/roles/${role.body.data.id}`)
        .set(w.adminA.auth)
        .send({ version: role.body.data.version, permissions: ['reports.export'] });
      expect(patched.status).toBe(200);

      const [r] = await results(tester, [
        op(tester, {
          opType: 'UPDATE',
          entityId: create.entityId,
          baseVersion: 1,
          payload: { text: 'later' },
        }),
      ]);
      expect(r).toMatchObject({ status: 'REJECTED', code: 'FORBIDDEN' });
      const { changes } = await pullAll(tester);
      expect(changes).toEqual([]);
      const boot = await w.api().get('/api/v1/sync/bootstrap').set(tester.headers);
      expect(boot.body.data.entityTypes).toEqual([]);
    });
  });

  describe('dependency-aware ordering', () => {
    it('defers an operation whose dependency has not arrived, and rejects one whose dependency failed', async () => {
      const parent = op(admin, { payload: { text: 'parent' } });
      const child = op(admin, { payload: { text: 'child' }, dependsOn: [parent.opId] });
      const [early] = await results(admin, [child]);
      expect(early).toMatchObject({ status: 'DEFERRED', code: 'DEPENDENCY_PENDING' });
      expect(await w.owner.processedOperation.count({ where: { operationId: child.opId } })).toBe(
        0,
      );

      const out = await results(admin, [parent, child]);
      expect(out.map((r) => r.status)).toEqual(['APPLIED', 'APPLIED']);

      const bad = op(admin, { payload: { text: '' } });
      const dependent = op(admin, { dependsOn: [bad.opId] });
      const out2 = await results(admin, [bad, dependent]);
      expect(out2.map((r) => r.code)).toEqual(['VALIDATION_ERROR', 'DEPENDENCY_REJECTED']);
    });
  });

  describe('concurrent updates and conflict review', () => {
    it('detects conflicts between devices editing at the same moment instead of overwriting', async () => {
      const devices = [admin, ...(await Promise.all([1, 2, 3].map(() => device(w.adminA))))];
      const create = op(admin, { payload: { text: 'v1' } });
      await results(admin, [create]);
      const edit = (d, text) =>
        op(d, { opType: 'UPDATE', entityId: create.entityId, baseVersion: 1, payload: { text } });
      const outcomes = (
        await Promise.all(devices.map((d, i) => results(d, [edit(d, `from device ${i + 1}`)])))
      ).map(([r]) => r);
      // Exactly one edit based on version 1 can win; every other one is held for review.
      expect(outcomes.filter((r) => r.status === 'APPLIED')).toHaveLength(1);
      expect(outcomes.filter((r) => r.status === 'CONFLICT')).toHaveLength(3);
      const winner = outcomes.find((r) => r.status === 'APPLIED');
      for (const loser of outcomes.filter((r) => r.status === 'CONFLICT')) {
        expect(loser).toMatchObject({ code: 'VERSION_MISMATCH', serverVersion: 2 });
        expect(loser.serverRecord.text).toBe(winner.serverRecord.text);
      }

      const row = await w.owner.syncTestNote.findFirst({ where: { id: create.entityId } });
      expect(row.text).toBe(winner.serverRecord.text);
      expect(row.version).toBe(2);
      expect(
        await w.owner.auditLog.count({
          where: { action: 'sync.conflict.created', entityId: create.entityId },
        }),
      ).toBe(3);
    });

    it('lets the author or a conflict manager resolve; others cannot see it', async () => {
      const create = op(teacher, { payload: { text: 'base' } });
      await results(teacher, [create]);
      const edit = (text) =>
        op(teacher, {
          opType: 'UPDATE',
          entityId: create.entityId,
          baseVersion: 1,
          payload: { text },
        });
      await results(teacher, [edit('online edit')]);
      const [c] = await results(teacher, [edit('offline edit')]);
      expect(c.status).toBe('CONFLICT');

      const list = await w.api().get('/api/v1/sync/conflicts').set(teacher.session.auth);
      const conflict = list.body.data.find((x) => x.id === c.conflictId);
      expect(conflict).toMatchObject({
        mine: true,
        canResolve: true,
        clientPayload: { text: 'offline edit' },
        currentRecord: { text: 'online edit', version: 2 },
      });
      // The administrator holds sync.conflicts.manage and sees everyone's conflicts.
      const adminList = await w.api().get('/api/v1/sync/conflicts').set(w.adminA.auth);
      expect(adminList.body.data.find((x) => x.id === c.conflictId)?.canResolve).toBe(true);
      // School B sees nothing of school A.
      const bList = await w.api().get('/api/v1/sync/conflicts?status=ALL').set(w.adminB.auth);
      expect(bList.body.data.find((x) => x.id === c.conflictId)).toBeUndefined();
      const bResolve = await w
        .api()
        .post(`/api/v1/sync/conflicts/${c.conflictId}/resolve`)
        .set(w.adminB.auth)
        .send({ resolution: 'SERVER' });
      expect(bResolve.status).toBe(404);

      const resolve = (body) =>
        w
          .api()
          .post(`/api/v1/sync/conflicts/${c.conflictId}/resolve`)
          .set(teacher.session.auth)
          .send(body);
      // The reviewer must have seen the current version.
      expect((await resolve({ resolution: 'CLIENT', currentVersion: 1 })).status).toBe(409);
      expect((await resolve({ resolution: 'MERGED', currentVersion: 2 })).status).toBe(422);
      const ok = await resolve({
        resolution: 'MERGED',
        currentVersion: 2,
        values: { text: 'merged text' },
      });
      expect(ok.status).toBe(200);
      expect(ok.body.data.record).toMatchObject({ text: 'merged text', version: 3 });
      expect(ok.body.data.conflict).toMatchObject({
        status: 'RESOLVED',
        resolution: 'MERGED',
        canResolve: false,
      });
      expect((await resolve({ resolution: 'SERVER' })).status).toBe(409);
      expect(
        await w.owner.auditLog.count({
          where: { action: 'sync.conflict.resolved', entityId: create.entityId },
        }),
      ).toBe(1);
    });

    it('archive conflicts and keep-server resolutions', async () => {
      const create = op(admin, { payload: { text: 'to archive' } });
      await results(admin, [create]);
      await results(admin, [
        op(admin, {
          opType: 'UPDATE',
          entityId: create.entityId,
          baseVersion: 1,
          payload: { text: 'changed' },
        }),
      ]);
      const [c] = await results(admin, [
        op(admin, { opType: 'ARCHIVE', entityId: create.entityId, baseVersion: 1, payload: {} }),
      ]);
      expect(c.status).toBe('CONFLICT');
      const keep = await w
        .api()
        .post(`/api/v1/sync/conflicts/${c.conflictId}/resolve`)
        .set(w.adminA.auth)
        .send({ resolution: 'SERVER' });
      expect(keep.status).toBe(200);
      expect(keep.body.data.record.archivedAt).toBeNull();

      // A correct archive goes through, and archiving again is harmless.
      const archive = () =>
        op(admin, { opType: 'ARCHIVE', entityId: create.entityId, baseVersion: 2, payload: {} });
      const [a1] = await results(admin, [archive()]);
      expect(a1.status).toBe('APPLIED');
      expect(a1.serverRecord.archivedAt).not.toBeNull();
      const [a2] = await results(admin, [archive()]);
      expect(a2.status).toBe('APPLIED');
    });
  });

  describe('download: bootstrap and pull', () => {
    it('bootstraps authorised data, then pulls only later changes in scope', async () => {
      const fresh = await device(await w.login('teacher@a.example.test'));
      const start = await w.api().get('/api/v1/sync/bootstrap').set(fresh.headers);
      expect(start.status).toBe(200);
      expect(start.body.data.entityTypes).toEqual(
        expect.arrayContaining(['test.note', 'school.settings', 'school.branch', 'school.module']),
      );
      const page = await w
        .api()
        .get('/api/v1/sync/bootstrap')
        .query({ entityType: 'test.note', limit: 2 })
        .set(fresh.headers);
      const own = await w.owner.syncTestNote.count({
        where: { schoolId: w.schoolA, membership: { user: { email: 'teacher@a.example.test' } } },
      });
      expect(page.body.data.items.length).toBe(Math.min(2, own));
      const branches = await w
        .api()
        .get('/api/v1/sync/bootstrap')
        .query({ entityType: 'school.branch' })
        .set(fresh.headers);
      expect(branches.body.data.items.map((b) => b.code)).toEqual(['MAIN']);

      // From the bootstrap cursor, only newer changes arrive.
      const { changes: none, cursor } = await pullAll(fresh, start.body.data.cursor);
      expect(none.filter((c) => c.entityType === 'test.note')).toEqual([]);
      const mine = op(fresh, { payload: { text: 'after bootstrap' } });
      await results(fresh, [mine]);
      await results(admin, [op(admin, { payload: { text: 'admin private' } })]);
      const { changes, cursor: c2 } = await pullAll(fresh, cursor);
      expect(changes).toEqual([
        expect.objectContaining({
          entityType: 'test.note',
          entityId: mine.entityId,
          op: 'UPSERT',
          version: 1,
        }),
      ]);
      expect((await pullAll(fresh, c2)).changes).toEqual([]);

      await results(fresh, [
        op(fresh, { opType: 'ARCHIVE', entityId: mine.entityId, baseVersion: 1, payload: {} }),
      ]);
      const { changes: archived } = await pullAll(fresh, c2);
      expect(archived).toEqual([
        expect.objectContaining({ entityId: mine.entityId, op: 'ARCHIVE', version: 2 }),
      ]);
    });

    it('rejects a forged cursor', async () => {
      const res = await pull(admin, Buffer.from('1;DROP').toString('base64url'));
      expect(res.status).toBe(422);
    });

    it('a still-open transaction is not passed over by the cursor', async () => {
      const { cursor } = await pullAll(admin);
      const slowId = randomUUID();
      const fastId = randomUUID();
      const auth = { schoolId: w.schoolA, membershipId: null };
      const membership = await w.owner.schoolMembership.findFirst({
        where: { schoolId: w.schoolA, user: { email: 'admin@a.example.test' } },
      });
      auth.membershipId = membership.id;
      const insert = (id, text, holdMs) =>
        withTenant(w.prisma, w.schoolA, async (tx) => {
          await tx.syncTestNote.create({
            data: { id, schoolId: w.schoolA, membershipId: auth.membershipId, text },
          });
          await sleep(holdMs);
        });

      // The slow transaction takes its seq first but commits last.
      const slow = insert(slowId, 'slow', 1500);
      await sleep(200);
      await insert(fastId, 'fast', 0);
      const during = await pullAll(admin, cursor);
      // Neither is returned yet: the fast one is held back behind the open slow transaction.
      expect(during.changes.map((c) => c.entityId)).not.toContain(fastId);
      expect(during.cursor).toBe(cursor);
      await slow;
      const after = await pullAll(admin, during.cursor);
      expect(after.changes.map((c) => c.entityId)).toEqual(
        expect.arrayContaining([slowId, fastId]),
      );
    });

    it('parallel writers and pullers: the union of pulls equals every committed change', async () => {
      const { cursor: start } = await pullAll(admin);
      const membership = await w.owner.schoolMembership.findFirst({
        where: { schoolId: w.schoolA, user: { email: 'admin@a.example.test' } },
      });
      const ids = Array.from({ length: 30 }, () => randomUUID());
      const writers = ids.map((id, i) =>
        withTenant(w.prisma, w.schoolA, async (tx) => {
          await sleep((i * 37) % 120);
          await tx.syncTestNote.create({
            data: { id, schoolId: w.schoolA, membershipId: membership.id, text: `w${i}` },
          });
          await sleep((i * 53) % 150); // commit order differs from seq order
        }),
      );
      const seen = new Set();
      let cursor = start;
      let done = false;
      const all = Promise.all(writers).then(() => {
        done = true;
      });
      while (!done) {
        const r = await pullAll(admin, cursor);
        r.changes.forEach((c) => seen.add(c.entityId));
        cursor = r.cursor;
        await sleep(15);
      }
      await all;
      const last = await pullAll(admin, cursor);
      last.changes.forEach((c) => seen.add(c.entityId));
      for (const id of ids) expect(seen.has(id)).toBe(true);
    });
  });

  describe('database rules', () => {
    it('keeps the ledger append-only, conflict evidence immutable and RLS closed', async () => {
      const done = await w.owner.processedOperation.findFirst({ where: { schoolId: w.schoolA } });
      await expect(
        withTenant(w.prisma, w.schoolA, (tx) =>
          tx.processedOperation.updateMany({
            where: { operationId: done.operationId },
            data: { status: 'REJECTED' },
          }),
        ),
      ).rejects.toThrow();
      const conflict = await w.owner.syncConflict.findFirst({ where: { schoolId: w.schoolA } });
      await expect(
        withTenant(w.prisma, w.schoolA, (tx) =>
          tx.syncConflict.updateMany({ where: { id: conflict.id }, data: { reason: 'EDITED' } }),
        ),
      ).rejects.toThrow();
      // Without a tenant context the app role sees no rows at all.
      expect(await w.prisma.syncTestNote.count()).toBe(0);
      expect(await w.prisma.processedOperation.count()).toBe(0);
      expect(await w.prisma.syncConflict.count()).toBe(0);
      // School A's context never sees school B's notes.
      const seen = await withTenant(w.prisma, w.schoolA, (tx) =>
        tx.syncTestNote.count({ where: { schoolId: w.schoolB } }),
      );
      expect(seen).toBe(0);
    });
  });
});
