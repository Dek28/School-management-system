import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';
import { readLocalStudents } from './localStudents.js';
import { registrationBody } from './common.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A' };
const USER = { id: 'u1', email: 'r@a.test', fullName: 'Rita Registrar' };
const PERMS = ['school.read', 'students.read', 'students.create', 'students.export'];
const me = {
  user: USER,
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: { ...SCHOOL, status: 'ACTIVE' },
  roles: [{ key: 'X', name: 'X' }],
  permissions: PERMS,
  schools: [{ ...SCHOOL, status: 'ACTIVE' }],
};

const STUDENT = {
  id: 'st1',
  admissionNo: '2026-0001',
  firstName: 'Zara',
  lastName: 'Khan',
  fullName: 'Zara Khan',
  gender: 'FEMALE',
  status: 'ACTIVE',
  archivedAt: null,
  duplicateOfId: null,
  placement: null,
};

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data, meta) => json(200, { success: true, data, ...(meta && { meta }) });

function api(calls) {
  return vi.fn((url, init = {}) => {
    const path = String(url)
      .replace(/^.*\/api\/v1/, '')
      .replace(/^\/students\/$/, '/students');
    calls.push({
      method: init.method ?? 'GET',
      path,
      body: init.body ? JSON.parse(init.body) : null,
    });
    if (path === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
    if (path === '/auth/me') return ok(me);
    if (path === '/sync/status') return ok({ minClientProtocolVersion: 1, protocolVersion: 1 });
    if (path.startsWith('/sync/bootstrap')) return ok({ cursor: '0', entityTypes: [] });
    if (path.startsWith('/sync/pull')) return ok({ changes: [], cursor: '0', hasMore: false });
    if (path.startsWith('/sync/conflicts')) return ok([]);
    if (path === '/students' && init.method === 'POST')
      return json(201, { success: true, data: { ...STUDENT, firstName: 'New', lastName: 'Kid' } });
    if (path.startsWith('/students?')) return ok([STUDENT], { page: 1, pageSize: 25, total: 1 });
    if (path.startsWith('/academics/structure'))
      return ok({
        academicYearId: null,
        years: [],
        gradeLevels: [],
        classes: [],
        sections: [],
      });
    if (path === '/school' || path === '/dashboard') return ok({});
    return json(404, { success: false, error: { code: 'NOT_FOUND', message: 'not found' } });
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

describe('registration body', () => {
  it('nests contact and guardian and omits empty values', () => {
    const body = registrationBody({
      firstName: 'A',
      lastName: 'B',
      dateOfBirth: '2015-01-01',
      gender: 'MALE',
      phone: '123',
      guardianName: 'G',
    });
    expect(body.contact).toEqual({ phone: '123' });
    expect(body.guardian).toEqual({ fullName: 'G', relationship: 'Guardian' });
    expect(body).not.toHaveProperty('otherNames');
    expect(registrationBody({ firstName: 'A' })).not.toHaveProperty('contact');
  });
});

describe('students from this device', () => {
  it('filters, sorts and marks registrations the server has not accepted', async () => {
    const db = openSchoolDb('s1', 'u1');
    const base = { schoolId: 's1', createdAtLocal: 1, _syncState: 'CONFIRMED' };
    expect((await readLocalStudents(db)).hasData).toBe(false);
    await db.students.bulkPut([
      {
        ...base,
        id: 'a',
        entityType: 'student',
        firstName: 'Zed',
        lastName: 'Adams',
        admissionNo: '2026-0002',
        status: 'ACTIVE',
        gender: 'MALE',
      },
      {
        ...base,
        id: 'b',
        entityType: 'student',
        firstName: 'Amy',
        lastName: 'Brown',
        admissionNo: '2026-0001',
        status: 'WITHDRAWN',
        gender: 'FEMALE',
      },
      {
        ...base,
        id: 'c',
        entityType: 'student',
        firstName: 'New',
        lastName: 'Local',
        status: 'ACTIVE',
        gender: 'FEMALE',
        _syncState: 'PENDING',
      },
    ]);
    const all = await readLocalStudents(db);
    expect(all.items.map((s) => s.lastName)).toEqual(['Adams', 'Brown', 'Local']);
    expect(all.items.find((s) => s.id === 'c').unsent).toBe(true);
    expect((await readLocalStudents(db, { q: 'amy' })).items.map((s) => s.id)).toEqual(['b']);
    expect((await readLocalStudents(db, { status: 'ACTIVE' })).meta.total).toBe(2);
    expect((await readLocalStudents(db, { page: 2, pageSize: 2 })).items).toHaveLength(1);
  });
});

describe('students page', () => {
  it('lists students and registers a new one with a nested request', async () => {
    const calls = [];
    vi.stubGlobal('fetch', api(calls));
    renderAt('/students');

    const table = await screen.findByRole('table', { name: 'Students' });
    expect(await within(table).findByText('Zara Khan')).toBeTruthy();
    expect(within(table).getByText('2026-0001')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Import from Excel/ })).toBeNull(); // no permission

    fireEvent.click(screen.getByRole('button', { name: 'Register student' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/First name/), { target: { value: 'New' } });
    fireEvent.change(within(dialog).getByLabelText(/Last name/), { target: { value: 'Kid' } });
    fireEvent.change(within(dialog).getByLabelText(/Date of birth/), {
      target: { value: '2015-05-05' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Gender/), { target: { value: 'MALE' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register' }));

    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/students')).toBe(true),
    );
    const post = calls.find((c) => c.method === 'POST' && c.path === '/students');
    expect(post.body).toMatchObject({
      firstName: 'New',
      lastName: 'Kid',
      gender: 'MALE',
      dateOfBirth: '2015-05-05',
    });
    expect(await screen.findByText(/admission number 2026-0001/)).toBeTruthy();
  });
});
