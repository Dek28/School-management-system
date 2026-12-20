import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../App.jsx';
import {
  deviceDb,
  ensureProfile,
  getProfile,
  hasPendingLogout,
  updateProfile,
} from '../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb, saveSnapshot } from '../offline/schoolDb.js';
import { createRepository } from '../offline/repository.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../offline/connectivity.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A' };
const USER = { id: 'u1', email: 'admin@a.test', fullName: 'Amina Admin' };
const PERMS = ['school.read', 'users.read', 'audit.read', 'roles.read'];
const ME = {
  user: USER,
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: { ...SCHOOL, status: 'ACTIVE' },
  roles: [{ key: 'SCHOOL_ADMIN', name: 'School Administrator' }],
  permissions: PERMS,
  schools: [{ ...SCHOOL, status: 'ACTIVE' }],
};
const DASHBOARD = {
  school: {
    code: 'SCH-A',
    name: 'School A',
    timezone: 'UTC',
    defaultCurrency: 'USD',
    branchCount: 1,
    enabledModules: [],
  },
  users: {
    total: 7,
    byStatus: { ACTIVE: 4, INVITED: 2, SUSPENDED: 1 },
    byRole: [],
    customRoles: 0,
  },
  activity: { perDay: [{ day: '2026-12-01', count: 1 }], recent: [] },
};

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });
const unreachable = () => vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));

/** Online API: refresh works, /auth/me and the device grant answer. */
function onlineApi(calls = []) {
  return vi.fn((url, init = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, '');
    calls.push(`${init.method ?? 'GET'} ${path}`);
    if (path === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
    if (path === '/auth/me') return ok(ME);
    if (path === '/auth/logout') return json(204, null);
    if (path === '/sync/devices' && init.method === 'POST') {
      const body = JSON.parse(init.body);
      return ok({
        deviceId: body.deviceId,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        offlineDays: 7,
        context: { user: USER, school: SCHOOL, roles: ME.roles, permissions: PERMS },
      });
    }
    if (path === '/sync/devices') return ok([]);
    if (path === '/dashboard') return ok(DASHBOARD);
    if (path === '/school') return ok({ ...SCHOOL, branding: {}, modules: [] });
    return json(404, { success: false, error: { code: 'NOT_FOUND', message: 'not found' } });
  });
}

async function grantOffline() {
  await ensureProfile('s1', 'u1');
  await updateProfile('s1', 'u1', {
    context: { user: USER, school: SCHOOL, roles: ME.roles, permissions: PERMS },
    grant: {
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      offlineDays: 7,
    },
    lastUsedAt: Date.now(),
  });
}

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

beforeEach(async () => {
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('opening without a connection', () => {
  it('opens the dashboard from the copy saved on this device when a valid grant exists', async () => {
    await grantOffline();
    await saveSnapshot(openSchoolDb('s1', 'u1'), 'dashboard', DASHBOARD);
    vi.stubGlobal('fetch', unreachable());

    renderAt('/');
    expect(await screen.findByText(/Working offline with data saved on this device/)).toBeTruthy();
    expect(await screen.findByText(/showing the copy saved on this device/)).toBeTruthy();
    const active = await screen.findByText('Active users');
    expect(within(active.parentElement).getByText('4')).toBeTruthy();

    // Only what works offline is offered; online-only pages explain themselves.
    const nav = screen.getByRole('navigation', { name: /main/i });
    expect(within(nav).getByText('Offline and sync')).toBeTruthy();
    expect(within(nav).queryByText('Users')).toBeNull();
  });

  it('explains instead of opening when this device was never signed in online', async () => {
    vi.stubGlobal('fetch', unreachable());
    renderAt('/');
    expect(await screen.findByText('Sign in once while connected')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('refuses an expired grant', async () => {
    await grantOffline();
    await updateProfile('s1', 'u1', {
      grant: {
        issuedAt: 'x',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        offlineDays: 7,
      },
    });
    vi.stubGlobal('fetch', unreachable());
    renderAt('/');
    expect(await screen.findByText('Offline access has expired')).toBeTruthy();
  });

  it('shows online-only pages as needing a connection', async () => {
    await grantOffline();
    vi.stubGlobal('fetch', unreachable());
    renderAt('/settings/users');
    expect(await screen.findByText('This page needs a connection')).toBeTruthy();
  });
});

describe('local save and sign-out', () => {
  it('saves a test operation locally, keeps it across a remount, and guards sign-out', async () => {
    await grantOffline();
    vi.stubGlobal('fetch', unreachable());
    const first = renderAt('/offline');

    const input = await screen.findByLabelText('Note');
    fireEvent.change(input, { target: { value: 'Saved while offline' } });
    const save = screen.getByRole('button', { name: 'Save on this device' });
    // Enabled once this device's profile has loaded from IndexedDB.
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    expect(await screen.findByText('Saved while offline')).toBeTruthy();
    expect(screen.getAllByText('Waiting to be sent').length).toBeGreaterThan(0);
    first.unmount();

    // "Reload": a fresh app instance reads the same IndexedDB.
    renderAt('/offline');
    expect(await screen.findByText('Saved while offline')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getAllByText(/1 not synchronised/).length).toBeGreaterThan(0),
    );

    // Sign-out with a pending change asks first and can keep the data.
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Sign out with unsynchronised changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /keep changes on this device/ }));

    await waitFor(async () => expect(await hasPendingLogout()).toBe(true));
    expect((await getProfile('s1', 'u1')).grant).toBeNull();
    // The local change is still there for the next online sign-in.
    expect(await openSchoolDb('s1', 'u1').outbox.count()).toBe(1);
  });

  it('online: registers the device, stores the grant and erases local data on a clean sign-out', async () => {
    const calls = [];
    vi.stubGlobal('fetch', onlineApi(calls));
    renderAt('/');
    await screen.findByText('Active users');
    await waitFor(async () => expect((await deviceDb.profiles.toArray())[0]?.grant).toBeTruthy());
    expect(calls).toContain('POST /sync/devices');
    const db = openSchoolDb('s1', 'u1');
    await waitFor(async () => expect(await db.snapshots.get('dashboard')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(calls).toContain('POST /auth/logout'));
    expect((await getProfile('s1', 'u1')).grant).toBeNull();
    expect(await openSchoolDb('s1', 'u1').snapshots.count()).toBe(0);
  });

  it('a queued change cannot be written into another school', async () => {
    await grantOffline();
    const db = openSchoolDb('s1', 'u1');
    const repo = createRepository(db, { table: 'students', entityType: 'student', deviceId: 'd' });
    await expect(repo.create({ schoolId: 'other', name: 'x' })).rejects.toThrow(/another school/);
  });
});
