import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const me = (permissions) => ({
  user: { id: 'u1', email: 't@a.test', fullName: 'Tee' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'TEACHER', name: 'Teacher' }],
  permissions: ['school.read', ...permissions],
  schools: [SCHOOL],
});
const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

let calls;
function open(path, permissions) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url) => {
      const p = String(url).replace(/^.*\/api\/v1/, '');
      calls.push(p);
      if (p === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (p === '/auth/me') return ok(me(permissions));
      if (p === '/reports') {
        return ok([
          { key: 'inventory', group: 'Administrative', name: 'Inventory status', filters: [] },
        ]);
      }
      if (p === '/reports/inventory') {
        return ok({
          key: 'inventory',
          name: 'Inventory status',
          columns: [{ key: 'name', label: 'Item', type: 'text' }],
          rows: [{ name: 'Chalk' }],
          totals: {},
          chart: null,
          confidential: false,
          generatedAt: '2026-12-16T10:00:00.000Z',
        });
      }
      if (p === '/inventory/items') {
        return ok([
          { id: 'i1', code: 'CH', name: 'Chalk', unit: 'box', onHand: 2, minStock: 3, low: true },
        ]);
      }
      if (p === '/hr/me') return ok({ staff: null, balances: [], requests: [] });
      if (p === '/payroll/runs') {
        return ok([
          {
            id: 'r1',
            periodStart: '2026-11-01',
            status: 'DRAFT',
            employees: 2,
            net: '760.00',
            currency: 'USD',
          },
        ]);
      }
      if (p === '/communication/notifications') return ok({ unread: 0, items: [] });
      return ok([]);
    }),
  );
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  calls = [];
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('reports', () => {
  it('shows a report, saves a copy and offers export only with permission', async () => {
    open('/reports', ['inventory.read']);
    expect(await screen.findByText('Chalk')).toBeTruthy();
    expect(screen.getByText(/^Generated /)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Excel' })).toBeNull();
    const db = openSchoolDb('s1', 'u1');
    await vi.waitFor(async () => expect(await db.reportCache.count()).toBe(1));
  });

  it('labels the saved copy when the connection drops', async () => {
    open('/reports', ['inventory.read']);
    expect(await screen.findByText('Chalk')).toBeTruthy();
    const db = openSchoolDb('s1', 'u1');
    await vi.waitFor(async () => expect(await db.reportCache.count()).toBe(1));
    act(() => __setConnectivityForTests({ network: CONNECTIVITY.OFFLINE, authExpired: false }));
    expect(await screen.findByText(/Saved copy from/)).toBeTruthy();
    expect(screen.getByText('Chalk')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show report' })).toBeNull();
  });
});

describe('inventory without a connection', () => {
  it('switches to recording on the device when the connection drops', async () => {
    open('/inventory', ['inventory.read', 'inventory.manage']);
    expect(await screen.findByRole('tab', { name: 'Stock' })).toBeTruthy();
    act(() => __setConnectivityForTests({ network: CONNECTIVITY.OFFLINE, authExpired: false }));
    expect(await screen.findByText(/Record goods without a connection/)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Stock' })).toBeNull();
  });
});
