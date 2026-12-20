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
      if (p === '/server/status') return ok(status);
      if (p.startsWith('/server/outbox')) {
        return ok(
          p.includes('CONFLICT')
            ? [
                {
                  id: '1',
                  entityType: 'attendance',
                  opType: 'UPDATE',
                  lastError: 'Different value',
                },
              ]
            : [],
        );
      }
      if (p === '/local-servers' && init?.method === 'POST') {
        return ok({ server: { id: 'x', name: 'Office' }, token: 'srv_ONETIME', expiresAt: 'z' });
      }
      if (p === '/local-servers') {
        return ok([
          {
            id: 'x',
            name: 'Office',
            status: 'ACTIVE',
            lastSeenAt: null,
            relayedTotal: 3,
            version: 2,
          },
        ]);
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
    mode: 'local',
    cloudConfigured: true,
    outbox: { PENDING: 4, ACKED: 9, CONFLICT: 1, REJECTED: 0 },
    oldestPendingAt: null,
    lastContactAt: null,
    lastSuccessAt: null,
    lastError: 'The cloud could not be reached',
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

describe('School server', () => {
  it('shows what is waiting, the last problem, and conflicts to review', async () => {
    open('/school-server', ['servers.read']);
    expect(await screen.findByText('Waiting to be sent')).toBeTruthy();
    expect(screen.getByText(/The cloud could not be reached/)).toBeTruthy();
    expect(await screen.findByText('Different value')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Registered servers' })).toBeNull();
  });

  it('in the cloud, shows the code once and lets an administrator register a server', async () => {
    status = { ...status, mode: 'cloud' };
    open('/school-server?tab=servers', ['servers.read', 'servers.manage']);
    expect(await screen.findByText('Office')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Name, for example/), { target: { value: 'Office' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create enrolment code' }));
    expect(await screen.findByText('srv_ONETIME')).toBeTruthy();
    expect(bodies).toEqual([{ name: 'Office' }]);
  });

  it('is closed without the permission', async () => {
    open('/school-server', ['students.read']);
    await vi.waitFor(() => expect(screen.queryByText('School server')).toBeNull());
    expect(calls).not.toContain('/server/status');
  });
});
