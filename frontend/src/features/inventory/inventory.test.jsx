import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb } from '../../offline/schoolDb.js';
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

describe('inventory and transport', () => {
  it('warns of low stock and offers a reader no changes', async () => {
    open('/inventory', ['inventory.read']);
    expect(await screen.findByText(/Low stock: Chalk \(2 box\)/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record issue' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Assets' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Correct stock' })).toBeNull();
  });

  it('keeps the transport page from a teacher', async () => {
    open('/transport', ['attendance.mark']);
    expect(await screen.findByText(/do not have|not allowed|permission/i)).toBeTruthy();
    expect(calls).not.toContain('/transport/routes');
  });
});
