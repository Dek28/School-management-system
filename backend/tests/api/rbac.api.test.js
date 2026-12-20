import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SCHOOL_PERMISSIONS } from '@sms/shared';
import { appClient, hasTestDb } from '../db/helpers.js';
import { withTenant } from '../../src/database/tenant.js';
import { csvCell } from '../../src/utils/csv.js';
import { redact } from '../../src/modules/audit/audit.service.js';
import { buildWorld } from './world.js';

describe.skipIf(!hasTestDb)('authorisation, roles and audit', () => {
  let w;
  let manager; // custom role: users.read + users.manage + roles.read + roles.manage (no audit.read)
  let managerMembership;
  let teacher;

  beforeAll(async () => {
    w = await buildWorld();
    const role = await w
      .api()
      .post('/api/v1/roles')
      .set(w.adminA.auth)
      .send({
        name: 'User Manager',
        description: 'Manages staff accounts',
        permissions: ['school.read', 'users.read', 'users.manage', 'roles.read', 'roles.manage'],
      });
    expect(role.status).toBe(201);
    expect(role.body.data.key).toBe('CUSTOM_USER_MANAGER');
    managerMembership = await w.invite(
      w.adminA,
      'manager@a.example.test',
      [role.body.data.id],
      'Mona Manager',
    );
    manager = await w.login('manager@a.example.test');
    teacher = await w.login('teacher@a.example.test');
  });
  afterAll(() => w?.close());

  describe('permission checks', () => {
    it('a teacher cannot list users, roles or the audit log', async () => {
      for (const path of [
        '/api/v1/users',
        '/api/v1/roles',
        '/api/v1/audit-logs',
        '/api/v1/permissions',
      ]) {
        const res = await w.api().get(path).set(teacher.auth);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    });

    it('/auth/me reflects role permissions', async () => {
      const me = await w.api().get('/api/v1/auth/me').set(teacher.auth);
      expect(me.body.data.permissions).toEqual(
        expect.arrayContaining(['attendance.mark', 'results.enter']),
      );
      expect(me.body.data.permissions).not.toContain('users.read');
    });

    it('export needs reports.export in addition to users.read', async () => {
      const res = await w.api().get('/api/v1/users/export.csv').set(manager.auth);
      expect(res.status).toBe(403);
    });

    it('the permission catalogue offers school permissions only', async () => {
      const res = await w.api().get('/api/v1/permissions').set(w.adminA.auth);
      expect(res.body.data.map((p) => p.code).sort()).toEqual([...SCHOOL_PERMISSIONS].sort());
    });
  });

  describe('privilege-escalation guard', () => {
    it('cannot grant a role holding permissions the actor lacks', async () => {
      const res = await w
        .api()
        .post('/api/v1/users/invite')
        .set(manager.auth)
        .send({
          email: 'crony@a.example.test',
          fullName: 'Crony',
          roleIds: [w.rolesA.SCHOOL_ADMIN.id],
        });
      expect(res.status).toBe(403);
      expect(res.body.error.details.missingPermissions).toContain('audit.read');
    });

    it('cannot create or extend a role beyond the actor’s own permissions', async () => {
      const create = await w
        .api()
        .post('/api/v1/roles')
        .set(manager.auth)
        .send({ name: 'Auditor', permissions: ['audit.read'] });
      expect(create.status).toBe(403);

      const own = await w
        .api()
        .post('/api/v1/roles')
        .set(manager.auth)
        .send({ name: 'Viewer', permissions: ['users.read'] });
      expect(own.status).toBe(201);
      const extend = await w
        .api()
        .patch(`/api/v1/roles/${own.body.data.id}`)
        .set(manager.auth)
        .send({ version: own.body.data.version, permissions: ['users.read', 'payments.reverse'] });
      expect(extend.status).toBe(403);
    });

    it('cannot change own roles', async () => {
      const res = await w
        .api()
        .put(`/api/v1/users/${managerMembership.id}/roles`)
        .set(manager.auth)
        .send({ roleIds: [w.rolesA.SCHOOL_ADMIN.id], version: 2 });
      expect(res.status).toBe(409);
    });

    it('cannot suspend or demote a user with more permissions', async () => {
      const admins = await w.api().get('/api/v1/users?pageSize=100').set(w.adminA.auth);
      const admin = admins.body.data.find((u) => u.email === 'admin@a.example.test');
      const sus = await w
        .api()
        .post(`/api/v1/users/${admin.id}/suspend`)
        .set(manager.auth)
        .send({ version: admin.version });
      expect(sus.status).toBe(403);
      const demote = await w
        .api()
        .put(`/api/v1/users/${admin.id}/roles`)
        .set(manager.auth)
        .send({ roleIds: [w.rolesA.TEACHER.id], version: admin.version });
      expect(demote.status).toBe(403);
    });

    it('platform permissions can never be put into a school role', async () => {
      const res = await w
        .api()
        .post('/api/v1/roles')
        .set(w.adminA.auth)
        .send({ name: 'Super', permissions: ['platform.schools.manage'] });
      expect(res.status).toBe(422);
    });
  });

  describe('role rules', () => {
    it('system roles are read-only', async () => {
      const patch = await w
        .api()
        .patch(`/api/v1/roles/${w.rolesA.TEACHER.id}`)
        .set(w.adminA.auth)
        .send({ version: 1, permissions: ['users.manage'] });
      expect(patch.status).toBe(403);
      expect(
        (await w.api().delete(`/api/v1/roles/${w.rolesA.TEACHER.id}`).set(w.adminA.auth)).status,
      ).toBe(403);
    });

    it('a role in use cannot be deleted; an unused custom role can', async () => {
      const list = (await w.api().get('/api/v1/roles').set(w.adminA.auth)).body.data;
      const inUse = list.find((r) => r.key === 'CUSTOM_USER_MANAGER');
      expect(inUse.memberCount).toBe(1);
      expect((await w.api().delete(`/api/v1/roles/${inUse.id}`).set(w.adminA.auth)).status).toBe(
        409,
      );
      const tmp = await w
        .api()
        .post('/api/v1/roles')
        .set(w.adminA.auth)
        .send({ name: 'Temp', permissions: [] });
      expect(
        (await w.api().delete(`/api/v1/roles/${tmp.body.data.id}`).set(w.adminA.auth)).status,
      ).toBe(200);
    });

    it('duplicate role names conflict; stale versions conflict', async () => {
      const dup = await w
        .api()
        .post('/api/v1/roles')
        .set(w.adminA.auth)
        .send({ name: 'User Manager', permissions: [] });
      expect(dup.status).toBe(409);
      const r = await w
        .api()
        .post('/api/v1/roles')
        .set(w.adminA.auth)
        .send({ name: 'Versioned', permissions: [] });
      const ok = await w
        .api()
        .patch(`/api/v1/roles/${r.body.data.id}`)
        .set(w.adminA.auth)
        .send({ version: r.body.data.version, name: 'Versioned 2' });
      expect(ok.status).toBe(200);
      const stale = await w
        .api()
        .patch(`/api/v1/roles/${r.body.data.id}`)
        .set(w.adminA.auth)
        .send({ version: r.body.data.version, name: 'Versioned 3' });
      expect(stale.status).toBe(409);
    });

    it('the last active School Administrator cannot be removed', async () => {
      // School B has exactly one administrator; a second admin tries to demote... first make one.
      const second = await w.invite(
        w.adminB,
        'admin2@b.example.test',
        [w.rolesB.SCHOOL_ADMIN.id],
        'Second Admin',
      );
      const admin2 = await w.login('admin2@b.example.test');
      const list = (await w.api().get('/api/v1/users?pageSize=100').set(admin2.auth)).body.data;
      const first = list.find((u) => u.email === 'admin@b.example.test');
      // Demoting the first admin is fine while a second admin exists...
      const ok = await w
        .api()
        .put(`/api/v1/users/${first.id}/roles`)
        .set(admin2.auth)
        .send({ roleIds: [w.rolesB.TEACHER.id], version: first.version });
      expect(ok.status).toBe(200);
      // ...but the second (now last) admin cannot be suspended by anyone with power over them.
      const me = (await w.api().get(`/api/v1/users/${second.id}`).set(admin2.auth)).body.data;
      expect(me.roles.map((r) => r.key)).toContain('SCHOOL_ADMIN');
      const self = await w
        .api()
        .post(`/api/v1/users/${second.id}/suspend`)
        .set(admin2.auth)
        .send({ version: me.version });
      expect(self.status).toBe(409); // own account

      // A deputy with a custom role holding EVERY school permission (so the escalation guard
      // allows it) still cannot remove the last School Administrator.
      const allRole = await w
        .api()
        .post('/api/v1/roles')
        .set(admin2.auth)
        .send({ name: 'Deputy', permissions: [...SCHOOL_PERMISSIONS] });
      expect(allRole.status).toBe(201);
      await w.invite(admin2, 'deputy@b.example.test', [allRole.body.data.id], 'Deputy B');
      const deputy = await w.login('deputy@b.example.test');
      const demoteLast = await w
        .api()
        .put(`/api/v1/users/${second.id}/roles`)
        .set(deputy.auth)
        .send({ roleIds: [w.rolesB.TEACHER.id], version: me.version });
      expect(demoteLast.status).toBe(409);
      expect(demoteLast.body.error.message).toMatch(/at least one active School Administrator/);
      const suspendLast = await w
        .api()
        .post(`/api/v1/users/${second.id}/suspend`)
        .set(deputy.auth)
        .send({ version: me.version });
      expect(suspendLast.status).toBe(409);
      const still = await w.owner.schoolMembership.findUnique({ where: { id: second.id } });
      expect(still.status).toBe('ACTIVE');
    });
  });

  describe('audit trail', () => {
    it('records user and role changes with the actor', async () => {
      const res = await w.api().get('/api/v1/audit-logs?pageSize=100').set(w.adminA.auth);
      const actions = res.body.data.map((e) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining(['role.created', 'user.invited', 'user.invitation.accepted']),
      );
      const created = res.body.data.find((e) => e.action === 'role.created');
      expect(created.userId).toBe(w.adminA.body.user.id);
      expect(created.requestId).toBeTruthy();
    });

    it('records logins and platform actions in the platform log', async () => {
      const res = await w
        .api()
        .get('/api/v1/platform/audit-logs?pageSize=100')
        .set(w.platform.auth);
      const actions = new Set(res.body.data.map((e) => e.action));
      for (const a of ['auth.login.succeeded', 'school.registered', 'school.activated']) {
        expect(actions.has(a)).toBe(true);
      }
    });

    it('never stores secrets', async () => {
      const school = await w.owner.auditLog.findMany();
      const platform = await w.owner.platformAuditLog.findMany();
      const text = JSON.stringify([school, platform]);
      expect(text).not.toMatch(/\$argon2/);
      expect(text).not.toMatch(/correct horse/);
      for (const m of w.mailer.sent) {
        const token = /#token=([A-Za-z0-9_-]+)/.exec(m.text)?.[1];
        if (token) expect(text).not.toContain(token);
      }
      expect(
        redact({ a: 1, password: 'x', nested: { refreshToken: 'y', ok: [{ secret: 'z' }] } }),
      ).toEqual({
        a: 1,
        password: '[REDACTED]',
        nested: { refreshToken: '[REDACTED]', ok: [{ secret: '[REDACTED]' }] },
      });
    });

    it('is append-only for the application role', async () => {
      const app = appClient();
      try {
        await expect(
          withTenant(app, w.schoolA, (tx) =>
            tx.auditLog.updateMany({ data: { action: 'tampered' } }),
          ),
        ).rejects.toThrow();
        await expect(
          withTenant(app, w.schoolA, (tx) => tx.auditLog.deleteMany({})),
        ).rejects.toThrow();
        await expect(app.platformAuditLog.deleteMany({})).rejects.toThrow();
      } finally {
        await app.$disconnect();
      }
      // Even the table owner is stopped by the trigger.
      await expect(w.owner.auditLog.updateMany({ data: { action: 'tampered' } })).rejects.toThrow(
        /append-only/,
      );
    });
  });

  describe('CSV export', () => {
    it('neutralises spreadsheet formulas', async () => {
      await w.invite(
        w.adminA,
        'formula@a.example.test',
        [w.rolesA.TEACHER.id],
        '=HYPERLINK("http://x","y")',
      );
      const res = await w.api().get('/api/v1/users/export.csv').set(w.adminA.auth);
      expect(res.status).toBe(200);
      expect(res.text).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);
      expect(csvCell('+1')).toBe(`"'+1"`);
      expect(csvCell('-2')).toBe(`"'-2"`);
      expect(csvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
      expect(csvCell('plain')).toBe('plain');
      const audit = await w.owner.auditLog.findFirst({ where: { action: 'users.exported' } });
      expect(audit).not.toBeNull();
    });
  });
});
