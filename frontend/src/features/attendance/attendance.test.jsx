import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { attendanceId } from '@sms/shared';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';
import { readRegister, readSetup, saveRegister } from './localRegister.js';
import { period, today } from './common.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const me = {
  user: { id: 'u1', email: 't@a.test', fullName: 'Tina Teacher' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'TEACHER', name: 'Teacher' }],
  permissions: ['school.read', 'students.read', 'attendance.mark'],
  schools: [SCHOOL],
};

const E1 = '11111111-1111-4111-8111-111111111111';
const E2 = '22222222-2222-4222-8222-222222222222';

/** What a teacher's device holds after synchronising: one class with two students. */
async function download(db) {
  await db.schoolConfig.bulkPut([
    { id: 'y1', entityType: 'academic.year', name: '2026/27', status: 'ACTIVE' },
    { id: 'g1', entityType: 'academic.grade', name: 'Grade 5' },
    { id: 'c1', entityType: 'academic.class', academicYearId: 'y1', gradeLevelId: 'g1', name: 'A' },
  ]);
  await db.students.bulkPut([
    { id: 'st1', schoolId: 's1', firstName: 'Zara', lastName: 'Khan', createdAtLocal: 1 },
    { id: 'st2', schoolId: 's1', firstName: 'Omar', lastName: 'Ali', createdAtLocal: 2 },
  ]);
  await db.enrollments.bulkPut(
    [
      [E1, 'st1'],
      [E2, 'st2'],
    ].map(([id, studentId]) => ({
      id,
      schoolId: 's1',
      studentId,
      classId: 'c1',
      startDate: '2020-01-01',
      endDate: null,
    })),
  );
}

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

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

describe('report periods', () => {
  it('covers a day, a Saturday-based week and a calendar month', () => {
    expect(period('day', '2026-12-11')).toEqual({ from: '2026-12-11', to: '2026-12-11' });
    // 2026-12-11 is a Friday.
    expect(period('week', '2026-12-11', 6)).toEqual({ from: '2026-12-05', to: '2026-12-11' });
    expect(period('week', '2026-12-11', 0)).toEqual({ from: '2026-12-06', to: '2026-12-12' });
    expect(period('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
});

describe('attendance on the device', () => {
  const slot = { classId: 'c1', date: '2026-12-10', session: 0 };
  const marks = (a, b) => [
    { enrollmentId: E1, studentId: 'st1', status: a },
    { enrollmentId: E2, studentId: 'st2', status: b },
  ];

  it('saves a class with queued operations, once per student, and survives reopening', async () => {
    const db = openSchoolDb('s1', 'u1');
    await download(db);
    expect((await readSetup(db)).classes).toEqual([{ id: 'c1', name: 'Grade 5 – A' }]);
    expect(await saveRegister(db, 'dev', slot, marks('PRESENT', 'ABSENT'))).toBe(2);
    expect(await saveRegister(db, 'dev', slot, marks('PRESENT', 'ABSENT'))).toBe(0);

    // Close the database as the browser would, then open it again.
    db.close();
    await db.open();
    const rows = await readRegister(db, slot);
    expect(rows.map((r) => [r.fullName, r.record.status, r.record._syncState])).toEqual([
      ['Omar Ali', 'ABSENT', 'PENDING'],
      ['Zara Khan', 'PRESENT', 'PENDING'],
    ]);
    const ops = await db.outbox.orderBy('createdAtLocal').toArray();
    expect(ops.map((o) => o.opType)).toEqual(['CREATE', 'CREATE']);
    expect(ops[0].entityId).toBe(attendanceId(E1, slot.date, 0));
    expect(ops[0].payload).toMatchObject({ enrollmentId: E1, date: slot.date, status: 'PRESENT' });
  });

  it('records a correction as a change to the same record', async () => {
    const db = openSchoolDb('s1', 'u1');
    await download(db);
    await saveRegister(db, 'dev', slot, marks('PRESENT', 'ABSENT'));
    expect(await saveRegister(db, 'dev', slot, marks('LATE', 'ABSENT'))).toBe(1);
    expect(await db.attendance.count()).toBe(2);
    const ops = await db.outbox.orderBy('createdAtLocal').toArray();
    expect(ops.map((o) => o.opType)).toEqual(['CREATE', 'CREATE', 'UPDATE']);
    expect(ops[2].payload.status).toBe('LATE');
  });
});

describe('marking screen', () => {
  it('marks a whole class without a connection and shows it as waiting', async () => {
    const db = openSchoolDb('s1', 'u1');
    await download(db);
    // Signed in, then every other request fails as it would offline.
    vi.stubGlobal(
      'fetch',
      vi.fn((url) => {
        const path = String(url).replace(/^.*\/api\/v1/, '');
        if (path === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
        if (path === '/auth/me') return ok(me);
        return json(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } });
      }),
    );
    render(
      <MemoryRouter initialEntries={['/attendance']}>
        <App />
      </MemoryRouter>,
    );
    const zara = await screen.findByRole('listitem', { name: 'Zara Khan' });
    fireEvent.click(within(zara).getByRole('button', { name: 'Absent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark rest present' }));
    const save = screen.getByRole('button', { name: 'Save attendance' });
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    expect(await screen.findByText(/Saved 2 on this device/)).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('Waiting to synchronise')).toHaveLength(2));
    const stored = await db.attendance.toArray();
    expect(stored.map((r) => r.status).sort()).toEqual(['ABSENT', 'PRESENT']);
    expect(stored.every((r) => r.date === today())).toBe(true);
    // A teacher sees no school-wide or staff tools.
    expect(screen.queryByRole('tab', { name: 'Staff' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Rules' })).toBeNull();
  });
});
