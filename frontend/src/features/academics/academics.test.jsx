import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb, ensureProfile, updateProfile } from '../../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';
import { readLocalStructure } from './localStructure.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A' };
const USER = { id: 'u1', email: 'admin@a.test', fullName: 'Amina Admin' };
const ADMIN_PERMS = ['school.read', 'academics.read', 'academics.manage', 'academics.years.manage'];
const READER_PERMS = ['school.read', 'academics.read'];
const meFor = (permissions) => ({
  user: USER,
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: { ...SCHOOL, status: 'ACTIVE' },
  roles: [{ key: 'X', name: 'X' }],
  permissions,
  schools: [{ ...SCHOOL, status: 'ACTIVE' }],
});

const meta = {
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const Y1 = {
  id: 'y1',
  name: '2026/27',
  startDate: '2026-09-01',
  endDate: '2027-06-30',
  status: 'ACTIVE',
  closedAt: null,
  ...meta,
};
const Y0 = {
  id: 'y0',
  name: '2025/26',
  startDate: '2025-09-01',
  endDate: '2026-06-30',
  status: 'CLOSED',
  closedAt: '2026-07-01T00:00:00.000Z',
  ...meta,
};
const LEVEL = { id: 'l1', name: 'Primary', sequence: 1, archivedAt: null, ...meta };
const GRADE = {
  id: 'g5',
  educationLevelId: 'l1',
  code: 'G5',
  name: 'Grade 5',
  sequence: 5,
  archivedAt: null,
  ...meta,
};
const MATH = { id: 'sub1', code: 'MATH', name: 'Mathematics', archivedAt: null, ...meta };
const CLASS_A = {
  id: 'c1',
  academicYearId: 'y1',
  gradeLevelId: 'g5',
  name: 'A',
  capacity: 35,
  status: 'ACTIVE',
  classTeacherId: 'm1',
  classroomId: null,
  archivedAt: null,
  ...meta,
};
const CLASS_OLD = {
  id: 'c0',
  academicYearId: 'y0',
  gradeLevelId: 'g5',
  name: 'Old',
  capacity: null,
  status: 'ACTIVE',
  classTeacherId: null,
  classroomId: null,
  archivedAt: null,
  ...meta,
};
const TERM = {
  id: 't1',
  academicYearId: 'y1',
  name: 'Term 1',
  kind: 'TERM',
  startDate: '2026-09-01',
  endDate: '2026-12-20',
  sequence: 1,
  archivedAt: null,
  ...meta,
};
const MEMBERS = [{ id: 'm1', fullName: 'Tariq Teacher' }];

const structure = (over = {}) => ({
  academicYearId: 'y1',
  years: [Y1, Y0],
  educationLevels: [LEVEL],
  gradeLevels: [GRADE],
  gradeSubjects: [],
  classrooms: [],
  subjects: [MATH],
  terms: [TERM],
  classes: [CLASS_A],
  sections: [],
  classSubjects: [],
  teacherAssignments: [],
  members: MEMBERS,
  ...over,
});

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

function api({ permissions, data = structure(), calls = [] }) {
  const me = meFor(permissions);
  return vi.fn((url, init = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, '');
    calls.push({
      method: init.method ?? 'GET',
      path,
      body: init.body ? JSON.parse(init.body) : null,
    });
    if (path === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
    if (path === '/auth/me') return ok(me);
    if (path === '/sync/devices' && init.method === 'POST') {
      const b = JSON.parse(init.body);
      return ok({
        deviceId: b.deviceId,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        offlineDays: 7,
        context: { user: USER, school: SCHOOL, roles: me.roles, permissions },
      });
    }
    if (path === '/sync/status') return ok({ minClientProtocolVersion: 1, protocolVersion: 1 });
    if (path === '/sync/push') return ok({ results: [] });
    if (path.startsWith('/sync/bootstrap')) {
      return ok(
        path.includes('entityType') ? { items: [], next: null } : { cursor: '0', entityTypes: [] },
      );
    }
    if (path.startsWith('/sync/pull')) return ok({ changes: [], cursor: '0', hasMore: false });
    if (path.startsWith('/sync/conflicts')) return ok([]);
    if (path.startsWith('/academics/structure')) return ok(data);
    if (path === '/academics/subjects' && init.method === 'POST')
      return json(201, { success: true, data: {} });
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

describe('reading the structure from this device', () => {
  const rec = (entityType, r) => ({
    ...r,
    entityType,
    schoolId: 's1',
    createdAtLocal: 1,
    _syncState: 'CONFIRMED',
    _server: r,
  });

  it('rebuilds the API shape from synchronised records, without local bookkeeping', async () => {
    const db = openSchoolDb('s1', 'u1');
    expect(await readLocalStructure(db, null)).toBeNull();
    await db.schoolConfig.bulkPut([
      rec('academic.year', Y1),
      rec('academic.year', Y0),
      rec('academic.grade', GRADE),
      rec('academic.grade', {
        ...GRADE,
        id: 'gx',
        code: 'GX',
        archivedAt: '2026-02-01T00:00:00.000Z',
      }),
      rec('academic.class', CLASS_A),
      rec('academic.class', CLASS_OLD),
      rec('academic.term', TERM),
      rec('school.module', { id: 'mod', moduleKey: 'x', enabled: true }),
    ]);
    const s = await readLocalStructure(db, null, MEMBERS);
    expect(s.academicYearId).toBe('y1'); // the active year by default
    expect(s.years.map((y) => y.name)).toEqual(['2026/27', '2025/26']);
    expect(s.gradeLevels.map((g) => g.code)).toEqual(['G5']); // archived hidden
    expect(s.classes.map((c) => c.name)).toEqual(['A']);
    expect(s.terms).toHaveLength(1);
    expect(s.members).toEqual(MEMBERS);
    expect(JSON.stringify(s)).not.toMatch(/_syncState|_server|createdAtLocal|schoolId/);
    // History: a closed year's classes stay readable.
    const old = await readLocalStructure(db, 'y0');
    expect(old.classes.map((c) => c.name)).toEqual(['Old']);
  });
});

describe('academic structure page', () => {
  it('shows years, calendar and classes, and lets an administrator add a subject', async () => {
    const calls = [];
    vi.stubGlobal('fetch', api({ permissions: ADMIN_PERMS, calls }));
    renderAt('/academics');

    expect(await screen.findByRole('heading', { name: 'Academic structure' })).toBeTruthy();
    const years = await screen.findByRole('table', { name: 'Academic years' });
    expect(within(years).getByText('2026/27')).toBeTruthy();
    expect(within(years).getByText('Closed')).toBeTruthy();
    expect(
      within(screen.getByRole('table', { name: 'Calendar' })).getByText('Term 1'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Classes' }));
    const classes = await screen.findByRole('table', { name: 'Classes' });
    expect(within(classes).getByText('Grade 5 – A')).toBeTruthy();
    expect(within(classes).getByText('Tariq Teacher')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Subjects and rooms' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add subject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add subject' });
    fireEvent.change(within(dialog).getByLabelText(/Code/), { target: { value: 'ART' } });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Art' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/academics/subjects')).toBe(true),
    );
    expect(calls.find((c) => c.path === '/academics/subjects').body).toEqual({
      code: 'ART',
      name: 'Art',
    });
    expect(await screen.findByText('Subject added.')).toBeTruthy();
  });

  it('offers no changes to a reader and none in a closed year', async () => {
    vi.stubGlobal('fetch', api({ permissions: READER_PERMS }));
    renderAt('/academics');
    await screen.findByRole('table', { name: 'Academic years' });
    expect(screen.queryByRole('button', { name: 'New academic year' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add period' })).toBeNull();
    cleanup();

    // An administrator looking at a closed year can read it but not change it.
    vi.stubGlobal(
      'fetch',
      api({
        permissions: ADMIN_PERMS,
        data: structure({ academicYearId: 'y0', classes: [CLASS_OLD], terms: [] }),
      }),
    );
    renderAt('/academics');
    expect(await screen.findByText(/2025\/26 is closed/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New academic year' })).toBeTruthy(); // years are separate
    expect(screen.queryByRole('button', { name: 'Add period' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Classes' }));
    expect(await screen.findByText('Grade 5 – Old')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add class' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
  });

  it('opens offline from the synchronised copy and offers no changes', async () => {
    const db = openSchoolDb('s1', 'u1');
    await ensureProfile('s1', 'u1');
    await updateProfile('s1', 'u1', {
      context: { user: USER, school: SCHOOL, roles: [], permissions: ADMIN_PERMS },
      grant: {
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        offlineDays: 7,
      },
      lastUsedAt: Date.now(),
    });
    const rec = (entityType, r) => ({
      ...r,
      entityType,
      schoolId: 's1',
      createdAtLocal: 1,
      _syncState: 'CONFIRMED',
      _server: r,
    });
    await db.schoolConfig.bulkPut([
      rec('academic.year', Y1),
      rec('academic.grade', GRADE),
      rec('academic.class', CLASS_A),
      rec('academic.term', TERM),
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    renderAt('/academics');
    expect(await screen.findByText(/showing the copy saved on this device/)).toBeTruthy();
    expect(await screen.findByRole('table', { name: 'Academic years' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New academic year' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Classes' }));
    expect(await screen.findByText('Grade 5 – A')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add class' })).toBeNull();
  });
});
