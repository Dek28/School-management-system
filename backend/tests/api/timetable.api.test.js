import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/database/tenant.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const iso = (d) => d.toISOString().slice(0, 10);
const dayOffset = (n) => iso(new Date(Date.now() + n * 86_400_000));
/** The next date (from tomorrow) that falls on the weekday, 0 = Sunday. */
const next = (weekday) => {
  for (let i = 1; i <= 7; i += 1) {
    const d = dayOffset(i);
    if (new Date(`${d}T00:00:00Z`).getUTCDay() === weekday) return d;
  }
  throw new Error('unreachable');
};
const SAT = 6;
const SUN = 0;
const FRI = 5;

describe('timetable and calendar', () => {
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

  const lesson = (over = {}) => ({
    classId: fx.a.id,
    day: SAT,
    periodId: fx.p1.id,
    classSubjectId: fx.aMath,
    teacherId: w.teacherA.id,
    classroomId: fx.room1.id,
    ...over,
  });
  const addLesson = (over, s = admin) => post(s, '/timetable/lessons', lesson(over));
  const event = (over = {}) => ({
    type: 'SPECIAL',
    title: 'Sports day',
    startDate: dayOffset(10),
    endDate: dayOffset(10),
    audience: 'EVERYONE',
    ...over,
  });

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
    const level = await mk('/education-levels', { name: 'Primary', sequence: 1 });
    const grade = await mk('/grade-levels', {
      educationLevelId: level.id,
      code: 'G5',
      name: 'Grade 5',
      sequence: 5,
    });
    fx.math = await mk('/subjects', { code: 'math', name: 'Mathematics' });
    fx.art = await mk('/subjects', { code: 'art', name: 'Art' });
    fx.room1 = await mk('/classrooms', { code: 'r1', name: 'Room 1', capacity: 40 });
    fx.room2 = await mk('/classrooms', { code: 'r2', name: 'Room 2', capacity: 40 });

    const klass = async (name) => {
      const c = await mk('/classes', {
        academicYearId: fx.year.id,
        gradeLevelId: grade.id,
        name,
      });
      const rows = ok(
        await put(admin, `/academics/classes/${c.id}/subjects`, {
          subjects: [
            { subjectId: fx.math.id, isCompulsory: true },
            { subjectId: fx.art.id, isCompulsory: true },
          ],
        }),
      );
      const list = Array.isArray(rows)
        ? rows
        : ok(await get(admin, `/academics/classes/${c.id}/subjects`));
      return {
        c,
        math: list.find((r) => r.subjectId === fx.math.id).id,
        art: list.find((r) => r.subjectId === fx.art.id).id,
      };
    };
    const a = await klass('A');
    const b = await klass('B');
    Object.assign(fx, { a: a.c, aMath: a.math, aArt: a.art, b: b.c, bMath: b.math });
    const assign = async (classSubjectId, membershipIds) =>
      ok(
        await put(admin, `/academics/class-subjects/${classSubjectId}/teachers`, { membershipIds }),
      );
    await assign(fx.aMath, [w.teacherA.id]);
    await assign(fx.bMath, [w.teacherA.id, fx.teacher2.id]);
    await assign(fx.aArt, [fx.teacher2.id]);

    const student = async (n, classId) => {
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
          classId,
          date: dayOffset(-100),
        }),
        201,
      );
      return s;
    };
    fx.child = await student(1, fx.a.id);
    fx.stranger = await student(2, fx.b.id);
    const guardian = ok(await post(admin, '/guardians', { fullName: 'Pat Parent' }), 201);
    ok(
      await post(admin, `/guardians/${guardian.id}/account`, {
        mode: 'link',
        membershipId: parentMember.id,
      }),
    );
    ok(
      await post(admin, `/guardians/${guardian.id}/children`, {
        studentId: fx.child.id,
        relationship: 'Mother',
      }),
      201,
    );
    ok(await post(admin, `/guardians/${guardian.id}/children/${fx.child.id}/verify`));
  });

  afterAll(() => w?.close());

  describe('working days and periods', () => {
    it('starts with a Saturday to Thursday week', async () => {
      const s = ok(await get(teacher, '/timetable/settings'));
      expect(s).toEqual({ workingDays: [6, 0, 1, 2, 3, 4], version: 0 });
    });

    it('creates lesson and break periods that may not overlap', async () => {
      const mk = (name, kind, startTime, endTime) =>
        post(admin, '/timetable/periods', { name, kind, startTime, endTime });
      fx.p1 = ok(await mk('Period 1', 'LESSON', '08:00', '08:45'), 201);
      fx.p2 = ok(await mk('Period 2', 'LESSON', '08:45', '09:30'), 201);
      fx.break = ok(await mk('Break', 'BREAK', '09:30', '10:00'), 201);
      const overlap = await mk('Clash', 'LESSON', '09:00', '09:45');
      expect(overlap.status).toBe(409);
      expect(overlap.body.error.message).toMatch(/Overlaps/);
      expect((await mk('Backwards', 'LESSON', '11:00', '10:00')).status).toBe(422);
    });

    it('lets only timetable managers change them', async () => {
      const body = { name: 'X', kind: 'LESSON', startTime: '13:00', endTime: '14:00' };
      expect((await post(teacher, '/timetable/periods', body)).status).toBe(403);
      expect((await put(parent, '/timetable/settings', {})).status).toBe(403);
      expect(ok(await get(adminB, '/timetable/periods'))).toEqual([]);
    });
  });

  describe('scheduling', () => {
    it('schedules a lesson', async () => {
      fx.l1 = ok(await addLesson(), 201);
      expect(fx.l1).toMatchObject({
        className: 'Grade 5 – A',
        subjectName: 'Mathematics',
        teacherName: 'Teacher A',
        classroomName: 'Room 1',
      });
    });

    it.each([
      [
        'teacher',
        () => ({ classId: fx.b.id, classSubjectId: fx.bMath, classroomId: null }),
        'teacherId',
      ],
      [
        'classroom',
        () => ({ classId: fx.b.id, classSubjectId: fx.bMath, teacherId: fx.teacher2.id }),
        'classroomId',
      ],
      [
        'class',
        () => ({ classSubjectId: fx.aArt, teacherId: fx.teacher2.id, classroomId: null }),
        'periodId',
      ],
    ])('detects a %s conflict', async (_n, over, field) => {
      const res = await addLesson(over());
      expect(res.status).toBe(409);
      expect(res.body.error.details.map((d) => d.path)).toEqual([field]);
    });

    it('rejects invalid assignments', async () => {
      const cases = [
        [{ periodId: fx.break.id }, /break/i],
        [{ day: FRI }, /Friday is not a working day/],
        [{ day: SUN, classSubjectId: fx.bMath }, /not taught in this class/],
        [{ day: SUN, teacherId: fx.teacher2.id }, /not assigned to this subject/],
      ];
      for (const [over, message] of cases) {
        const res = await addLesson(over);
        expect(res.status).toBe(422);
        expect(res.body.error.message).toMatch(message);
      }
    });

    it('is also protected by the database', async () => {
      const insert = withTenant(w.prisma, w.schoolA, (tx) =>
        tx.timetableEntry.create({
          data: {
            schoolId: w.schoolA,
            academicYearId: fx.year.id,
            classId: fx.b.id,
            day: SAT,
            periodId: fx.p1.id,
            classSubjectId: fx.bMath,
            teacherId: w.teacherA.id,
          },
        }),
      );
      await expect(insert).rejects.toThrow(/Unique constraint/);
    });

    it('moves and removes a lesson, checking again', async () => {
      const second = ok(await addLesson({ day: SUN, periodId: fx.p2.id }), 201);
      const body = { ...lesson({ day: SAT, periodId: fx.p1.id }), version: second.version };
      expect((await patch(admin, `/timetable/lessons/${second.id}`, body)).status).toBe(409);
      const moved = ok(
        await patch(admin, `/timetable/lessons/${second.id}`, {
          ...lesson({ day: SUN, periodId: fx.p1.id }),
          version: second.version,
        }),
      );
      expect(moved.periodId).toBe(fx.p1.id);
      ok(await del(admin, `/timetable/lessons/${second.id}`));
      expect((await del(adminB, `/timetable/lessons/${fx.l1.id}`)).status).toBe(404);
    });

    it('protects days, periods and subjects that have lessons', async () => {
      const days = await put(admin, '/timetable/settings', { version: 0, workingDays: [0, 1] });
      expect(days.status).toBe(422);
      expect(days.body.error.message).toMatch(/Saturday/);
      expect((await del(admin, `/timetable/periods/${fx.p1.id}`)).status).toBe(422);
      const subjects = await put(admin, `/academics/classes/${fx.a.id}/subjects`, {
        subjects: [{ subjectId: fx.art.id, isCompulsory: true }],
      });
      expect(subjects.status).toBe(422);
      expect(subjects.body.error.message).toMatch(/timetable lessons/);
    });
  });

  describe('views and permissions', () => {
    beforeAll(async () => {
      fx.lb = ok(
        await addLesson({
          classId: fx.b.id,
          classSubjectId: fx.bMath,
          teacherId: fx.teacher2.id,
          classroomId: fx.room2.id,
        }),
        201,
      );
    });

    it('gives class, teacher, room and student views', async () => {
      const ids = async (q) => ok(await get(admin, `/timetable?${q}`)).entries.map((e) => e.id);
      expect(await ids(`classId=${fx.a.id}`)).toEqual([fx.l1.id]);
      expect(await ids(`teacherId=${fx.teacher2.id}`)).toEqual([fx.lb.id]);
      expect(await ids(`classroomId=${fx.room1.id}`)).toEqual([fx.l1.id]);
      expect(await ids(`studentId=${fx.stranger.id}`)).toEqual([fx.lb.id]);
    });

    it('shows a parent only their child’s class', async () => {
      expect(ok(await get(parent, '/timetable')).entries.map((e) => e.id)).toEqual([fx.l1.id]);
      expect(ok(await get(parent, `/timetable?classId=${fx.b.id}`)).entries).toEqual([]);
      expect((await get(parent, `/timetable?studentId=${fx.stranger.id}`)).status).toBe(404);
      expect((await get(parent, '/timetable/options')).status).toBe(403);
    });

    it('exports a PDF, only of what the caller may see', async () => {
      const pdf = await get(parent, `/timetable/export.pdf?view=student&id=${fx.child.id}`)
        .buffer(true)
        .parse((res, done) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
      expect((await get(parent, `/timetable/export.pdf?view=class&id=${fx.b.id}`)).status).toBe(
        404,
      );
      expect(
        (await get(adminB, `/timetable/export.pdf?view=class&id=${fx.a.id}`)).status,
      ).toBeGreaterThanOrEqual(404);
    });
  });

  describe('substitutions', () => {
    const sub = (over = {}) => ({
      entryId: fx.l1.id,
      date: next(SAT),
      substituteId: fx.teacher2.id,
      ...over,
    });

    it('refuses a busy substitute, the usual teacher and the wrong day', async () => {
      const busy = await post(admin, '/timetable/substitutions', sub());
      expect(busy.status).toBe(409);
      expect(busy.body.error.message).toMatch(/already teaching/);
      const same = await post(
        admin,
        '/timetable/substitutions',
        sub({ substituteId: w.teacherA.id }),
      );
      expect(same.status).toBe(422);
      const wrong = await post(admin, '/timetable/substitutions', sub({ date: next(SUN) }));
      expect(wrong.status).toBe(422);
    });

    it('arranges one when the substitute is free', async () => {
      ok(await del(admin, `/timetable/lessons/${fx.lb.id}`));
      const made = ok(await post(admin, '/timetable/substitutions', sub()), 201);
      expect(made).toMatchObject({ substituteName: 'Second Teacher', teacherName: 'Teacher A' });
      expect((await post(admin, '/timetable/substitutions', sub())).status).toBe(409);
      const range = `from=${dayOffset(0)}&to=${dayOffset(14)}`;
      expect(ok(await get(parent, `/timetable/substitutions?${range}`))).toHaveLength(1);
      expect((await post(teacher, '/timetable/substitutions', sub())).status).toBe(403);
    });

    it('refuses a holiday', async () => {
      const saturday = (() => {
        const d = new Date(`${next(SAT)}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 7);
        return iso(d);
      })();
      ok(
        await post(
          admin,
          '/calendar/events',
          event({ type: 'HOLIDAY', title: 'Eid', startDate: saturday, endDate: saturday }),
        ),
        201,
      );
      const res = await post(admin, '/timetable/substitutions', sub({ date: saturday }));
      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/holiday \(Eid\)/);
    });
  });

  describe('school calendar', () => {
    const range = `from=${dayOffset(0)}&to=${dayOffset(60)}`;

    it('records every kind of event and hides staff-only ones from parents', async () => {
      for (const type of ['ACADEMIC', 'EXAM', 'PARENT_MEETING', 'SPECIAL']) {
        ok(await post(admin, '/calendar/events', event({ type, title: type })), 201);
      }
      fx.staffOnly = ok(
        await post(
          admin,
          '/calendar/events',
          event({
            type: 'SCHOOL_MEETING',
            title: 'Staff meeting',
            audience: 'STAFF',
            startTime: '14:00',
            endTime: '15:00',
          }),
        ),
        201,
      );
      const staff = ok(await get(teacher, `/calendar/events?${range}`)).map((e) => e.title);
      const family = ok(await get(parent, `/calendar/events?${range}`)).map((e) => e.title);
      expect(staff).toContain('Staff meeting');
      expect(family).not.toContain('Staff meeting');
      expect(family).toContain('PARENT_MEETING');
      expect(ok(await get(adminB, `/calendar/events?${range}`))).toEqual([]);
    });

    it('validates dates, permission and versions', async () => {
      expect((await post(admin, '/calendar/events', event({ endDate: dayOffset(1) }))).status).toBe(
        422,
      );
      expect((await post(teacher, '/calendar/events', event())).status).toBe(403);
      const made = ok(await post(admin, '/calendar/events', event()), 201);
      const body = { ...event({ title: 'Renamed' }), version: made.version };
      ok(await patch(admin, `/calendar/events/${made.id}`, body));
      expect((await patch(admin, `/calendar/events/${made.id}`, body)).status).toBe(409);
      const hide = await patch(admin, `/calendar/events/${made.id}`, {
        ...event({ audience: 'STAFF' }),
        version: made.version + 1,
      });
      expect(hide.status).toBe(422);
      ok(await del(admin, `/calendar/events/${made.id}`));
    });
  });

  describe('offline download', () => {
    async function download(session, entityType, device) {
      return ok(
        await w.api().get(`${API}/sync/bootstrap`).query({ entityType }).set(device.headers),
      ).items;
    }
    async function register(session) {
      const deviceId = randomUUID();
      ok(await post(session, '/sync/devices', { deviceId }));
      return { headers: { ...session.auth, 'X-Device-Id': deviceId } };
    }

    it('downloads timetable and calendar, limited to what each person may see', async () => {
      const mine = await register(teacher2);
      const theirs = await register(parent);
      expect((await download(teacher2, 'timetable.period', mine)).length).toBe(3);
      expect((await download(teacher2, 'timetable.lesson', mine)).length).toBe(1);
      const lessons = await download(parent, 'timetable.lesson', theirs);
      expect(lessons.map((l) => l.classId)).toEqual([fx.a.id]);
      expect(lessons[0]).toMatchObject({ subjectName: 'Mathematics', teacherName: 'Teacher A' });
      expect(await download(parent, 'timetable.substitution', theirs)).toHaveLength(1);
      const events = await download(parent, 'calendar.event', theirs);
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.audience === 'EVERYONE')).toBe(true);
    });

    it('sends later changes and removals', async () => {
      const d = await register(teacher);
      const start = ok(await w.api().get(`${API}/sync/bootstrap`).set(d.headers)).cursor;
      ok(await del(admin, `/timetable/lessons/${fx.l1.id}`));
      const pulled = ok(
        await w.api().get(`${API}/sync/pull`).query({ cursor: start }).set(d.headers),
      );
      const changes = pulled.changes ?? pulled.items;
      expect(changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ entityType: 'timetable.lesson', op: 'DELETE' }),
        ]),
      );
    });
  });
});
