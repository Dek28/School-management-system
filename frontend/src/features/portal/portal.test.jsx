import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { visibleNav } from '../../app/navigation.js';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const base = {
  user: { id: 'u1', email: 'p@a.test', fullName: 'Parent' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'PARENT', name: 'Parent' }],
  schools: [SCHOOL],
};
const parent = {
  ...base,
  permissions: [
    'school.read',
    'portal.view',
    'finance.view.own',
    'results.view.own',
    'students.read',
  ],
};
const office = {
  ...base,
  permissions: [
    'school.read',
    'portal.view',
    'finance.view.own',
    'results.view.own',
    'students.read.all',
  ],
};
const labels = (me) => visibleNav(me).map((i) => i.label);

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });
const person = (id, fullName) => ({
  studentId: id,
  kind: 'CHILD',
  relationship: 'Mother',
  admissionNo: `2026-000${id}`,
  fullName,
  gender: 'FEMALE',
  status: 'ACTIVE',
  className: 'Grade 5 – A',
  sectionName: null,
  academicYear: '2026',
});
let requested;
function open(people) {
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url) => {
      const p = String(url).replace(/^.*\/api\/v1/, '');
      requested.push(p);
      if (p === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (p === '/auth/me') return ok(parent);
      if (p === '/portal/people') return ok(people);
      if (p.endsWith('/profile')) {
        const id = p.split('/')[3];
        return ok({
          ...person(id, id === '1' ? 'Amina Hassan' : 'Omar Ali'),
          dateOfBirth: '2015-01-01',
          admissionDate: '2024-01-01',
          guardians: [],
        });
      }
      if (p.endsWith('/overview')) {
        return ok({ today: '2026-12-15', attendance: { counts: {}, rate: null }, events: [] });
      }
      if (p.includes('/statement')) {
        return ok({ currency: 'USD', totals: { due: '0.00', billed: '0.00', paid: '0.00' } });
      }
      return json(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } });
    }),
  );
  render(
    <MemoryRouter initialEntries={['/portal']}>
      <App />
    </MemoryRouter>,
  );
}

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

describe('portal navigation', () => {
  it('gives a parent one portal entry instead of separate results and fees', () => {
    expect(labels(parent)).toContain('My portal');
    expect(labels(parent)).not.toContain('Results');
    expect(labels(parent)).not.toContain('School fees');
  });
  it('does not show the portal to office staff who hold the permission only to invite', () => {
    expect(labels(office)).not.toContain('My portal');
  });
});

describe('the portal page', () => {
  it('lets a parent switch between children and asks only for the chosen child', async () => {
    open([person('1', 'Amina Hassan'), person('2', 'Omar Ali')]);
    expect(await screen.findByText(/Amina Hassan/, { selector: 'option' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Child'), { target: { value: '2' } });
    await screen.findByText(/Omar Ali/, { selector: 'option' });
    await vi.waitFor(() => expect(requested).toContain('/portal/students/2/profile'));
    // Nothing is requested for any student the server did not list.
    expect(requested.filter((p) => /students\/(?!1\/|2\/)/.test(p))).toEqual([]);
  });

  it('says so when the school has linked nobody', async () => {
    open([]);
    expect(await screen.findByText(/has not linked your account/i)).toBeTruthy();
  });

  it('is clear that resources and messages are not available yet', async () => {
    open([person('1', 'Amina Hassan')]);
    expect(await screen.findByText(/not available yet/i)).toBeTruthy();
  });
});
