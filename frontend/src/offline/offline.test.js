import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SYNC_STATES } from '@sms/shared';
import { deleteSchoolDb, openSchoolDb } from './schoolDb.js';
import {
  createRepository,
  exportUnsynced,
  unsyncedCount,
  unsyncedOperations,
} from './repository.js';
import {
  deviceDb,
  ensureProfile,
  findOfflineProfile,
  grantIsValid,
  updateProfile,
} from './deviceDb.js';
import {
  CONNECTIVITY,
  currentStatus,
  getConnectivity,
  probe,
  __setConnectivityForTests,
} from './connectivity.js';
import { storageEstimate } from './storage.js';

const DAY = 86_400_000;
const context = {
  user: { id: 'u1', email: 'a@x.test', fullName: 'A' },
  school: { id: 's1', code: 'S1', name: 'School 1' },
  roles: [],
  permissions: ['school.read'],
};
const grant = (ms) => ({
  issuedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + ms).toISOString(),
  offlineDays: 7,
});

beforeEach(async () => {
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  await deleteSchoolDb('s2', 'u1');
});
afterEach(() => vi.unstubAllGlobals());

describe('local repository', () => {
  it('writes the record and its outbox operation together', async () => {
    const db = openSchoolDb('s1', 'u1');
    const repo = createRepository(db, {
      table: 'testRecords',
      entityType: 'test.note',
      deviceId: 'd1',
    });
    const { record, op } = await repo.create({ text: 'hello' });

    expect(record).toMatchObject({ schoolId: 's1', _syncState: SYNC_STATES.PENDING, version: 0 });
    expect(op).toMatchObject({
      schoolId: 's1',
      userId: 'u1',
      deviceId: 'd1',
      entityType: 'test.note',
      entityId: record.id,
      opType: 'CREATE',
      status: SYNC_STATES.PENDING,
    });
    // Local-only fields (_syncState, …) never travel in the payload.
    expect(Object.keys(op.payload).some((k) => k.startsWith('_'))).toBe(false);
    expect(await db.testRecords.count()).toBe(1);
    expect(await unsyncedCount(db)).toBe(1);

    await repo.update({ id: record.id, text: 'changed' });
    const ops = await unsyncedOperations(db);
    expect(ops.map((o) => o.opType)).toEqual(['CREATE', 'UPDATE']);
  });

  it('stores neither the record nor the operation when the transaction fails', async () => {
    const db = openSchoolDb('s1', 'u1');
    const repo = createRepository(db, {
      table: 'testRecords',
      entityType: 'test.note',
      deviceId: 'd1',
    });
    const { record } = await repo.create({ text: 'one' });

    await expect(repo.create({ id: record.id, text: 'dup' })).rejects.toThrow(/already exists/);
    await expect(repo.update({ id: 'missing', text: 'x' })).rejects.toThrow(/not found/);
    // A failure while adding the outbox entry rolls back the record write too.
    const spy = vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('disk full'));
    await expect(repo.update({ id: record.id, text: 'lost' })).rejects.toThrow('disk full');
    spy.mockRestore();

    expect((await db.testRecords.get(record.id)).text).toBe('one');
    expect(await db.outbox.count()).toBe(1);
  });

  it('refuses records of another school and keeps schools in separate databases', async () => {
    const a = openSchoolDb('s1', 'u1');
    const b = openSchoolDb('s2', 'u1');
    expect(a.name).not.toBe(b.name);
    const repo = createRepository(a, {
      table: 'testRecords',
      entityType: 'test.note',
      deviceId: 'd',
    });
    await expect(repo.create({ schoolId: 's2', text: 'x' })).rejects.toThrow(/another school/);
    await createRepository(b, {
      table: 'testRecords',
      entityType: 'test.note',
      deviceId: 'd',
    }).create({
      text: 'b',
    });
    expect(await a.testRecords.count()).toBe(0);
    expect(await b.testRecords.count()).toBe(1);
  });

  it('keeps pending changes when the database is closed and reopened (reload)', async () => {
    let db = openSchoolDb('s1', 'u1');
    await createRepository(db, {
      table: 'testRecords',
      entityType: 'test.note',
      deviceId: 'd',
    }).create({
      text: 'persist me',
    });
    db.close();
    const { default: Dexie } = await import('dexie');
    const reopened = new Dexie(db.name);
    await reopened.open();
    expect((await reopened.table('testRecords').toArray())[0].text).toBe('persist me');
    expect(await reopened.table('outbox').count()).toBe(1);
    reopened.close();
  });

  it('exports unsynchronised operations as a JSON document', async () => {
    const db = openSchoolDb('s1', 'u1');
    await createRepository(db, {
      table: 'testRecords',
      entityType: 'test.note',
      deviceId: 'd',
    }).create({
      text: 'x',
    });
    const out = await exportUnsynced(db, { profile: { deviceId: 'd' } });
    expect(out).toMatchObject({
      format: 'sms-unsynced-export',
      schoolId: 's1',
      userId: 'u1',
      deviceId: 'd',
    });
    expect(out.operations).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(out)).operations[0].payload.text).toBe('x');
  });
});

describe('offline grant on this device', () => {
  it('explains why the app may not open offline', async () => {
    expect((await findOfflineProfile()).reason).toBe('NEVER_SIGNED_IN');

    await ensureProfile('s1', 'u1');
    // A profile without a server grant (never synchronised) is not usable either.
    expect((await findOfflineProfile()).reason).toBe('NEVER_SIGNED_IN');

    await updateProfile('s1', 'u1', { context, grant: grant(7 * DAY) });
    const ok = await findOfflineProfile();
    expect(ok.reason).toBeNull();
    expect(grantIsValid(ok.profile)).toBe(true);
    // No password or token material is ever stored.
    expect(JSON.stringify(ok.profile)).not.toMatch(/password|token|hash/i);

    await updateProfile('s1', 'u1', { grant: grant(-1000) });
    expect((await findOfflineProfile()).reason).toBe('EXPIRED');
    await updateProfile('s1', 'u1', { grant: null });
    expect((await findOfflineProfile()).reason).toBe('SIGNED_OUT');
    await updateProfile('s1', 'u1', { grant: grant(DAY), revoked: true });
    expect((await findOfflineProfile()).reason).toBe('REVOKED');
  });

  it('honours the grant expiry time exactly', async () => {
    await ensureProfile('s1', 'u1');
    const p = await updateProfile('s1', 'u1', { context, grant: grant(DAY) });
    const exp = new Date(p.grant.expiresAt).getTime();
    expect(grantIsValid(p, exp - 1)).toBe(true);
    expect(grantIsValid(p, exp)).toBe(false);
  });
});

describe('connectivity', () => {
  const answer = (status) =>
    vi.fn(() => Promise.resolve({ ok: status < 400, status, json: async () => ({}) }));

  it('distinguishes online, server unavailable, offline and expired authentication', async () => {
    vi.stubGlobal('fetch', answer(200));
    expect(await probe()).toBe(CONNECTIVITY.ONLINE);

    vi.stubGlobal('fetch', answer(503));
    expect(await probe()).toBe(CONNECTIVITY.SERVER_UNAVAILABLE);

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    expect(await probe()).toBe(CONNECTIVITY.SERVER_UNAVAILABLE);

    // A 4xx still proves the server is there.
    vi.stubGlobal('fetch', answer(404));
    expect(await probe()).toBe(CONNECTIVITY.ONLINE);

    // navigator.onLine === false is trusted for "offline" without a request.
    const fetchSpy = answer(200);
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await probe()).toBe(CONNECTIVITY.OFFLINE);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: true });
    expect(currentStatus(getConnectivity())).toBe(CONNECTIVITY.AUTH_EXPIRED);
    __setConnectivityForTests({ authExpired: false });
  });
});

describe('storage', () => {
  it('reports warning levels from the storage estimate', async () => {
    // jsdom has no StorageManager; install a stand-in for this test only.
    const est = (usage, quota) =>
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: { estimate: async () => ({ usage, quota }) },
      });
    est(10, 100);
    expect((await storageEstimate()).level).toBe('ok');
    est(85, 100);
    expect((await storageEstimate()).level).toBe('warn');
    est(96, 100);
    expect((await storageEstimate()).level).toBe('block');
    delete navigator.storage;
    expect(await storageEstimate()).toMatchObject({ supported: false, level: 'ok' });
  });
});
