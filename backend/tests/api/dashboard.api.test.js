import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { hasTestDb } from '../db/helpers.js';
import { dayKeys } from '../../src/modules/dashboard/dashboard.service.js';
import { buildWorld } from './world.js';

describe.skipIf(!hasTestDb)('dashboards and shell data', () => {
  let w;
  beforeAll(async () => {
    w = await buildWorld();
  });
  afterAll(() => w?.close());

  it('school dashboard reports real counts for the active school only', async () => {
    const res = await w.api().get('/api/v1/dashboard').set(w.adminA.auth);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.school.id).toBe(w.schoolA);
    // World: admin A + teacher A, both ACTIVE.
    expect(d.users.byStatus).toEqual({ ACTIVE: 2, INVITED: 0, SUSPENDED: 0 });
    expect(d.users.total).toBe(2);
    expect(Object.fromEntries(d.users.byRole.map((r) => [r.key, r.count]))).toEqual({
      SCHOOL_ADMIN: 1,
      TEACHER: 1,
    });
    expect(d.activity.perDay).toHaveLength(14);
    const total = d.activity.perDay.reduce((s, x) => s + x.count, 0);
    const inDb = await w.owner.auditLog.count({ where: { schoolId: w.schoolA } });
    expect(total).toBe(inDb);
    expect(d.activity.recent.length).toBeGreaterThan(0);
    expect(
      d.activity.recent.every((e) => e.actorName === null || typeof e.actorName === 'string'),
    ).toBe(true);
    // Not-yet-built modules are absent rather than zero-filled.
    for (const k of ['students', 'teachers', 'attendance', 'finance', 'examinations']) {
      expect(d[k]).toBeUndefined();
    }
  });

  it('audit log entries carry the actor name, still scoped to the school', async () => {
    const res = await w.api().get('/api/v1/audit-logs?pageSize=100').set(w.adminA.auth);
    expect(res.status).toBe(200);
    const withActor = res.body.data.filter((e) => e.userId);
    expect(withActor.length).toBeGreaterThan(0);
    const names = await w.owner.user.findMany({
      where: { id: { in: withActor.map((e) => e.userId) } },
      select: { id: true, fullName: true },
    });
    const byId = new Map(names.map((u) => [u.id, u.fullName]));
    for (const e of withActor) expect(e.actorName).toBe(byId.get(e.userId));
    const ids = res.body.data.map((e) => e.id);
    const foreign = await w.owner.auditLog.count({
      where: { id: { in: ids }, schoolId: { not: w.schoolA } },
    });
    expect(foreign).toBe(0);
  });

  it('a teacher gets only the blocks their permissions allow', async () => {
    const t = await w.login('teacher@a.example.test');
    const res = await w.api().get('/api/v1/dashboard').set(t.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.school.id).toBe(w.schoolA);
    expect(res.body.data.users).toBeUndefined();
    expect(res.body.data.activity).toBeUndefined();
  });

  it('school B dashboard never counts school A data', async () => {
    const res = await w.api().get('/api/v1/dashboard').set(w.adminB.auth);
    expect(res.body.data.school.id).toBe(w.schoolB);
    expect(res.body.data.users.total).toBe(2);
    const ids = res.body.data.activity.recent.map((e) => e.id);
    const rows = await w.owner.auditLog.findMany({ where: { id: { in: ids } } });
    expect(rows.every((r) => r.schoolId === w.schoolB)).toBe(true);
  });

  it('GET /school returns shell data with enabled modules', async () => {
    const res = await w.api().get('/api/v1/school').set(w.adminA.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: w.schoolA, code: 'SCH-A' });
    expect(res.body.data.branding.primaryColor).toMatch(/^#/);
    expect(Array.isArray(res.body.data.modules)).toBe(true);
  });

  it('platform dashboard: registry numbers for platform admins only', async () => {
    const res = await w.api().get('/api/v1/platform/dashboard').set(w.platform.auth);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.schools).toEqual({
      total: 2,
      byStatus: { PENDING_SETUP: 0, ACTIVE: 2, SUSPENDED: 0 },
    });
    expect(d.users.total).toBe(await w.owner.user.count());
    expect(d.registrations).toHaveLength(12);
    expect(d.registrations.at(-1).count).toBe(2);
    expect(d.recentSchools.map((s) => s.code).sort()).toEqual(['SCH-A', 'SCH-B']);
    expect(d.activity.perDay).toHaveLength(14);
    expect(JSON.stringify(d)).not.toContain('teacher@a.example.test');

    expect((await w.api().get('/api/v1/platform/dashboard').set(w.adminA.auth)).status).toBe(403);
    expect((await w.api().get('/api/v1/dashboard').set(w.platform.auth)).status).toBe(403);
  });

  it('dayKeys yields consecutive local dates', () => {
    const keys = dayKeys(3, 'Africa/Mogadishu', new Date('2026-12-07T22:30:00Z'));
    expect(keys).toEqual(['2026-12-06', '2026-12-07', '2026-12-08']); // UTC+3 → already the 8th
  });
});
