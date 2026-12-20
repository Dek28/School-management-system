import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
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
let bodies;
let status;
function open(path, permissions) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url, init) => {
      const p = String(url).replace(/^.*\/api\/v1/, '');
      calls.push(p);
      if (init?.body) bodies.push(JSON.parse(init.body));
      if (p === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (p === '/auth/me') return ok(me(permissions));
      if (p === '/ai/status') return ok(status);
      if (p === '/ai/ask') {
        return ok({
          answer: 'There are 120 students.',
          tools: [{ name: 'get_report', args: { key: 'population' }, failed: false }],
          provider: 'fake',
        });
      }
      if (p === '/ai/attention') {
        return ok([{ key: 'low-stock', label: 'Items at minimum', count: 3, where: '/inventory' }]);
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
  bodies = [];
  status = {
    configured: true,
    provider: 'fake',
    enabled: true,
    available: true,
    dailyLimit: 100,
    dailyUsed: 4,
    tools: [],
    notice: 'Questions go to fake, an outside service.',
  };
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AI assistant', () => {
  it('shows the privacy notice, sends only plain turns, and shows what was looked at', async () => {
    open('/assistant', ['ai.use']);
    expect(await screen.findByText(/an outside service/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Your question'), {
      target: { value: 'How many students?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('There are 120 students.')).toBeTruthy();
    expect(screen.getByText(/Looked at: report/)).toBeTruthy();
    expect(bodies).toEqual([{ messages: [{ role: 'user', text: 'How many students?' }] }]);
    expect(screen.getByText('Assistant (AI draft)')).toBeTruthy();
  });

  it('says plainly when it is switched off, and has no settings for a user who cannot manage them', async () => {
    status = { ...status, enabled: false, available: false };
    open('/assistant', ['ai.use']);
    expect(await screen.findByText(/switched off for this school/)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull();
  });

  it('lists attention counts that name nobody', async () => {
    open('/assistant?tab=attention', ['ai.use']);
    expect(await screen.findByText('Items at minimum')).toBeTruthy();
    expect(screen.getByText(/not decisions/)).toBeTruthy();
  });

  it('is closed without the permission', async () => {
    open('/assistant', ['students.read']);
    await vi.waitFor(() => expect(screen.queryByText('AI assistant')).toBeNull());
    expect(calls).not.toContain('/ai/status');
  });
});
