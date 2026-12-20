import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPORTS } from '../../src/modules/reports/definitions.js';
import { toCsv } from '../../src/modules/reports/export.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};

describe('export text', () => {
  it('never lets typed text become a formula, and keeps negative figures as figures', () => {
    const csv = toCsv({
      columns: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'net', label: 'Net', type: 'money' },
      ],
      rows: [
        { name: '=HYPERLINK("x")', net: '-5.00' },
        { name: '@cmd, "quoted"', net: '1.00' },
      ],
      totals: {},
    }).toString('utf8');
    expect(csv).toContain(`"'=HYPERLINK(""x"")",-5.00`);
    expect(csv).toContain(`"'@cmd, ""quoted""",1.00`);
  });
});

describe('reporting centre', () => {
  let w;
  let admin;
  let teacher;
  let accountant;
  let storekeeper;

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const login = async (email, role) => {
    await w.invite(w.adminA, email, [w.rolesA[role].id], `The ${role}`);
    return w.login(email);
  };
  const file = (s, path) =>
    get(s, path)
      .buffer(true)
      .parse((res, done) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    accountant = await login('money@a.example.test', 'ACCOUNTANT');
    storekeeper = await login('store@a.example.test', 'STOREKEEPER');
    teacher = await w.login('teacher@a.example.test');

    const year = ok(
      await post(admin, '/academics/years', {
        name: '2026/27',
        startDate: '2026-09-01',
        endDate: '2027-07-31',
      }),
      201,
    );
    for (const [firstName, gender] of [
      ['Amina', 'FEMALE'],
      ['=SUM(1)', 'MALE'],
    ]) {
      ok(
        await post(admin, '/students', {
          firstName,
          lastName: 'Pupil',
          gender,
          dateOfBirth: '2015-01-01',
          admissionDate: '2026-09-01',
        }),
        201,
      );
    }
    ok(
      await post(admin, '/inventory/items', {
        code: 'C1',
        name: 'Chalk',
        unit: 'box',
        minStock: 2,
      }),
      201,
    );
    expect(year.id).toBeTruthy();
  });

  afterAll(() => w?.close());

  it('runs every report on an almost empty school without failing', async () => {
    const list = ok(await get(admin, '/reports'));
    expect(list).toHaveLength(REPORTS.length);
    for (const { key } of list) {
      const res = await get(admin, `/reports/${key}${key === 'statement' ? '?search=nobody' : ''}`);
      expect([key, res.status]).toEqual([key, key === 'statement' ? 422 : 200]);
    }
  });

  it('lists only what a person may see and refuses the rest', async () => {
    const keys = async (s) => ok(await get(s, '/reports')).map((r) => r.key);
    expect(await keys(teacher)).toEqual([]);
    expect(await keys(storekeeper)).toEqual(['inventory']);
    expect(await keys(accountant)).toContain('collections');
    expect(await keys(accountant)).not.toContain('exam-results');
    expect((await get(teacher, '/reports/collections')).status).toBe(403);
    expect((await get(storekeeper, '/reports/payroll')).status).toBe(403);
    expect((await get(admin, '/reports/nothing')).status).toBe(404);
  });

  it('reconciles rows with totals and narrows by search and filter', async () => {
    const report = ok(await get(admin, '/reports/inventory?search=cha'));
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ code: 'C1', state: 'Low' });
    const population = ok(await get(admin, '/reports/population'));
    expect(population.rows).toContainEqual({ group: 'Students', status: 'Active', people: 2 });
    expect(ok(await get(admin, '/reports/inventory?search=zzz')).rows).toEqual([]);
    expect((await get(admin, '/reports/collections?from=2027-01-02&to=2027-01-01')).status).toBe(
      422,
    );
  });

  it('gives the same money figures as the finance module', async () => {
    const q = 'from=2026-01-01&to=2026-12-31';
    const central = ok(await get(accountant, `/reports/income?${q}`));
    const own = ok(await get(accountant, `/finance/reports/income?${q}`));
    expect([central.rows, central.totals]).toEqual([own.rows, own.totals]);
  });

  it('exports files only with permission, safely, and records it', async () => {
    expect((await get(storekeeper, '/reports/inventory?format=csv')).status).toBe(403);
    for (const [format, start] of [
      ['csv', '\uFEFFCode,'],
      ['xlsx', 'PK'],
      ['pdf', '%PDF'],
    ]) {
      const res = await file(admin, `/reports/inventory?format=${format}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toContain(`inventory.${format}`);
      expect(res.body.toString('utf8').startsWith(start)).toBe(true);
    }
    const rows = await w.owner.auditLog.findMany({ where: { action: 'reports.exported' } });
    expect(rows).toHaveLength(3);
  });

  it('counts classes, attendance and marks exactly as recorded', async () => {
    const mk = async (path, body) => ok(await post(admin, `/academics${path}`, body), 201);
    const year = await w.owner.academicYear.findFirst({ where: { schoolId: w.schoolA } });
    const term = await mk('/terms', {
      academicYearId: year.id,
      name: 'Term 1',
      kind: 'TERM',
      startDate: '2026-09-01',
      endDate: '2026-12-31',
    });
    const level = await mk('/education-levels', { name: 'Primary', sequence: 1 });
    const grade = await mk('/grade-levels', {
      educationLevelId: level.id,
      code: 'G5',
      name: 'Grade 5',
      sequence: 5,
    });
    const subject = await mk('/subjects', { code: 'math', name: 'Mathematics' });
    const klass = await mk('/classes', {
      academicYearId: year.id,
      gradeLevelId: grade.id,
      name: '5A',
      capacity: 30,
    });
    ok(
      await w
        .api()
        .put(`${API}/academics/classes/${klass.id}/subjects`)
        .set(admin.auth)
        .send({ subjects: [{ subjectId: subject.id, isCompulsory: true }] }),
    );
    const students = await w.owner.student.findMany({
      where: { schoolId: w.schoolA },
      orderBy: { admissionNo: 'asc' },
    });
    for (const s of students) {
      ok(
        await post(admin, `/students/${s.id}/enrollments`, {
          academicYearId: year.id,
          classId: klass.id,
          date: '2026-09-01',
        }),
        201,
      );
    }
    // Attendance and published marks are written straight to the records they report on.
    const enrollments = await w.owner.enrollment.findMany({ where: { schoolId: w.schoolA } });
    const classSubject = await w.owner.classSubject.findFirst({ where: { classId: klass.id } });
    await w.owner.studentAttendance.createMany({
      data: enrollments.map((e, i) => ({
        id: randomUUID(),
        schoolId: w.schoolA,
        enrollmentId: e.id,
        studentId: e.studentId,
        classId: klass.id,
        date: new Date('2026-09-02'),
        status: i ? 'ABSENT' : 'PRESENT',
      })),
    });
    const exam = await w.owner.exam.create({
      data: {
        schoolId: w.schoolA,
        academicYearId: year.id,
        termId: term.id,
        name: 'Final',
        type: 'FINAL',
        weight: 100,
      },
    });
    const paper = await w.owner.examPaper.create({
      data: {
        schoolId: w.schoolA,
        examId: exam.id,
        classId: klass.id,
        classSubjectId: classSubject.id,
        maxMarks: 50,
      },
    });
    await w.owner.mark.createMany({
      data: enrollments.map((e, i) => ({
        id: randomUUID(),
        schoolId: w.schoolA,
        paperId: paper.id,
        enrollmentId: e.id,
        studentId: e.studentId,
        status: 'SCORED',
        score: i ? 20 : 45,
      })),
    });

    const report = async (path) => ok(await get(admin, `/reports/${path}`));
    expect((await report('subject-performance')).rows).toEqual([]);
    // Publishing normally goes through approval; here only the published state matters.
    await w.owner.$transaction([
      w.owner.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`),
      w.owner.examPaper.update({ where: { id: paper.id }, data: { status: 'PUBLISHED' } }),
    ]);
    expect((await report('subject-performance')).rows).toEqual([
      { label: 'Mathematics', students: 2, marks: 2, average: 65, highest: 90, lowest: 40 },
    ]);
    expect((await report('class-performance')).rows[0]).toMatchObject({ label: '5A', average: 65 });
    expect((await report('exam-results?search=amina')).rows).toMatchObject([
      { name: 'Amina Pupil', subject: 'Mathematics', outOf: 50 },
    ]);
    const byGrade = await report('enrolment-grade');
    expect(byGrade.rows).toEqual([{ label: 'Grade 5', female: 1, male: 1, other: 0, total: 2 }]);
    expect(byGrade.totals).toEqual({ female: 1, male: 1, other: 0, total: 2 });
    expect((await report(`enrolment?classId=${klass.id}`)).rows).toHaveLength(2);
    expect((await report('enrolment-trend')).rows[0]).toMatchObject({ students: 2 });
    const attendance = await report('attendance-trend?from=2026-09-01&to=2026-09-30');
    expect(attendance.rows).toEqual([
      { label: '2026-09', present: 1, late: 0, absent: 1, excused: 0, rate: 50 },
    ]);
    expect((await report('capacity')).rows[0]).toMatchObject({ enrolled: 2, free: 28 });
    expect((await report('promotions')).rows[0]).toMatchObject({ label: '5A', open: 2 });
  });

  it('totals statements and finalised payroll from the records', async () => {
    const [student] = await w.owner.student.findMany({
      where: { schoolId: w.schoolA },
      orderBy: { admissionNo: 'asc' },
    });
    const year = await w.owner.academicYear.findFirst({ where: { schoolId: w.schoolA } });
    const category = ok(
      await post(admin, '/finance/categories', { name: 'Tuition', kind: 'TUITION' }),
      201,
    );
    ok(
      await post(admin, '/finance/invoices', {
        studentId: student.id,
        academicYearId: year.id,
        dueDate: '2027-06-30',
        lines: [{ feeCategoryId: category.id, amount: '120.50', description: 'Term 1' }],
      }),
      201,
    );
    const statement = ok(await get(accountant, `/reports/statement?search=${student.admissionNo}`));
    expect(statement.rows).toMatchObject([
      { what: 'Invoice', charged: '120.50', paid: '0.00', balance: '120.50' },
    ]);
    expect(statement.totals).toEqual({ charged: '120.50', paid: '0.00' });

    const staff = ok(
      await post(admin, '/staff', {
        firstName: 'Sado',
        lastName: 'Staff',
        gender: 'FEMALE',
        category: 'TEACHER',
        employmentDate: '2025-01-01',
      }),
      201,
    );
    ok(
      await post(admin, '/payroll/salaries', {
        staffId: staff.id,
        basic: '400',
        effectiveFrom: '2025-01-01',
      }),
      201,
    );
    const run = ok(await post(admin, '/payroll/runs', { month: '2026-09' }), 201);
    const payroll = async () =>
      ok(await get(accountant, '/reports/payroll?from=2026-01-01&to=2026-12-31'));
    expect((await payroll()).rows).toEqual([]);
    const principal = await login('head@a.example.test', 'PRINCIPAL');
    const approved = ok(
      await post(principal, `/payroll/runs/${run.id}/approve`, { version: run.version }),
    );
    ok(await post(principal, `/payroll/runs/${run.id}/finalize`, { version: approved.version }));
    expect((await payroll()).totals).toEqual({
      staff: 1,
      basic: '400.00',
      allowances: '0.00',
      deductions: '0.00',
      net: '400.00',
      paid: '0.00',
    });
  });

  it('shows another school none of this', async () => {
    expect(ok(await get(w.adminB, '/reports/inventory')).rows).toEqual([]);
    expect(ok(await get(w.adminB, '/reports/population')).rows).toEqual([]);
  });
});
