import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';
import { offlineProblem } from './offlineRules.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const me = {
  user: { id: 'u1', email: 'c@a.test', fullName: 'Cashier' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'ACCOUNTANT', name: 'Accountant' }],
  permissions: ['school.read', 'students.read', 'finance.read', 'payments.create'],
  schools: [SCHOOL],
};
const setup = {
  currency: 'USD',
  settings: { offlinePaymentsEnabled: false, version: 0 },
  methods: [{ id: 'm1', name: 'Cash', kind: 'CASH', requiresReference: false, archived: false }],
  categories: [],
  expenseCategories: [],
};
const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

let posts;
function open(path) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url, init) => {
      const p = String(url).replace(/^.*\/api\/v1/, '');
      if (p === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (p === '/auth/me') return ok(me);
      if (p === '/finance/setup') return ok(setup);
      if (p === '/finance/payments' && init.method === 'POST') {
        posts.push(init);
        return ok({});
      }
      if (p.startsWith('/finance/payments')) return ok([]);
      return json(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } });
    }),
  );
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  posts = [];
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('offline payment limits', () => {
  const rules = {
    offlinePaymentsEnabled: true,
    offlinePaymentLimit: '25.00',
    offlineDailyLimit: '40.00',
  };
  it('refuses what the school does not allow', () => {
    expect(offlineProblem(null, 0n, '1')).toMatch(/not switched on/);
    expect(offlineProblem(rules, 0n, '0')).toBe('Enter an amount');
    expect(offlineProblem(rules, 0n, '1.005')).toBe('Enter an amount');
    expect(offlineProblem(rules, 0n, '25.01')).toMatch(/per payment/);
    expect(offlineProblem(rules, 3000n, '10.01')).toMatch(/per day/);
    expect(offlineProblem(rules, 3000n, '10.00')).toBeNull();
  });
});

describe('the finance screen', () => {
  it('shows only the tabs a cashier may use and says payments are recorded by hand', async () => {
    open('/finance');
    expect(await screen.findByRole('tab', { name: 'Payments' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Cash till' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Setup' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Reports' })).toBeNull();
    expect(screen.getByText(/nothing is verified/i)).toBeTruthy();
  });

  it('asks for a student before recording and sends nothing', async () => {
    open('/finance');
    fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Choose a student'));
    expect(posts).toHaveLength(0);
  });
});
