import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../App.jsx';
import { visibleNav, plannedModules, PLATFORM_NAV } from './navigation.js';
import { DataTable, Pagination } from '../components/ui/DataTable.jsx';
import { ConfirmDialog } from '../components/ui/Dialog.jsx';
import { niceTicks } from '../components/charts/Charts.jsx';
import { ErrorBoundary } from '../components/ui/ErrorBoundary.jsx';

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data, meta) => json(200, { success: true, data, ...(meta && { meta }) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const ADMIN_PERMS = [
  'audit.read',
  'reports.export',
  'roles.manage',
  'roles.read',
  'school.read',
  'users.manage',
  'users.read',
];
const me = (over = {}) => ({
  user: { id: 'u1', email: 'admin@a.test', fullName: 'Amina Admin' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'SCHOOL_ADMIN', name: 'School Administrator' }],
  permissions: ADMIN_PERMS,
  schools: [SCHOOL],
  ...over,
});

const DASHBOARD = {
  school: {
    code: 'SCH-A',
    name: 'School A',
    city: 'Mogadishu',
    country: 'SO',
    timezone: 'Africa/Mogadishu',
    defaultCurrency: 'USD',
    branchCount: 1,
    enabledModules: ['core'],
  },
  users: {
    total: 7,
    byStatus: { ACTIVE: 4, INVITED: 2, SUSPENDED: 1 },
    byRole: [{ key: 'TEACHER', name: 'Teacher', count: 3 }],
    customRoles: 1,
  },
  activity: {
    perDay: Array.from({ length: 14 }, (_, i) => ({
      day: `2026-11-${String(i + 10).padStart(2, '0')}`,
      count: i === 13 ? 5 : 0,
    })),
    recent: [
      {
        id: 'a1',
        action: 'user.invited',
        userId: 'u1',
        actorName: 'Amina Admin',
        occurredAt: new Date().toISOString(),
      },
    ],
  },
};

/** Fake API: signed in via the refresh cookie; routes answered from `routes` by path prefix. */
function fakeApi(meData, routes = {}) {
  return vi.fn((url) => {
    const path = String(url).replace(/^.*\/api\/v1/, '');
    if (path === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
    if (path === '/auth/me') return ok(meData);
    for (const [prefix, handler] of Object.entries(routes)) {
      if (path === prefix || path.startsWith(`${prefix}?`)) return handler(path);
    }
    return json(404, { success: false, error: { code: 'NOT_FOUND', message: 'not found' } });
  });
}

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('navigation filtering', () => {
  it('shows only implemented modules the user is allowed to use', () => {
    const labels = (m) =>
      visibleNav(m).flatMap((s) => [s.label, ...(s.children ?? []).map((c) => c.label)]);
    const admin = labels(me());
    expect(admin).toEqual(
      expect.arrayContaining([
        'Dashboard',
        'Settings',
        'Users',
        'Roles and permissions',
        'Audit log',
      ]),
    );
    // Planned modules (students, finance, …) are never shown, even to administrators.
    for (const m of plannedModules()) expect(admin).not.toContain(m.label);

    const teacher = labels(me({ permissions: ['school.read'] }));
    expect(teacher).toContain('Dashboard');
    expect(teacher).not.toContain('Users');
    expect(teacher).not.toContain('Settings'); // empty groups disappear
  });

  it('shows platform links only to holders of platform permissions', () => {
    expect(visibleNav(me(), PLATFORM_NAV)).toHaveLength(0);
    const platform = visibleNav(
      me({ activeSchool: null, platformPermissions: ['platform.schools.read'] }),
      PLATFORM_NAV,
    );
    expect(platform.map((l) => l.label)).toEqual([
      'Platform dashboard',
      'Schools',
      'Subscriptions',
    ]);
  });
});

describe('school dashboard', () => {
  it('shows real values from the API and lists planned widgets without numbers', async () => {
    vi.stubGlobal(
      'fetch',
      fakeApi(me(), {
        '/dashboard': () => ok(DASHBOARD),
        '/school': () => ok({ ...SCHOOL, branding: {}, modules: [] }),
      }),
    );
    renderAt('/');
    const active = await screen.findByText('Active users');
    expect(within(active.parentElement).getByText('4')).toBeTruthy();
    expect(
      within(screen.getByText('Pending invitations').parentElement).getByText('2'),
    ).toBeTruthy();
    expect(screen.getByText('User invited')).toBeTruthy();
    // Planned widgets are disclosed, never filled with figures.
    expect(screen.getByText(/Planned for this dashboard/)).toBeTruthy();
    expect(screen.queryByText(/Fees collected/i)?.closest('details')).toBeTruthy();
    // Quick actions follow permissions.
    expect(screen.getByRole('link', { name: /Invite user/ })).toBeTruthy();
  });

  it('hides user KPIs when the user lacks users.read', async () => {
    const limited = me({
      permissions: ['school.read'],
      roles: [{ key: 'TEACHER', name: 'Teacher' }],
    });
    vi.stubGlobal(
      'fetch',
      fakeApi(limited, {
        '/dashboard': () => ok({ school: DASHBOARD.school }),
        '/school': () => ok({ ...SCHOOL, branding: {}, modules: [] }),
      }),
    );
    renderAt('/');
    expect(await screen.findByText('Your roles')).toBeTruthy();
    expect(screen.queryByText('Active users')).toBeNull();
    expect(screen.queryByRole('link', { name: /Invite user/ })).toBeNull();
  });

  it('shows an error state with retry when the dashboard fails to load', async () => {
    vi.stubGlobal(
      'fetch',
      fakeApi(me(), {
        '/dashboard': () =>
          json(500, { success: false, error: { code: 'INTERNAL', message: 'Boom' } }),
      }),
    );
    renderAt('/');
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('blocks a page the user has no permission for', async () => {
    vi.stubGlobal('fetch', fakeApi(me({ permissions: ['school.read'] })));
    renderAt('/settings/users');
    expect(await screen.findByText('You do not have access to this page')).toBeTruthy();
  });
});

describe('platform dashboard', () => {
  it('sends a platform admin without a school to the platform overview', async () => {
    const admin = me({
      activeSchool: null,
      schools: [],
      roles: [],
      permissions: [],
      isPlatformAdmin: true,
      platformPermissions: ['platform.schools.read', 'platform.schools.manage'],
    });
    vi.stubGlobal(
      'fetch',
      fakeApi(admin, {
        '/platform/dashboard': () =>
          ok({
            schools: { total: 3, byStatus: { PENDING_SETUP: 1, ACTIVE: 1, SUSPENDED: 1 } },
            users: { total: 9 },
            registrations: [{ month: '2026-12', count: 3 }],
            recentSchools: [
              {
                id: 's1',
                name: 'School A',
                code: 'SCH-A',
                status: 'ACTIVE',
                registeredAt: '2026-12-01T00:00:00Z',
              },
            ],
          }),
        '/health/ready': () => ok({}),
      }),
    );
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Platform overview' })).toBeTruthy();
    expect(
      within((await screen.findByText('Total schools')).parentElement).getByText('3'),
    ).toBeTruthy();
    expect(screen.getByText(/No revenue is recorded yet/)).toBeTruthy();
  });
});

describe('components', () => {
  it('DataTable shows rows, empty and error states', () => {
    const cols = [{ key: 'name', header: 'Name' }];
    const { rerender } = render(<DataTable columns={cols} rows={[{ id: 1, name: 'Ada' }]} />);
    expect(screen.getByText('Ada')).toBeTruthy();
    rerender(<DataTable columns={cols} rows={[]} />);
    expect(screen.getByText('Nothing here yet')).toBeTruthy();
    rerender(<DataTable columns={cols} rows={null} error={new Error('Down')} />);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('Pagination reports the range and disables the ends', () => {
    const onPage = vi.fn();
    render(<Pagination page={1} pageSize={25} total={60} onPage={onPage} />);
    expect(screen.getByText('1–25 of 60')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous page' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it('ConfirmDialog confirms, cancels and closes on Escape', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete role?"
        onConfirm={onConfirm}
        onCancel={onCancel}
        confirmLabel="Delete"
        danger
      >
        Gone for good.
      </ConfirmDialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Delete role?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalled();
  });

  it('niceTicks gives round axis steps', () => {
    expect(niceTicks(0).at(-1)).toBeGreaterThan(0);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    // Counts never get fractional ticks.
    expect(niceTicks(2)).toEqual([0, 1, 2]);
    expect(niceTicks(10)).toEqual([0, 5, 10]);
    expect(niceTicks(1, 4, { integer: false })).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});

describe('error boundary', () => {
  it('replaces a crashed page with an error state instead of a blank screen', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Broken() {
      throw new Error('boom');
    }
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByText('This page failed to display')).toBeTruthy();
    expect(screen.queryByText('boom')).toBeNull(); // internals are not shown to users
    spy.mockRestore();
  });
});
