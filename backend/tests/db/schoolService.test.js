import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { ZodError } from 'zod';
import { MODULE_KEYS, DEFAULT_ENABLED_MODULES } from '@sms/shared';
import { createSchoolService } from '../../src/modules/schools/school.service.js';
import { schoolRepository } from '../../src/modules/schools/school.repository.js';
import { appClient, hasTestDb, ownerClient, schoolInput, truncateAll } from './helpers.js';

describe.skipIf(!hasTestDb)('school onboarding service (real database, application role)', () => {
  let app;
  let owner;
  let service;

  beforeAll(() => {
    app = appClient();
    owner = ownerClient();
    service = createSchoolService({ prisma: app });
  });
  beforeEach(() => truncateAll(owner));
  afterAll(async () => {
    await app?.$disconnect();
    await owner?.$disconnect();
  });

  it('registers a school with settings, branding, main branch, modules and an invited administrator', async () => {
    const input = schoolInput({ code: 'alpha-1', defaultLanguage: 'so' });
    const school = await service.registerSchool(input);

    expect(school).toMatchObject({
      code: 'ALPHA-1',
      status: 'PENDING_SETUP',
      defaultLanguage: 'so',
      version: 1,
    });
    expect(school.settings).toMatchObject({
      weekStartsOn: 6,
      offlineGrantDays: 7,
      timeFormat: '24h',
    });
    expect(school.branding).toMatchObject({ displayName: input.name, primaryColor: '#2563EB' });
    expect(school.branches).toEqual([expect.objectContaining({ code: 'MAIN', isMain: true })]);
    expect(school.modules).toHaveLength(MODULE_KEYS.length);
    expect(
      school.modules
        .filter((m) => m.enabled)
        .map((m) => m.moduleKey)
        .sort(),
    ).toEqual([...DEFAULT_ENABLED_MODULES].sort());
    expect(school.memberships).toEqual([
      { status: 'INVITED', user: expect.objectContaining({ email: input.administrator.email }) },
    ]);
  });

  it('rejects a duplicate school code with a 409', async () => {
    await service.registerSchool(schoolInput({ code: 'DUP-1' }));
    await expect(service.registerSchool(schoolInput({ code: 'dup-1' }))).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('validates input before touching the database', async () => {
    await expect(
      service.registerSchool(schoolInput({ timezone: 'Mars/Olympus' })),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      service.registerSchool(schoolInput({ defaultCurrency: 'dollars' })),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      service.registerSchool({ ...schoolInput(), schoolId: 'x' }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(await owner.school.count()).toBe(0);
  });

  it('is atomic: a failure late in registration leaves nothing behind', async () => {
    const spy = vi
      .spyOn(schoolRepository, 'createMembership')
      .mockRejectedValueOnce(new Error('boom'));
    const input = schoolInput({ code: 'ATOMIC' });
    await expect(service.registerSchool(input)).rejects.toThrow('boom');
    spy.mockRestore();
    expect(await owner.school.count({ where: { code: 'ATOMIC' } })).toBe(0);
    expect(await owner.schoolBranch.count()).toBe(0);
    expect(await owner.schoolModule.count()).toBe(0);
  });

  it('activates, suspends with a reason and reactivates; rejects invalid transitions', async () => {
    const { id } = await service.registerSchool(schoolInput());
    await expect(service.suspendSchool(id, { reason: 'Unpaid' })).rejects.toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
    });

    const active = await service.activateSchool(id);
    expect(active.status).toBe('ACTIVE');
    expect(active.activatedAt).toBeInstanceOf(Date);

    await expect(service.suspendSchool(id, {})).rejects.toBeInstanceOf(ZodError);
    const suspended = await service.suspendSchool(id, { reason: 'Subscription expired' });
    expect(suspended).toMatchObject({
      status: 'SUSPENDED',
      suspensionReason: 'Subscription expired',
    });

    const again = await service.activateSchool(id);
    expect(again).toMatchObject({ status: 'ACTIVE', suspensionReason: null });
    expect(again.version).toBe(4);
  });

  it('refuses to activate a school whose setup is incomplete', async () => {
    const { id } = await service.registerSchool(schoolInput());
    await owner.schoolMembership.deleteMany({ where: { schoolId: id } });
    await expect(service.activateSchool(id)).rejects.toThrow(/administrator/);
  });

  it('updates branding with optimistic concurrency', async () => {
    const { id, branding } = await service.registerSchool(schoolInput());
    const updated = await service.updateBranding(id, {
      version: branding.version,
      primaryColor: '#059669',
    });
    expect(updated).toMatchObject({ primaryColor: '#059669', version: 2 });
    await expect(
      service.updateBranding(id, { version: branding.version, primaryColor: '#DC2626' }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', details: { currentVersion: 2 } });
  });

  it('switches modules on and off', async () => {
    const { id } = await service.registerSchool(schoolInput());
    const modules = await service.setModules(id, { library: true, finance: false });
    const byKey = Object.fromEntries(modules.map((m) => [m.moduleKey, m.enabled]));
    expect(byKey).toMatchObject({ library: true, finance: false });
    await expect(service.setModules(id, { teleportation: true })).rejects.toBeInstanceOf(ZodError);
  });

  it('reuses one identity for a person administering two schools', async () => {
    const a = await service.registerSchool(schoolInput());
    const b = await service.registerSchool(schoolInput());
    const admin = { email: 'Head.Teacher@Example.test', fullName: 'Head Teacher' };
    const first = await service.assignAdministrator(a.id, admin);
    const second = await service.assignAdministrator(b.id, admin);
    const repeat = await service.assignAdministrator(a.id, admin);

    expect(first.user.id).toBe(second.user.id);
    expect(first.user.email).toBe('head.teacher@example.test');
    expect(repeat.created).toBe(false);
    expect(await owner.user.count({ where: { email: 'head.teacher@example.test' } })).toBe(1);
    expect(await owner.schoolMembership.count({ where: { userId: first.user.id } })).toBe(2);
  });

  it('returns 404 for an unknown school', async () => {
    await expect(service.getOverview('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject(
      {
        status: 404,
      },
    );
  });
});
