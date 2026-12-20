import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const meWith = (permissions) => ({
  user: { id: 'u1', email: 'h@a.test', fullName: 'Hani HR' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'X', name: 'X' }],
  permissions,
  schools: [SCHOOL],
});

const STAFF = {
  id: 'e1',
  employeeNo: 'EMP-0001',
  fullName: 'Nadia Warsame',
  category: 'TEACHER',
  status: 'ACTIVE',
  department: null,
};
const GUARDIAN = {
  id: 'g1',
  fullName: 'Faduma Parent',
  preferredChannel: 'SMS',
  version: 1,
  account: null,
  archivedAt: null,
  children: [
    {
      studentId: 'st1',
      fullName: 'Zara Khan',
      admissionNo: '2026-0001',
      relationship: 'Mother',
      verified: false,
    },
  ],
};

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data, meta) => json(200, { success: true, data, ...(meta && { meta }) });

function stubApi(permissions) {
  const calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url, init = {}) => {
      const path = String(url).replace(/^.*\/api\/v1/, '');
      const method = init.method ?? 'GET';
      calls.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
      if (path === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (path === '/auth/me') return ok(meWith(permissions));
      if (path === '/sync/status') return ok({ minClientProtocolVersion: 1, protocolVersion: 1 });
      if (path.startsWith('/sync/bootstrap')) return ok({ cursor: '0', entityTypes: [] });
      if (path.startsWith('/sync/pull')) return ok({ changes: [], cursor: '0', hasMore: false });
      if (path.startsWith('/sync/conflicts')) return ok([]);
      if (path === '/staff/departments') return ok([]);
      if (path.startsWith('/staff?')) return ok([STAFF], { page: 1, pageSize: 25, total: 1 });
      if (path === '/guardians/g1') return ok(GUARDIAN);
      if (path === '/guardians/g1/children/st1/verify') return ok(GUARDIAN);
      return json(404, { success: false, error: { code: 'NOT_FOUND', message: 'not found' } });
    }),
  );
  return calls;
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

describe('staff list', () => {
  it('lists staff and hides registration without permission', async () => {
    stubApi(['school.read', 'staff.read']);
    renderAt('/staff');
    expect((await screen.findAllByText('Nadia Warsame')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Register staff member' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add department' })).toBeNull();
  });

  it('does not load staff for someone without access', async () => {
    const calls = stubApi(['school.read']);
    renderAt('/staff');
    await waitFor(() => expect(calls.some((c) => c.path === '/auth/me')).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.some((c) => c.path.startsWith('/staff'))).toBe(false);
  });
});

describe('guardian profile', () => {
  it('shows an unverified child and verifies the relationship', async () => {
    const calls = stubApi(['school.read', 'guardians.read', 'guardians.verify']);
    renderAt('/guardians/g1');
    expect(await screen.findByText('Not verified')).toBeTruthy();
    const row = screen.getByText('Zara Khan').closest('li');
    fireEvent.click(within(row).getByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({ method: 'POST', path: '/guardians/g1/children/st1/verify' }),
      ),
    );
    expect(within(row).queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('offers no verification without the permission', async () => {
    stubApi(['school.read', 'guardians.read']);
    renderAt('/guardians/g1');
    expect(await screen.findByText('Not verified')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Verify' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send invitation' })).toBeNull();
  });
});
