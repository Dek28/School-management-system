import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';
import { dayOff, lessonsFor, readTimetable } from './localTimetable.js';
import { today } from '../attendance/common.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const me = {
  user: { id: 'u1', email: 'p@a.test', fullName: 'Pat Parent' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'PARENT', name: 'Parent' }],
  permissions: ['school.read', 'students.read', 'timetable.read'],
  schools: [SCHOOL],
};

const lesson = (id, over) => ({
  id,
  entityType: 'timetable.lesson',
  schoolId: 's1',
  classId: 'c1',
  className: 'Grade 5 – A',
  sectionId: null,
  day: 6,
  periodId: 'p1',
  subjectName: 'Mathematics',
  teacherId: 't1',
  teacherName: 'Teacher A',
  classroomId: null,
  classroomName: null,
  ...over,
});

/** What a parent's device holds after synchronising. */
async function download(db) {
  await db.schoolConfig.bulkPut([
    { id: 'w', entityType: 'timetable.settings', workingDays: [4, 6, 0] },
    {
      id: 'p2',
      entityType: 'timetable.period',
      name: 'Break',
      kind: 'BREAK',
      startTime: '08:45',
      endTime: '09:00',
    },
    {
      id: 'p1',
      entityType: 'timetable.period',
      name: 'Period 1',
      kind: 'LESSON',
      startTime: '08:00',
      endTime: '08:45',
    },
  ]);
  await db.timetableEntries.bulkPut([
    lesson('l1'),
    lesson('l2', { sectionId: 'blue', day: 0, subjectName: 'Art' }),
    lesson('l3', { sectionId: 'red', day: 4, subjectName: 'Music' }),
  ]);
  await db.students.put({ id: 'st1', schoolId: 's1', firstName: 'Zara', lastName: 'Khan' });
  await db.enrollments.put({
    id: 'e1',
    schoolId: 's1',
    studentId: 'st1',
    classId: 'c1',
    sectionId: 'blue',
    endDate: null,
  });
  await db.events.put({
    id: 'ev1',
    schoolId: 's1',
    type: 'HOLIDAY',
    title: 'Founders Day',
    startDate: today(),
    endDate: today(),
    startTime: null,
    audience: 'EVERYONE',
  });
}

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

function open(path) {
  // Signed in, then every other request fails as it would offline.
  vi.stubGlobal(
    'fetch',
    vi.fn((url) => {
      const p = String(url).replace(/^.*\/api\/v1/, '');
      if (p === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (p === '/auth/me') return ok(me);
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
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('timetable on the device', () => {
  it('orders the week and periods, and picks a student’s lessons by section', async () => {
    const db = openSchoolDb('s1', 'u1');
    await download(db);
    const data = await readTimetable(db);
    expect(data.workingDays).toEqual([6, 0, 4]);
    expect(data.periods.map((p) => p.name)).toEqual(['Period 1', 'Break']);
    expect(
      lessonsFor(data, 'student', 'st1')
        .map((l) => l.id)
        .sort(),
    ).toEqual(['l1', 'l2']);
    expect(dayOff(data, today())).toBe('a holiday (Founders Day)');
    // 2030-01-04 is a Friday, not in this school's week.
    expect(dayOff(data, '2030-01-04')).toBe('not a working day');
    expect(dayOff(data, '2030-01-05')).toBeNull();
  });
});

describe('timetable and calendar screens', () => {
  it('shows a downloaded timetable without a connection, with no editing tools', async () => {
    await download(openSchoolDb('s1', 'u1'));
    open('/timetable');
    const table = await screen.findByRole('table');
    expect(await within(table).findByText('Mathematics')).toBeTruthy();
    expect(within(table).getByText('Saturday')).toBeTruthy();
    expect(within(table).queryByText('Friday')).toBeNull();
    fireEvent.change(screen.getByLabelText('View by'), { target: { value: 'student' } });
    // The student's own section (blue) and whole-class lessons, not the other section's.
    expect(await within(screen.getByRole('table')).findByText(/^Art/)).toBeTruthy();
    expect(within(screen.getByRole('table')).queryByText(/Music/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Add lesson/ })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Setup' })).toBeNull();
  });

  it('shows the downloaded calendar without a connection', async () => {
    await download(openSchoolDb('s1', 'u1'));
    open('/calendar');
    expect(await screen.findByText('Founders Day')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add event' })).toBeNull();
  });
});
