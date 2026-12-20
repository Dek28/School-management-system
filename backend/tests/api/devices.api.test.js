import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { hasTestDb } from '../db/helpers.js';
import { buildWorld } from './world.js';

const DAY = 86_400_000;

describe.skipIf(!hasTestDb)('offline device registration and grants', () => {
  let w;
  beforeAll(async () => {
    w = await buildWorld();
  });
  afterAll(() => w?.close());

  const register = (session, body) =>
    w.api().post('/api/v1/sync/devices').set(session.auth).send(body);

  it('issues an offline grant with the permission snapshot and records the device', async () => {
    const deviceId = randomUUID();
    const before = Date.now();
    const res = await register(w.adminA, { deviceId, label: 'Office PC' });
    expect(res.status).toBe(200);
    const g = res.body.data;
    expect(g.deviceId).toBe(deviceId);
    expect(g.schoolId).toBe(w.schoolA);
    expect(g.offlineDays).toBe(7);
    const expires = new Date(g.expiresAt).getTime();
    expect(expires).toBeGreaterThanOrEqual(before + 7 * DAY - 5000);
    expect(expires).toBeLessThanOrEqual(Date.now() + 7 * DAY + 5000);

    const me = await w.api().get('/api/v1/auth/me').set(w.adminA.auth);
    expect(g.context.permissions).toEqual(me.body.data.permissions);
    expect(g.context.school.id).toBe(w.schoolA);
    // Minimum context only: no secrets or token material.
    expect(JSON.stringify(g)).not.toMatch(/password|token|hash/i);

    const row = await w.owner.registeredDevice.findUnique({
      where: { schoolId_id: { schoolId: w.schoolA, id: deviceId } },
    });
    expect(row.label).toBe('Office PC');
    expect(row.revokedAt).toBeNull();
    const audits = await w.owner.auditLog.count({
      where: { schoolId: w.schoolA, action: 'device.registered', entityId: deviceId },
    });
    expect(audits).toBe(1);
  });

  it('re-registering refreshes the grant without a second registration entry', async () => {
    const deviceId = randomUUID();
    const first = await register(w.adminA, { deviceId });
    await new Promise((r) => setTimeout(r, 20));
    const second = await register(w.adminA, { deviceId });
    expect(second.status).toBe(200);
    expect(new Date(second.body.data.expiresAt) > new Date(first.body.data.expiresAt)).toBe(true);
    const audits = await w.owner.auditLog.count({
      where: { action: 'device.registered', entityId: deviceId },
    });
    expect(audits).toBe(1);
  });

  it('validates the device id and needs an active school', async () => {
    expect((await register(w.adminA, { deviceId: 'not-a-uuid' })).status).toBe(422);
    expect((await register(w.adminA, { deviceId: randomUUID(), extra: 1 })).status).toBe(422);
    // The platform administrator has no school membership, so no offline grant.
    const res = await register(w.platform, { deviceId: randomUUID() });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('never hands one account’s device to another account', async () => {
    const deviceId = randomUUID();
    await register(w.adminA, { deviceId });
    const teacher = await w.login('teacher@a.example.test');
    const res = await register(teacher, { deviceId });
    expect(res.status).toBe(409);
    const row = await w.owner.registeredDevice.findUnique({
      where: { schoolId_id: { schoolId: w.schoolA, id: deviceId } },
      select: { membershipId: true },
    });
    const adminMembership = await w.owner.schoolMembership.findFirst({
      where: { schoolId: w.schoolA, user: { email: 'admin@a.example.test' } },
    });
    expect(row.membershipId).toBe(adminMembership.id);
  });

  it('lists only the caller’s own devices and marks the current one', async () => {
    const mine = randomUUID();
    await register(w.adminA, { deviceId: mine });
    const teacher = await w.login('teacher@a.example.test');
    const theirs = randomUUID();
    await register(teacher, { deviceId: theirs });

    const res = await w
      .api()
      .get('/api/v1/sync/devices')
      .set(w.adminA.auth)
      .set('X-Device-Id', mine);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((d) => d.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
    expect(res.body.data.find((d) => d.id === mine).current).toBe(true);
  });

  it('a revoked device gets no new grant; others’ devices cannot be revoked', async () => {
    const deviceId = randomUUID();
    await register(w.adminA, { deviceId });
    const teacher = await w.login('teacher@a.example.test');

    const foreign = await w.api().delete(`/api/v1/sync/devices/${deviceId}`).set(teacher.auth);
    expect(foreign.status).toBe(404);

    const del = await w.api().delete(`/api/v1/sync/devices/${deviceId}`).set(w.adminA.auth);
    expect(del.status).toBe(200);
    const again = await register(w.adminA, { deviceId });
    expect(again.status).toBe(403);
    expect(again.body.error.code).toBe('DEVICE_REVOKED');
    expect(
      await w.owner.auditLog.count({ where: { action: 'device.revoked', entityId: deviceId } }),
    ).toBe(1);
  });

  it('keeps devices separate per school, even with the same id', async () => {
    const deviceId = randomUUID();
    expect((await register(w.adminA, { deviceId })).status).toBe(200);
    expect((await register(w.adminB, { deviceId })).status).toBe(200);
    const rows = await w.owner.registeredDevice.findMany({ where: { id: deviceId } });
    expect(rows.map((r) => r.schoolId).sort()).toEqual([w.schoolA, w.schoolB].sort());
    const listB = await w.api().get('/api/v1/sync/devices').set(w.adminB.auth);
    expect(listB.body.data.map((d) => d.id)).toContain(deviceId);
    // School B can revoke its own row without touching School A's.
    await w.api().delete(`/api/v1/sync/devices/${deviceId}`).set(w.adminB.auth);
    const a = await w.owner.registeredDevice.findUnique({
      where: { schoolId_id: { schoolId: w.schoolA, id: deviceId } },
    });
    expect(a.revokedAt).toBeNull();
  });

  it('database rules: RLS fails closed, no deletes, membership is immutable', async () => {
    const [{ count }] = await w.prisma.$queryRawUnsafe(
      'SELECT count(*)::int AS count FROM registered_devices',
    );
    expect(count).toBe(0);
    await expect(w.prisma.$executeRawUnsafe('DELETE FROM registered_devices')).rejects.toThrow(
      /permission denied/i,
    );
    const device = await w.owner.registeredDevice.findFirst({ where: { schoolId: w.schoolA } });
    const other = await w.owner.schoolMembership.findFirst({
      where: { schoolId: w.schoolA, id: { not: device.membershipId } },
    });
    await expect(
      w.owner.registeredDevice.update({
        where: { schoolId_id: { schoolId: w.schoolA, id: device.id } },
        data: { membershipId: other.id },
      }),
    ).rejects.toThrow(/immutable/i);
  });
});
