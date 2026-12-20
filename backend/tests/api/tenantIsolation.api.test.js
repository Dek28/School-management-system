// Cross-school attacks through the HTTP API: an authenticated School A administrator (holding
// EVERY school permission) tries to read, create, modify, delete and export School B data.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { hasTestDb } from '../db/helpers.js';
import { buildWorld } from './world.js';

describe.skipIf(!hasTestDb)('cross-school isolation through the API', () => {
  let w;
  let bCustomRole;

  beforeAll(async () => {
    w = await buildWorld();
    const res = await w
      .api()
      .post('/api/v1/roles')
      .set(w.adminB.auth)
      .send({ name: 'B Clerk', permissions: ['school.read'] });
    expect(res.status).toBe(201);
    bCustomRole = res.body.data;
  });
  afterAll(() => w?.close());

  describe('read', () => {
    it('cannot fetch a School B user by id', async () => {
      const res = await w.api().get(`/api/v1/users/${w.teacherB.id}`).set(w.adminA.auth);
      expect(res.status).toBe(404);
    });

    it('lists only School A users', async () => {
      const res = await w.api().get('/api/v1/users?pageSize=100').set(w.adminA.auth);
      expect(res.status).toBe(200);
      const emails = res.body.data.map((u) => u.email);
      expect(emails).toContain('teacher@a.example.test');
      expect(emails.some((e) => e.endsWith('@b.example.test'))).toBe(false);
    });

    it('cannot fetch a School B role by id, and role lists are per school', async () => {
      expect((await w.api().get(`/api/v1/roles/${bCustomRole.id}`).set(w.adminA.auth)).status).toBe(
        404,
      );
      expect(
        (await w.api().get(`/api/v1/roles/${w.rolesB.TEACHER.id}`).set(w.adminA.auth)).status,
      ).toBe(404);
      const list = await w.api().get('/api/v1/roles').set(w.adminA.auth);
      const ids = list.body.data.map((r) => r.id);
      expect(ids).not.toContain(bCustomRole.id);
      expect(ids).not.toContain(w.rolesB.SCHOOL_ADMIN.id);
    });

    it('sees only School A audit entries', async () => {
      const res = await w.api().get('/api/v1/audit-logs?pageSize=100').set(w.adminA.auth);
      expect(res.status).toBe(200);
      const entityIds = res.body.data.map((e) => e.entityId);
      expect(entityIds).not.toContain(w.teacherB.id);
      expect(entityIds).not.toContain(bCustomRole.id);
      const raw = await w.owner.auditLog.findMany({
        where: { id: { in: res.body.data.map((e) => e.id) } },
      });
      expect(raw.every((r) => r.schoolId === w.schoolA)).toBe(true);
    });

    it('ignores any school id supplied by the client (header, query, body)', async () => {
      const header = await w
        .api()
        .get('/api/v1/users')
        .set(w.adminA.auth)
        .set('X-School-Id', w.schoolB);
      expect(header.status).toBe(200);
      expect(header.body.data.every((u) => !u.email.endsWith('@b.example.test'))).toBe(true);

      const query = await w.api().get(`/api/v1/users?schoolId=${w.schoolB}`).set(w.adminA.auth);
      expect(query.status).toBe(422); // strict query schema: unknown parameter rejected

      const body = await w
        .api()
        .post('/api/v1/roles')
        .set(w.adminA.auth)
        .send({ name: 'Sneaky', permissions: [], schoolId: w.schoolB });
      expect(body.status).toBe(422);
    });

    it('cannot switch the session to a school the user does not belong to', async () => {
      const res = await w
        .api()
        .post('/api/v1/auth/switch-school')
        .set(w.adminA.auth)
        .send({ schoolId: w.schoolB });
      expect(res.status).toBe(403);
    });

    it('cannot log in straight into another school', async () => {
      const res = await w.api().post('/api/v1/auth/login').send({
        email: 'admin@a.example.test',
        password: 'correct horse battery staple',
        schoolId: w.schoolB,
      });
      expect(res.status).toBe(403);
    });
  });

  describe('create', () => {
    it('cannot invite a user with a School B role', async () => {
      const res = await w
        .api()
        .post('/api/v1/users/invite')
        .set(w.adminA.auth)
        .send({
          email: 'x@a.example.test',
          fullName: 'X Person',
          roleIds: [w.rolesB.SCHOOL_ADMIN.id],
        });
      expect(res.status).toBe(422);
      expect(await w.owner.user.findUnique({ where: { email: 'x@a.example.test' } })).toBeNull();
    });

    it('inviting an existing School B person creates a School A membership only', async () => {
      const res = await w
        .api()
        .post('/api/v1/users/invite')
        .set(w.adminA.auth)
        .send({
          email: 'teacher@b.example.test',
          fullName: 'Ignored',
          roleIds: [w.rolesA.TEACHER.id],
        });
      expect(res.status).toBe(201);
      expect(res.body.data.id).not.toBe(w.teacherB.id);
      const bMembership = await w.owner.schoolMembership.findUnique({
        where: { id: w.teacherB.id },
      });
      expect(bMembership.schoolId).toBe(w.schoolB);
      expect(bMembership.status).toBe('ACTIVE');
      // School B's user listing is unaffected.
      const listB = await w.api().get('/api/v1/users?pageSize=100').set(w.adminB.auth);
      expect(listB.body.data.filter((u) => u.email === 'teacher@b.example.test')).toHaveLength(1);
    });
  });

  describe('modify', () => {
    it('cannot change the roles of a School B user', async () => {
      const res = await w
        .api()
        .put(`/api/v1/users/${w.teacherB.id}/roles`)
        .set(w.adminA.auth)
        .send({ roleIds: [w.rolesA.TEACHER.id], version: 1 });
      expect(res.status).toBe(404);
    });

    it('cannot suspend or reactivate a School B user', async () => {
      for (const action of ['suspend', 'reactivate']) {
        const res = await w
          .api()
          .post(`/api/v1/users/${w.teacherB.id}/${action}`)
          .set(w.adminA.auth)
          .send({ version: 1 });
        expect(res.status).toBe(404);
      }
      const m = await w.owner.schoolMembership.findUnique({ where: { id: w.teacherB.id } });
      expect(m.status).toBe('ACTIVE');
    });

    it('cannot resend a School B invitation', async () => {
      const res = await w
        .api()
        .post(`/api/v1/users/${w.teacherB.id}/invitation`)
        .set(w.adminA.auth);
      expect(res.status).toBe(404);
    });

    it('cannot edit a School B role', async () => {
      const res = await w
        .api()
        .patch(`/api/v1/roles/${bCustomRole.id}`)
        .set(w.adminA.auth)
        .send({ version: 1, name: 'Hijacked', permissions: ['users.manage'] });
      expect(res.status).toBe(404);
      const role = await w.owner.role.findUnique({ where: { id: bCustomRole.id } });
      expect(role.name).toBe('B Clerk');
    });
  });

  describe('delete', () => {
    it('cannot delete a School B role', async () => {
      const res = await w.api().delete(`/api/v1/roles/${bCustomRole.id}`).set(w.adminA.auth);
      expect(res.status).toBe(404);
      expect(await w.owner.role.findUnique({ where: { id: bCustomRole.id } })).not.toBeNull();
    });

    it('cannot revoke a School B user session', async () => {
      const [bSession] = await w.owner.session.findMany({
        where: { user: { email: 'admin@b.example.test' }, revokedAt: null },
      });
      const res = await w.api().delete(`/api/v1/auth/sessions/${bSession.id}`).set(w.adminA.auth);
      expect(res.status).toBe(404);
      const after = await w.owner.session.findUnique({ where: { id: bSession.id } });
      expect(after.revokedAt).toBeNull();
    });
  });

  describe('export', () => {
    it('the CSV export contains only School A users', async () => {
      const res = await w.api().get('/api/v1/users/export.csv').set(w.adminA.auth);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.text).toContain('teacher@a.example.test');
      expect(res.text).not.toContain('admin@b.example.test');
      expect(res.text).not.toContain('Admin SCH-B');
      expect(res.text).not.toContain('B Clerk'); // School B's custom role name
      // (teacher@b also appears, legitimately: the "create" test invited that person into School A.)
    });

    it('export query cannot be pointed at another school', async () => {
      const res = await w
        .api()
        .get(`/api/v1/users/export.csv?schoolId=${w.schoolB}`)
        .set(w.adminA.auth);
      expect(res.status).toBe(422);
    });
  });

  describe('platform administrators', () => {
    it('get no school data without a membership', async () => {
      for (const path of [
        '/api/v1/users',
        '/api/v1/roles',
        '/api/v1/audit-logs',
        '/api/v1/users/export.csv',
      ]) {
        const res = await w.api().get(path).set(w.platform.auth);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('NO_ACTIVE_SCHOOL');
      }
      const sw = await w
        .api()
        .post('/api/v1/auth/switch-school')
        .set(w.platform.auth)
        .send({ schoolId: w.schoolA });
      expect(sw.status).toBe(403);
    });

    it('platform school details show configuration, not the member list', async () => {
      const res = await w.api().get(`/api/v1/platform/schools/${w.schoolA}`).set(w.platform.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.memberships).toBeUndefined();
      expect(res.body.data.membershipCount).toBeGreaterThan(0);
    });

    it('school users cannot reach platform endpoints', async () => {
      expect((await w.api().get('/api/v1/platform/schools').set(w.adminA.auth)).status).toBe(403);
      expect((await w.api().get('/api/v1/platform/audit-logs').set(w.adminA.auth)).status).toBe(
        403,
      );
    });
  });
});
