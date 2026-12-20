import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { markId } from '@sms/shared';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';
import { actionsFor } from './ApprovalTab.jsx';
import { markProblem, saveMarks } from './localExams.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const me = {
  user: { id: 'u1', email: 't@a.test', fullName: 'Teacher A' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'TEACHER', name: 'Teacher' }],
  permissions: ['school.read', 'students.read', 'results.enter', 'results.submit'],
  schools: [SCHOOL],
};
const PAPER = {
  id: '11111111-1111-4111-8111-111111111111',
  entityType: 'exam.paper',
  schoolId: 's1',
  classId: 'c1',
  className: 'Grade 5 – A',
  subjectName: 'Mathematics',
  examName: 'Quiz',
  maxMarks: 20,
  status: 'DRAFT',
  note: null,
};
const E1 = '22222222-2222-4222-8222-222222222222';

async function download(db, paper = PAPER) {
  await db.schoolConfig.put(paper);
  await db.students.put({ id: 'st1', schoolId: 's1', firstName: 'Zara', lastName: 'Khan' });
  await db.enrollments.put({
    id: E1,
    schoolId: 's1',
    studentId: 'st1',
    classId: 'c1',
    endDate: null,
  });
}

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

function open(path) {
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

describe('marks on the device', () => {
  it('explains why a mark cannot be accepted', () => {
    expect(markProblem(20, { status: 'SCORED', score: '21' })).toBe('The maximum is 20');
    expect(markProblem(20, { status: 'SCORED', score: '-1' })).toMatch(/negative/);
    expect(markProblem(20, { status: 'SCORED', score: '1.234' })).toMatch(/decimal/);
    expect(markProblem(20, { status: 'SCORED', score: '' })).toBe('Enter a mark');
    expect(markProblem(20, { status: 'ABSENT', score: '' })).toBeNull();
    expect(markProblem(20, { status: 'SCORED', score: '20' })).toBeNull();
  });

  it('queues one operation per changed mark, under the derived id', async () => {
    const db = openSchoolDb('s1', 'u1');
    const marks = [{ enrollmentId: E1, studentId: 'st1', status: 'SCORED', score: '18' }];
    expect(await saveMarks(db, 'dev', PAPER, marks)).toBe(1);
    expect(await saveMarks(db, 'dev', PAPER, marks)).toBe(0);
    const [op] = await db.outbox.toArray();
    expect(op).toMatchObject({
      entityType: 'exam.mark',
      entityId: markId(PAPER.id, E1),
      opType: 'CREATE',
    });
    expect(op.payload).toMatchObject({ paperId: PAPER.id, score: 18 });
    await expect(saveMarks(db, 'dev', PAPER, [{ ...marks[0], score: '25' }])).rejects.toThrow(
      /maximum/,
    );
    expect(await db.outbox.count()).toBe(1);
  });

  it('offers only the actions a person may take', () => {
    const names = (status, ...perms) =>
      actionsFor(status, (p) => perms.includes(p)).map((a) => a.action);
    expect(names('SUBMITTED', 'results.review')).toEqual(['review', 'reject']);
    expect(names('REVIEWED', 'results.review')).toEqual([]);
    expect(names('APPROVED', 'results.publish')).toEqual(['publish']);
    expect(names('PUBLISHED', 'results.publish', 'results.approve')).toEqual([
      'unpublish',
      'reopen',
    ]);
  });
});

describe('examinations screen', () => {
  it('takes a draft mark without a connection and refuses one above the maximum', async () => {
    const db = openSchoolDb('s1', 'u1');
    await download(db);
    open('/exams');
    const field = await screen.findByLabelText('Mark for Zara Khan');
    const row = screen.getByRole('listitem', { name: 'Zara Khan' });
    const save = screen.getByRole('button', { name: 'Save draft' });
    fireEvent.change(field, { target: { value: '30' } });
    expect(within(row).getByText('The maximum is 20')).toBeTruthy();
    expect(save.disabled).toBe(true);
    fireEvent.change(field, { target: { value: '17.5' } });
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    expect(await within(row).findByText('Waiting to synchronise')).toBeTruthy();
    expect((await db.examResults.toArray())[0]).toMatchObject({ score: 17.5 });
    // Online-only work is not offered to a teacher.
    expect(screen.queryByRole('tab', { name: 'Approval' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Grading rules' })).toBeNull();
  });

  it('does not let a submitted paper be changed', async () => {
    await download(openSchoolDb('s1', 'u1'), { ...PAPER, status: 'SUBMITTED' });
    open('/exams');
    const field = await screen.findByLabelText('Mark for Zara Khan');
    expect(field.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
  });
});
