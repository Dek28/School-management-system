import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markId } from '@sms/shared';
import { withTenant } from '../../src/database/tenant.js';
import { buildWorkbook, readWorkbook } from '../../src/modules/students/xlsx.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const iso = (d) => d.toISOString().slice(0, 10);
const dayOffset = (n) => iso(new Date(Date.now() + n * 86_400_000));

const BANDS = [
  ['A', 80],
  ['B', 70],
  ['C', 60],
  ['D', 50],
  ['F', 0],
].map(([letter, minPercent]) => ({ letter, minPercent, remark: null }));

describe('examinations, grading and results', () => {
  let w;
  let admin;
  let adminB;
  let teacher;
  let teacher2;
  let parent;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${API}${path}`).set(s.auth).send(body);
  const patch = (s, path, body) => w.api().patch(`${API}${path}`).set(s.auth).send(body);
  const del = (s, path) => w.api().delete(`${API}${path}`).set(s.auth);

  const grading = (over = {}) => ({
    version: 0,
    passMark: 50,
    rounding: 'NEAREST',
    decimals: 1,
    rankingEnabled: true,
    rankingTies: 'SHARE',
    promotionMinAverage: 50,
    promotionMaxFailed: 0,
    bands: BANDS,
    subjectRules: [],
    ...over,
  });
  const sheet = async (paper, s = teacher) => ok(await get(s, `/exams/papers/${paper}/marks`));
  const enrollmentOf = (i) => fx.enrollments[i];
  const entry = (i, score, over = {}) => ({
    enrollmentId: enrollmentOf(i),
    status: 'SCORED',
    score,
    remark: null,
    ...over,
  });
  const enter = (paper, entries, s = teacher) =>
    put(s, `/exams/papers/${paper}/marks`, { entries });
  const paperNow = async (id) => ok(await get(admin, '/exams/papers')).find((p) => p.id === id);
  const move = async (s, id, action, note) =>
    post(s, `/exams/papers/${id}/transition`, {
      action,
      version: (await paperNow(id)).version,
      note: note ?? null,
    });
  const toPublished = async (id) => {
    ok(await move(teacher, id, 'submit'));
    ok(await move(admin, id, 'review'));
    ok(await move(admin, id, 'approve'));
    ok(await move(admin, id, 'publish'));
  };

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    adminB = w.adminB;
    teacher = await w.login('teacher@a.example.test');
    fx.teacher2 = await w.invite(
      admin,
      'teacher2@a.example.test',
      [w.rolesA.TEACHER.id],
      'Second Teacher',
    );
    teacher2 = await w.login('teacher2@a.example.test');
    const parentMember = await w.invite(
      admin,
      'parent@a.example.test',
      [w.rolesA.PARENT.id],
      'Pat Parent',
    );
    parent = await w.login('parent@a.example.test');

    const mk = async (path, body) => ok(await post(admin, `/academics${path}`, body), 201);
    fx.year = await mk('/years', {
      name: 'Current',
      startDate: dayOffset(-120),
      endDate: dayOffset(200),
    });
    ok(await post(admin, `/academics/years/${fx.year.id}/activate`, { version: fx.year.version }));
    fx.term = await mk('/terms', {
      academicYearId: fx.year.id,
      name: 'Term 1',
      kind: 'TERM',
      startDate: dayOffset(-100),
      endDate: dayOffset(60),
    });
    const level = await mk('/education-levels', { name: 'Primary', sequence: 1 });
    const grade = await mk('/grade-levels', {
      educationLevelId: level.id,
      code: 'G5',
      name: 'Grade 5',
      sequence: 5,
    });
    fx.math = await mk('/subjects', { code: 'math', name: 'Mathematics' });
    fx.art = await mk('/subjects', { code: 'art', name: 'Art' });
    fx.klass = await mk('/classes', {
      academicYearId: fx.year.id,
      gradeLevelId: grade.id,
      name: 'A',
    });
    ok(
      await put(admin, `/academics/classes/${fx.klass.id}/subjects`, {
        subjects: [
          { subjectId: fx.math.id, isCompulsory: true },
          { subjectId: fx.art.id, isCompulsory: true },
        ],
      }),
    );
    const list = ok(await get(admin, `/academics/classes/${fx.klass.id}/subjects`));
    fx.mathCs = list.find((r) => r.subjectId === fx.math.id).id;
    fx.artCs = list.find((r) => r.subjectId === fx.art.id).id;
    const assign = async (cs, membershipIds) =>
      ok(await put(admin, `/academics/class-subjects/${cs}/teachers`, { membershipIds }));
    await assign(fx.mathCs, [w.teacherA.id]);
    await assign(fx.artCs, [fx.teacher2.id]);

    fx.students = [];
    fx.enrollments = [];
    for (let n = 1; n <= 3; n += 1) {
      const s = ok(
        await post(admin, '/students', {
          firstName: `Pupil${n}`,
          lastName: `Last${n}`,
          dateOfBirth: `2015-02-0${n}`,
          gender: 'FEMALE',
          admissionDate: dayOffset(-100),
        }),
        201,
      );
      ok(
        await post(admin, `/students/${s.id}/enrollments`, {
          academicYearId: fx.year.id,
          classId: fx.klass.id,
          date: dayOffset(-100),
        }),
        201,
      );
      fx.students.push(s);
    }
    const schoolA = w.schoolA;
    for (const s of fx.students) {
      const en = await w.owner.enrollment.findFirst({
        where: { schoolId: schoolA, studentId: s.id },
      });
      fx.enrollments.push(en.id);
    }
    const guardian = ok(await post(admin, '/guardians', { fullName: 'Pat Parent' }), 201);
    ok(
      await post(admin, `/guardians/${guardian.id}/account`, {
        mode: 'link',
        membershipId: parentMember.id,
      }),
    );
    ok(
      await post(admin, `/guardians/${guardian.id}/children`, {
        studentId: fx.students[0].id,
        relationship: 'Mother',
      }),
      201,
    );
    ok(await post(admin, `/guardians/${guardian.id}/children/${fx.students[0].id}/verify`));
  });

  afterAll(() => w?.close());

  describe('grading rules', () => {
    it('starts without grade letters and with a 50 pass mark', async () => {
      const g = ok(await get(admin, '/exams/grading'));
      expect(g).toMatchObject({ passMark: 50, version: 0, bands: [], subjectRules: [] });
    });

    it('saves the school’s own scale and refuses an incomplete one', async () => {
      const noZero = grading({ bands: BANDS.slice(0, 2) });
      expect((await put(admin, '/exams/grading', noZero)).status).toBe(422);
      const twice = grading({ bands: [...BANDS, { letter: 'a', minPercent: 90, remark: null }] });
      expect((await put(admin, '/exams/grading', twice)).status).toBe(422);
      expect((await put(teacher, '/exams/grading', grading())).status).toBe(403);
      const saved = ok(await put(admin, '/exams/grading', grading()));
      expect(saved.bands.map((b) => b.letter)).toEqual(['A', 'B', 'C', 'D', 'F']);
      expect((await put(admin, '/exams/grading', grading())).status).toBe(409);
    });
  });

  describe('examinations and papers', () => {
    it('creates examinations whose weights cannot pass 100%', async () => {
      const mk = (name, type, weight, s = admin) =>
        post(s, '/exams', { termId: fx.term.id, name, type, weight });
      expect((await mk('Quiz', 'QUIZ', 40, teacher)).status).toBe(403);
      fx.quiz = ok(await mk('Quiz', 'QUIZ', 40), 201);
      fx.final = ok(await mk('Final', 'FINAL', 60), 201);
      const over = await mk('Extra', 'ASSIGNMENT', 1);
      expect(over.status).toBe(422);
      expect(over.body.error.message).toMatch(/101%/);
    });

    it('allocates subjects with a schedule, refusing clashes and dates outside the term', async () => {
      const make = (exam, body) =>
        post(admin, `/exams/${exam}/papers`, { classId: fx.klass.id, ...body });
      const outside = await make(fx.quiz.id, { maxMarks: 20, date: dayOffset(100) });
      expect(outside.status).toBe(422);
      const [quiz] = ok(
        await make(fx.quiz.id, {
          classSubjectIds: [fx.mathCs],
          maxMarks: 20,
          date: dayOffset(-5),
          startTime: '09:00',
          endTime: '10:00',
        }),
        201,
      );
      fx.quizMath = quiz.id;
      const clash = await make(fx.final.id, {
        classSubjectIds: [fx.mathCs],
        maxMarks: 100,
        date: dayOffset(-5),
        startTime: '09:30',
        endTime: '10:30',
      });
      expect(clash.status).toBe(409);
      expect(clash.body.error.message).toMatch(/already has Mathematics/);
      const [final] = ok(
        await make(fx.final.id, { classSubjectIds: [fx.mathCs], maxMarks: 100 }),
        201,
      );
      fx.finalMath = final.id;
      const [art] = ok(await make(fx.final.id, { classSubjectIds: [fx.artCs], maxMarks: 50 }), 201);
      fx.finalArt = art.id;
    });

    it('shows teachers only their own papers', async () => {
      const mine = ok(await get(teacher, '/exams/papers'));
      expect(mine.map((p) => p.subjectName)).toEqual(['Mathematics', 'Mathematics']);
      expect((await get(teacher2, `/exams/papers/${fx.quizMath}/marks`)).status).toBe(404);
      expect((await get(parent, '/exams/papers')).status).toBe(403);
      expect(ok(await get(adminB, '/exams/papers'))).toEqual([]);
      expect((await get(adminB, `/exams/papers/${fx.quizMath}/marks`)).status).toBe(404);
    });
  });

  describe('marks entry', () => {
    it.each([
      ['above the maximum', () => entry(0, 21), /maximum of 20/],
      ['negative', () => entry(0, -1), /negative/],
      ['with three decimals', () => entry(0, 1.234), /two decimal/],
      ['given to an absent student', () => entry(0, 5, { status: 'ABSENT' }), /no mark/],
      ['missing', () => entry(0, null), /Enter a mark/],
    ])('refuses a mark %s and saves nothing', async (_label, bad, message) => {
      const res = await enter(fx.quizMath, [entry(1, 10), bad()]);
      expect(res.status).toBe(422);
      expect(JSON.stringify(res.body.error.details)).toMatch(message);
      expect((await sheet(fx.quizMath)).students.every((s) => !s.mark)).toBe(true);
    });

    it('lets only the subject’s teacher enter marks', async () => {
      expect((await enter(fx.quizMath, [entry(0, 10)], teacher2)).status).toBe(403);
      expect((await enter(fx.quizMath, [entry(0, 10)], admin)).status).toBe(403);
    });

    it('saves marks in bulk and requires the current version to change one', async () => {
      const saved = ok(await enter(fx.quizMath, [entry(0, 18), entry(1, 10)]));
      expect(saved.saved).toBe(2);
      expect((await enter(fx.quizMath, [entry(0, 17)])).status).toBe(409);
      const changed = ok(await enter(fx.quizMath, [entry(0, 17, { version: 1 })]));
      expect(changed.marks[0]).toMatchObject({ score: 17, version: 2 });
      expect((await enter(fx.quizMath, [entry(0, 16, { version: 1 })])).status).toBe(409);
      ok(await enter(fx.quizMath, [entry(0, 18, { version: 2 })]));
      const audit = await w.owner.auditLog.count({
        where: { schoolId: w.schoolA, action: 'mark.changed' },
      });
      expect(audit).toBe(2);
    });

    it('is stopped by the database from exceeding the maximum or deleting marks', async () => {
      const asApp = (fn) => withTenant(w.prisma, w.schoolA, fn);
      await expect(
        asApp((tx) =>
          tx.mark.updateMany({ where: { paperId: fx.quizMath }, data: { score: 999 } }),
        ),
      ).rejects.toThrow(/above the maximum/);
      await expect(asApp((tx) => tx.mark.deleteMany({}))).rejects.toThrow(/permission denied/);
    });

    it('reads an Excel file and reports each bad row without writing', async () => {
      const template = await get(teacher, `/exams/papers/${fx.finalMath}/marks/template`)
        .buffer(true)
        .parse((res, done) => {
          const parts = [];
          res.on('data', (c) => parts.push(c));
          res.on('end', () => done(null, Buffer.concat(parts)));
        });
      expect(template.status).toBe(200);
      const rows = await readWorkbook(template.body);
      expect(rows).toHaveLength(4);
      const [one, two, three] = fx.students.map((s) => s.admissionNo);
      const upload = (body) =>
        w
          .api()
          .post(`${API}/exams/papers/${fx.finalMath}/marks/import`)
          .set(teacher.auth)
          .set('Content-Type', 'application/octet-stream')
          .send(buildWorkbook([{ name: 'Marks', rows: [['Admission no', 'Mark'], ...body] }]));
      const bad = ok(
        await upload([
          [one, 101],
          ['nobody', 5],
          [two, 'abc'],
        ]),
      );
      expect(bad.problems).toHaveLength(3);
      expect((await sheet(fx.finalMath)).students.every((s) => !s.mark)).toBe(true);
      const good = ok(
        await upload([
          [one, 70],
          [two, 'absent'],
          [three, ''],
        ]),
      );
      expect(good.problems).toEqual([]);
      expect(good.entries.map((e) => e.status)).toEqual(['SCORED', 'ABSENT']);
      ok(await enter(fx.finalMath, good.entries));
    });
  });

  describe('approval workflow', () => {
    it('cannot be submitted while a student has no mark', async () => {
      const res = await move(teacher, fx.quizMath, 'submit');
      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/1 student\(s\) have no mark/);
      ok(await enter(fx.quizMath, [entry(2, null, { status: 'EXEMPT' })]));
      ok(await enter(fx.finalMath, [entry(2, 40)]));
    });

    it('moves DRAFT → SUBMITTED → REVIEWED → APPROVED → PUBLISHED, each step authorised', async () => {
      expect((await move(admin, fx.quizMath, 'publish')).status).toBe(422);
      ok(await move(teacher, fx.quizMath, 'submit'));
      expect((await enter(fx.quizMath, [entry(0, 5, { version: 3 })])).status).toBe(422);
      expect((await move(teacher, fx.quizMath, 'review')).status).toBe(403);
      const stale = await post(admin, `/exams/papers/${fx.quizMath}/transition`, {
        action: 'review',
        version: 1,
        note: null,
      });
      expect(stale.status).toBe(409);
      expect((await move(admin, fx.quizMath, 'reject')).status).toBe(422);
      expect(ok(await move(admin, fx.quizMath, 'reject', 'Check row 1')).status).toBe('DRAFT');
      await toPublished(fx.quizMath);
      expect((await paperNow(fx.quizMath)).publishCount).toBe(1);
    });

    it('shows a parent nothing that is not published', async () => {
      ok(await move(teacher, fx.finalMath, 'submit'));
      ok(await move(admin, fx.finalMath, 'review'));
      ok(await move(admin, fx.finalMath, 'approve'));
      const card = ok(await get(parent, `/exams/reports/student/${fx.students[0].id}`));
      const math = card.result.subjects.find((s) => s.name === 'Mathematics');
      // Only the published quiz: 18/20.
      expect(math.percent).toBe(90);
      expect((await get(parent, `/exams/reports/student/${fx.students[1].id}`)).status).toBe(404);
      expect((await get(parent, `/exams/reports/class?classId=${fx.klass.id}`)).status).toBe(403);
      expect((await get(teacher, `/exams/reports/class?classId=${fx.klass.id}`)).status).toBe(403);
    });

    it("shows a student their own published results only, never a classmate's or a draft", async () => {
      const member = await w.invite(
        admin,
        'pupil@a.example.test',
        [w.rolesA.STUDENT.id],
        'Pupil Login',
      );
      ok(
        await post(admin, `/students/${fx.students[0].id}/account`, {
          mode: 'link',
          membershipId: member.id,
        }),
      );
      const pupil = await w.login('pupil@a.example.test');
      const card = ok(await get(pupil, `/exams/reports/student/${fx.students[0].id}`));
      const math = card.result.subjects.find((x) => x.name === 'Mathematics');
      expect(math.percent).toBe(90); // the approved but unpublished final paper is not included
      expect((await get(pupil, `/exams/reports/student/${fx.students[1].id}`)).status).toBe(404);
      expect((await get(pupil, `/exams/reports/transcript/${fx.students[1].id}`)).status).toBe(404);
    });

    it('republishes after an authorised unpublish', async () => {
      ok(await move(admin, fx.finalMath, 'publish'));
      ok(await move(admin, fx.finalMath, 'unpublish', 'Wrong date printed'));
      const again = ok(await move(admin, fx.finalMath, 'publish'));
      expect(again.publishCount).toBe(2);
    });

    it('tells the family once when results are published, and sends the exam timetable', async () => {
      const inbox = ok(await get(parent, '/communication/notifications')).items;
      const published = inbox.filter((n) => n.subject.startsWith('Results published:'));
      // Two papers published, one of them republished: two messages, not three.
      expect(published).toHaveLength(2);
      const exam = await w.owner.examPaper.findFirst({ where: { id: fx.quizMath } });
      await w.owner.examPaper.update({
        where: { id: exam.id },
        data: { date: new Date('2027-01-10T00:00:00Z'), startTime: '09:00' },
      });
      const send = () =>
        post(admin, '/communication/triggers/exam-schedule', { examId: exam.examId });
      expect(ok(await send()).messages).toBeGreaterThan(0);
      expect(ok(await send()).messages).toBe(0);
    });
  });

  describe('corrections', () => {
    it('changes a published mark only through a request someone else approves', async () => {
      const before = (await sheet(fx.finalMath)).students.find(
        (s) => s.enrollmentId === enrollmentOf(2),
      );
      const body = {
        markId: before.mark.id,
        status: 'SCORED',
        score: 45,
        remark: null,
        reason: 'Page two was not added up',
      };
      expect((await post(teacher, '/exams/corrections', { ...body, score: 101 })).status).toBe(422);
      const req1 = ok(await post(teacher, '/exams/corrections', body), 201);
      expect((await post(teacher, '/exams/corrections', body)).status).toBe(409);
      const decide = (s, c, approve, note) =>
        post(s, `/exams/corrections/${c.id}/decision`, {
          version: c.version,
          approve,
          note: note ?? null,
        });
      expect((await decide(teacher, req1, true)).status).toBe(403);
      expect((await decide(admin, req1, false)).status).toBe(422);
      expect(ok(await decide(admin, req1, true)).state).toBe('APPROVED');
      const after = (await sheet(fx.finalMath)).students.find(
        (s) => s.enrollmentId === enrollmentOf(2),
      );
      expect(after.mark.score).toBe(45);
      expect((await paperNow(fx.finalMath)).publishCount).toBe(3);
      expect((await decide(admin, req1, true)).status).toBe(409);
    });
  });

  describe('results and reports', () => {
    // Maths: quiz (weight 40, out of 20) and final (weight 60, out of 100).
    //   Pupil1: 18/20, 70/100      → 0.9×40 + 0.7×60 = 78
    //   Pupil2: 10/20, absent      → 0.5×40 + 0     = 20
    //   Pupil3: exempt, 45/100     → 45
    it('calculates weighted percentages, grades, positions and pass rates', async () => {
      const sheetData = ok(await get(admin, `/exams/reports/class?classId=${fx.klass.id}`));
      expect(sheetData.rows.map((r) => r.average)).toEqual([78, 20, 45]);
      expect(sheetData.rows.map((r) => r.position)).toEqual([1, 3, 2]);
      expect(sheetData.rows.map((r) => r.grade.letter)).toEqual(['B', 'F', 'F']);
      expect(sheetData.rows.map((r) => r.promotion)).toEqual([true, false, false]);
      expect(sheetData.summary).toMatchObject({
        students: 3,
        average: 47.7,
        passed: 1,
        failed: 2,
        passRate: 33.3,
        highest: 78,
        lowest: 20,
      });
    });

    it('reports by subject and by examination', async () => {
      const bySubject = ok(await get(admin, `/exams/reports/subjects?classId=${fx.klass.id}`));
      const math = bySubject.subjects.find((s) => s.name === 'Mathematics');
      expect(math).toMatchObject({ graded: 3, passed: 1, grades: { B: 1, F: 2 } });
      expect(bySubject.subjects.find((s) => s.name === 'Art')).toMatchObject({ graded: 0 });
      const summary = ok(await get(admin, `/exams/reports/exam?examId=${fx.final.id}`));
      const paper = summary.papers.find((p) => p.subjectName === 'Mathematics');
      expect(paper).toMatchObject({ scored: 2, absent: 1, averagePercent: 57.5, passRate: 50 });
    });

    it('produces report cards, progress and transcripts, and a class sheet in Excel', async () => {
      const id = fx.students[0].id;
      const card = ok(await get(parent, `/exams/reports/student/${id}?termId=${fx.term.id}`));
      expect(card).toMatchObject({ classSize: 3, term: { name: 'Term 1' } });
      expect(card.result).toMatchObject({ average: 78, position: 1 });
      const progress = ok(await get(parent, `/exams/reports/progress/${id}`));
      expect(progress.terms[0]).toMatchObject({ term: 'Term 1', average: 78 });
      const transcript = ok(await get(parent, `/exams/reports/transcript/${id}`));
      expect(transcript.years[0]).toMatchObject({ average: 78, grade: 'B' });
      const file = await get(admin, `/exams/reports/class?classId=${fx.klass.id}&format=xlsx`);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toMatch(/spreadsheetml/);
    });

    it('applies the school’s rounding and subject pass mark', async () => {
      const current = ok(await get(admin, '/exams/grading'));
      ok(
        await put(
          admin,
          '/exams/grading',
          grading({
            version: current.version,
            rounding: 'DOWN',
            decimals: 0,
            subjectRules: [
              {
                subjectId: fx.math.id,
                passMark: 40,
                inAverage: true,
                requiredForPromotion: true,
              },
            ],
          }),
        ),
      );
      const data = ok(await get(admin, `/exams/reports/class?classId=${fx.klass.id}`));
      expect(data.summary).toMatchObject({ average: 47, passed: 2 });
    });
  });

  describe('offline marks entry', () => {
    async function device(session) {
      const deviceId = randomUUID();
      ok(await post(session, '/sync/devices', { deviceId }));
      return { deviceId, headers: { ...session.auth, 'X-Device-Id': deviceId } };
    }
    const download = async (d, entityType) =>
      ok(await w.api().get(`${API}/sync/bootstrap`).query({ entityType }).set(d.headers)).items;
    const push = async (d, ...operations) =>
      ok(
        await w
          .api()
          .post(`${API}/sync/push`)
          .set(d.headers)
          .send({ protocolVersion: 1, operations }),
      ).results;
    const op = (d, i, score, over = {}) => ({
      opId: randomUUID(),
      deviceId: d.deviceId,
      entityType: 'exam.mark',
      entityId: markId(fx.finalArt, enrollmentOf(i)),
      opType: 'CREATE',
      payload: {
        paperId: fx.finalArt,
        enrollmentId: enrollmentOf(i),
        status: 'SCORED',
        score,
        remark: null,
      },
      baseVersion: null,
      createdAtLocal: Date.now(),
      ...over,
    });
    let d;

    beforeAll(async () => {
      d = await device(teacher2);
    });

    it('downloads only what a teacher may mark', async () => {
      expect((await download(d, 'exam.paper')).map((p) => p.id)).toEqual([fx.finalArt]);
      expect(await download(d, 'exam.mark')).toEqual([]);
      expect(await download(d, 'exam')).toHaveLength(2);
      expect(await download(d, 'grading.band')).toHaveLength(5);
    });

    it('accepts draft marks once, and rejects one above the maximum', async () => {
      const first = op(d, 0, 30);
      expect((await push(d, first))[0].status).toBe('APPLIED');
      expect((await push(d, first))[0].status).toBe('DUPLICATE');
      expect((await push(d, op(d, 1, 51)))[0].status).not.toBe('APPLIED');
      expect((await sheet(fx.finalArt, teacher2)).students.filter((s) => s.mark)).toHaveLength(1);
    });

    it('holds a change made against an old version instead of overwriting', async () => {
      const update = (score, baseVersion) =>
        op(d, 0, score, {
          opType: 'UPDATE',
          payload: { status: 'SCORED', score, remark: null },
          baseVersion,
        });
      expect((await push(d, update(32, 1)))[0].status).toBe('APPLIED');
      expect((await push(d, update(20, 1)))[0].status).toBe('CONFLICT');
      const row = (await sheet(fx.finalArt, teacher2)).students.find((s) => s.mark);
      expect(row.mark.score).toBe(32);
    });

    it('cannot submit, approve or publish from the offline queue, nor change submitted marks', async () => {
      const results = await push(
        d,
        op(d, 1, 10, { entityType: 'exam.paper', entityId: fx.finalArt, opType: 'UPDATE' }),
      );
      expect(results[0].status).not.toBe('APPLIED');
      ok(await enter(fx.finalArt, [entry(1, 25), entry(2, 25)], teacher2));
      ok(await move(teacher2, fx.finalArt, 'submit'));
      const late = op(d, 0, 1, {
        opType: 'UPDATE',
        payload: { status: 'SCORED', score: 1, remark: null },
        baseVersion: 2,
      });
      expect((await push(d, late))[0].status).not.toBe('APPLIED');
    });
  });

  describe('protections', () => {
    it('keeps papers with marks, and examinations with papers', async () => {
      expect((await del(admin, `/exams/papers/${fx.finalArt}`)).status).toBe(422);
      expect((await del(admin, `/exams/${fx.final.id}`)).status).toBe(422);
      const edit = await patch(admin, `/exams/${fx.quiz.id}`, {
        version: fx.quiz.version,
        name: 'Quiz',
        type: 'QUIZ',
        weight: 30,
      });
      expect(edit.status).toBe(422);
    });
  });
});
