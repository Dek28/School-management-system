import { SubscriptionNotice } from './Notice.jsx';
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
      if (p === '/subscription') {
        return ok({
          subscription: {
            planName: 'Basic',
            state: 'EXPIRED',
            endsOn: '2026-01-01',
            modules: ['students'],
            offline: false,
            limits: { students: 50, users: null, storageMb: null },
          },
          usage: { students: 7, users: 2, storageBytes: 0 },
          invoices: [
            {
              id: 'i1',
              number: 'SUB-000001',
              periodStart: '2025-12-01',
              periodEnd: '2025-12-31',
              amount: '25',
              currency: 'USD',
              status: 'PAID',
              payments: [],
            },
          ],
          supportEmail: null,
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

describe('plan page', () => {
  it('shows the plan, its use and limits', async () => {
    open('/settings/account', ['school.settings.manage']);
    expect(await screen.findByText('7 of 50')).toBeTruthy();
    expect(screen.getByText('Basic')).toBeTruthy();
    expect(screen.getByText('Not included')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Number' })).toBeTruthy();
  });

  it('is closed without the settings permission', async () => {
    open('/settings/account', ['students.read']);
    await vi.waitFor(() => expect(screen.queryByText('Plan and school profile')).toBeNull());
    expect(calls).not.toContain('/subscription');
  });
});

describe('subscription notice', () => {
  it('says what an expired subscription means, and nothing when it is active', () => {
    const { rerender } = render(<SubscriptionNotice subscription={{ state: 'EXPIRED' }} />);
    expect(screen.getByRole('status').textContent).toMatch(/Nothing has been deleted/);
    rerender(<SubscriptionNotice subscription={{ state: 'ACTIVE' }} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
