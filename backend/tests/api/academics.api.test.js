import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { hasTestDb } from '../db/helpers.js';
import { withTenant } from '../../src/database/tenant.js';
import { buildWorld } from './world.js';

const BASE = '/api/v1/academics';

describe.skipIf(!hasTestDb)('academic structure', () => {
  let w;
  let admin;
  let teacher;
  let adminB;
  let teacherMember; // School A teacher membership id
  let bTeacherMember; // School B teacher membership id

  const get = (s, path) => w.api().get(`${BASE}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${BASE}${path}`).set(s.auth).send(body);
  const patch = (s, path, body) => w.api().patch(`${BASE}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${BASE}${path}`).set(s.auth).send(body);
  const ok = (res, status = 200) => {
    if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.data;
  };

  // Shared fixtures built once: year 2026/27 (active) with periods, grades, subjects, a class.
  const fx = {};

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    adminB = w.adminB;
    teacher = await w.login('teacher@a.example.test');
    teacherMember = w.teacherA.id;
    bTeacherMember = w.teacherB.id;

    fx.year = ok(
      await post(admin, '/years', {
        name: '2026/27',
        startDate: '2026-09-01',
        endDate: '2027-06-30',
      }),
      201,
    );
    ok(await post(admin, `/years/${fx.year.id}/activate`, { version: fx.year.version }));
    fx.level = ok(await post(admin, '/education-levels', { name: 'Primary', sequence: 1 }), 201);
    fx.grade = ok(
      await post(admin, '/grade-levels', {
        educationLevelId: fx.level.id,
        code: 'g5',
        name: 'Grade 5',
        sequence: 5,
      }),
      201,
    );
    fx.math = ok(await post(admin, '/subjects', { code: 'math', name: 'Mathematics' }), 201);
    fx.art = ok(await post(admin, '/subjects', { code: 'art', name: 'Art' }), 201);
    fx.room = ok(
      await post(admin, '/classrooms', { code: 'r1', name: 'Room 1', capacity: 40 }),
      201,
    );
  });
  afterAll(() => w?.close());

  describe('access', () => {
    it('needs authentication and the right permission', async () => {
      expect((await w.api().get(`${BASE}/years`)).status).toBe(401);
      // A teacher may read the structure but not change it.
      ok(await get(teacher, '/years'));
      expect((await post(teacher, '/subjects', { code: 'x', name: 'X' })).status).toBe(403);
      expect(
        (
          await post(teacher, '/years', {
            name: 'Y',
            startDate: '2030-01-01',
            endDate: '2030-12-31',
          })
        ).status,
      ).toBe(403);
      // A role without the read permission cannot even see it.
      const parent = await w.invite(admin, 'parent@a.example.test', [w.rolesA.PARENT.id], 'Parent');
      expect(parent.id).toBeTruthy();
      const p = await w.login('parent@a.example.test');
      expect((await get(p, '/years')).status).toBe(403);
    });

    it('lists only the caller’s school', async () => {
      const a = ok(await get(admin, '/years'));
      const b = ok(await get(adminB, '/years'));
      expect(a.map((y) => y.name)).toContain('2026/27');
      expect(b).toEqual([]);
      // A school that has not set anything up yet gets an empty structure, not an error.
      const empty = ok(await get(adminB, '/structure'));
      expect(empty).toMatchObject({
        academicYearId: null,
        years: [],
        terms: [],
        classes: [],
        gradeLevels: [],
      });
      // School B cannot read or change A's records by id.
      expect((await get(adminB, `/years/${fx.year.id}`)).status).toBe(404);
      expect((await get(adminB, `/subjects/${fx.math.id}`)).status).toBe(404);
      expect(
        (await patch(adminB, `/subjects/${fx.math.id}`, { version: 1, name: 'Hacked' })).status,
      ).toBe(404);
    });
  });

  describe('academic years', () => {
    it('validates dates and refuses duplicates', async () => {
      const bad = await post(admin, '/years', {
        name: 'Bad',
        startDate: '2027-01-02',
        endDate: '2027-01-01',
      });
      expect(bad.status).toBe(422);
      const fake = await post(admin, '/years', {
        name: 'Bad',
        startDate: '2027-02-31',
        endDate: '2027-12-31',
      });
      expect(fake.status).toBe(422);
      const dup = await post(admin, '/years', {
        name: '2026/27',
        startDate: '2040-09-01',
        endDate: '2041-06-30',
      });
      expect(dup.status).toBe(409);
    });

    it('refuses overlapping years of one school, but not of another school', async () => {
      const overlap = await post(admin, '/years', {
        name: 'Overlap',
        startDate: '2027-06-01',
        endDate: '2027-12-31',
      });
      expect(overlap.status).toBe(422);
      expect(overlap.body.error.code).toBe('RULE_VIOLATION');
      expect(overlap.body.error.message).toMatch(/overlap/i);
      ok(
        await post(adminB, '/years', {
          name: '2026/27',
          startDate: '2026-09-01',
          endDate: '2027-06-30',
        }),
        201,
      );
    });

    it('has one active year; activation order and closing are enforced', async () => {
      const next = ok(
        await post(admin, '/years', {
          name: '2027/28',
          startDate: '2027-09-01',
          endDate: '2028-06-30',
        }),
        201,
      );
      expect(next.status).toBe('PLANNED');
      const early = await post(admin, `/years/${next.id}/activate`, { version: next.version });
      expect(early.status).toBe(409);
      expect(early.body.error.message).toMatch(/Close the active academic year/);
      // A planned year cannot be closed.
      const closePlanned = await post(admin, `/years/${next.id}/close`, { version: next.version });
      expect(closePlanned.status).toBe(409);
      expect(closePlanned.body.error.code).toBe('INVALID_STATE_TRANSITION');
      // Stale versions are refused.
      expect((await patch(admin, `/years/${next.id}`, { version: 99, name: 'x' })).status).toBe(
        409,
      );
      ok(
        await patch(admin, `/years/${next.id}`, { version: next.version, name: '2027/28 (draft)' }),
      );
    });

    it('serves the calendar in date order', async () => {
      const y = fx.year.id;
      ok(
        await post(admin, '/terms', {
          academicYearId: y,
          name: 'Term 2',
          kind: 'TERM',
          startDate: '2027-01-10',
          endDate: '2027-03-31',
          sequence: 2,
        }),
        201,
      );
      ok(
        await post(admin, '/terms', {
          academicYearId: y,
          name: 'Term 1',
          kind: 'TERM',
          startDate: '2026-09-01',
          endDate: '2026-12-20',
          sequence: 1,
        }),
        201,
      );
      ok(
        await post(admin, '/terms', {
          academicYearId: y,
          name: 'Winter break',
          kind: 'HOLIDAY',
          startDate: '2026-12-21',
          endDate: '2027-01-09',
        }),
        201,
      );
      const cal = ok(await get(teacher, `/years/${y}/calendar`));
      expect(cal.periods.map((p) => p.name)).toEqual(['Term 1', 'Winter break', 'Term 2']);
    });
  });

  describe('terms and periods', () => {
    it('keeps periods inside the year and terms apart; exam periods may overlap terms', async () => {
      const y = fx.year.id;
      const outside = await post(admin, '/terms', {
        academicYearId: y,
        name: 'Late',
        kind: 'TERM',
        startDate: '2027-06-01',
        endDate: '2027-07-15',
      });
      expect(outside.status).toBe(422);
      expect(outside.body.error.message).toMatch(/inside its academic year/);
      const clash = await post(admin, '/terms', {
        academicYearId: y,
        name: 'Term X',
        kind: 'TERM',
        startDate: '2026-12-01',
        endDate: '2027-01-15',
      });
      expect(clash.status).toBe(422);
      expect(clash.body.error.message).toMatch(/cannot overlap/);
      ok(
        await post(admin, '/terms', {
          academicYearId: y,
          name: 'Mid-term exams',
          kind: 'EXAM_PERIOD',
          startDate: '2026-11-02',
          endDate: '2026-11-13',
        }),
        201,
      );
      const dup = await post(admin, '/terms', {
        academicYearId: y,
        name: 'TERM 1',
        kind: 'TERM',
        startDate: '2027-04-10',
        endDate: '2027-06-20',
      });
      expect(dup.status).toBe(409);
    });

    it('refuses year dates that would leave a period outside', async () => {
      const res = await patch(admin, `/years/${fx.year.id}`, {
        version: ok(await get(admin, `/years/${fx.year.id}`)).version,
        endDate: '2027-02-01',
      });
      expect(res.status).toBe(422);
    });
  });

  describe('grade levels, classes and sections', () => {
    it('keeps codes unique per school regardless of case and orders grades', async () => {
      const dup = await post(admin, '/grade-levels', {
        educationLevelId: fx.level.id,
        code: 'G5',
        name: 'Another',
        sequence: 6,
      });
      expect(dup.status).toBe(409);
      const sec = ok(
        await post(admin, '/education-levels', { name: 'Secondary', sequence: 2 }),
        201,
      );
      ok(
        await post(admin, '/grade-levels', {
          educationLevelId: sec.id,
          code: 'f1',
          name: 'Form 1',
          sequence: 9,
        }),
        201,
      );
      ok(
        await post(admin, '/grade-levels', {
          educationLevelId: fx.level.id,
          code: 'g1',
          name: 'Grade 1',
          sequence: 1,
        }),
        201,
      );
      const list = ok(await get(admin, '/grade-levels'));
      expect(list.map((g) => g.code)).toEqual(['G1', 'G5', 'F1']);
      // An education level with grade levels cannot be archived.
      const arch = await post(admin, `/education-levels/${sec.id}/archive`, {
        version: sec.version,
      });
      expect(arch.status).toBe(409);
    });

    it('creates classes and sections with unique identifiers and fitting capacities', async () => {
      fx.cls = ok(
        await post(admin, '/classes', {
          academicYearId: fx.year.id,
          gradeLevelId: fx.grade.id,
          name: 'A',
          capacity: 35,
          classroomId: fx.room.id,
          classTeacherId: teacherMember,
        }),
        201,
      );
      expect(fx.cls.classTeacherId).toBe(teacherMember);
      const dup = await post(admin, '/classes', {
        academicYearId: fx.year.id,
        gradeLevelId: fx.grade.id,
        name: 'a',
      });
      expect(dup.status).toBe(409);
      // Class larger than its room.
      const big = await post(admin, '/classes', {
        academicYearId: fx.year.id,
        gradeLevelId: fx.grade.id,
        name: 'Big',
        capacity: 41,
        classroomId: fx.room.id,
      });
      expect(big.status).toBe(422);
      expect(big.body.error.message).toMatch(/exceeds the classroom capacity/);
      fx.sectionA = ok(
        await post(admin, '/sections', { classId: fx.cls.id, name: 'Blue', capacity: 30 }),
        201,
      );
      const tooMany = await post(admin, '/sections', {
        classId: fx.cls.id,
        name: 'Red',
        capacity: 36,
      });
      expect(tooMany.status).toBe(422);
      expect((await post(admin, '/sections', { classId: fx.cls.id, name: 'BLUE' })).status).toBe(
        409,
      );
      // A room cannot shrink below a class placed in it.
      const shrink = await patch(admin, `/classrooms/${fx.room.id}`, {
        version: fx.room.version,
        capacity: 20,
      });
      expect(shrink.status).toBe(422);
    });

    it('refuses links to another school’s records', async () => {
      const bYear = ok(await get(adminB, '/years'))[0];
      const bLevel = ok(
        await post(adminB, '/education-levels', { name: 'Primary', sequence: 1 }),
        201,
      );
      const bGrade = ok(
        await post(adminB, '/grade-levels', {
          educationLevelId: bLevel.id,
          code: 'g5',
          name: 'Grade 5',
          sequence: 5,
        }),
        201,
      );
      const bRoom = ok(
        await post(adminB, '/classrooms', { code: 'r1', name: 'Room', capacity: 30 }),
        201,
      );
      fx.b = { year: bYear, grade: bGrade };
      // Foreign year, grade level, classroom and teacher are all "not found" for School A.
      expect(
        (
          await post(admin, '/classes', {
            academicYearId: bYear.id,
            gradeLevelId: fx.grade.id,
            name: 'Z',
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await post(admin, '/classes', {
            academicYearId: fx.year.id,
            gradeLevelId: bGrade.id,
            name: 'Z',
          })
        ).status,
      ).toBe(422);
      expect(
        (
          await post(admin, '/classes', {
            academicYearId: fx.year.id,
            gradeLevelId: fx.grade.id,
            name: 'Z',
            classroomId: bRoom.id,
          })
        ).status,
      ).toBe(422);
      const foreignTeacher = await post(admin, '/classes', {
        academicYearId: fx.year.id,
        gradeLevelId: fx.grade.id,
        name: 'Z',
        classTeacherId: bTeacherMember,
      });
      expect(foreignTeacher.status).toBe(422);
      expect(foreignTeacher.body.error.message).toMatch(/not an active member/);
      // The database refuses the same links even when the service is bypassed.
      await expect(
        withTenant(w.prisma, w.schoolA, (tx) =>
          tx.schoolClass.create({
            data: {
              schoolId: w.schoolA,
              academicYearId: fx.year.id,
              gradeLevelId: bGrade.id,
              name: 'Sneaky',
            },
          }),
        ),
      ).rejects.toThrow();
    });
  });

  describe('subjects, curriculum and teachers', () => {
    it('keeps subject codes unique and builds the curriculum', async () => {
      expect((await post(admin, '/subjects', { code: 'MATH', name: 'Maths again' })).status).toBe(
        409,
      );
      const rows = ok(
        await put(admin, `/grade-levels/${fx.grade.id}/subjects`, {
          subjects: [
            { subjectId: fx.math.id, isCompulsory: true },
            { subjectId: fx.art.id, isCompulsory: false },
          ],
        }),
      );
      expect(rows).toHaveLength(2);
      expect(
        (
          await put(admin, `/grade-levels/${fx.grade.id}/subjects`, {
            subjects: [{ subjectId: fx.math.id }, { subjectId: fx.math.id }],
          })
        ).status,
      ).toBe(422);
      expect(
        (
          await put(admin, `/grade-levels/${fx.grade.id}/subjects`, {
            subjects: [{ subjectId: randomUUID() }],
          })
        ).status,
      ).toBe(422);
      // A subject in a curriculum cannot be archived.
      expect(
        (await post(admin, `/subjects/${fx.art.id}/archive`, { version: fx.art.version })).status,
      ).toBe(409);
    });

    it('applies the curriculum to a class, assigns teachers and cleans up on removal', async () => {
      const applied = ok(await post(admin, `/classes/${fx.cls.id}/apply-curriculum`));
      expect(applied.added).toBe(2);
      expect(ok(await post(admin, `/classes/${fx.cls.id}/apply-curriculum`)).added).toBe(0);
      const list = ok(await get(admin, `/classes/${fx.cls.id}/subjects`));
      const mathRow = list.find((r) => r.subjectId === fx.math.id);
      expect(list.find((r) => r.subjectId === fx.art.id).isCompulsory).toBe(false);

      const t = ok(
        await put(admin, `/class-subjects/${mathRow.id}/teachers`, {
          membershipIds: [teacherMember],
        }),
      );
      expect(t).toHaveLength(1);
      expect(
        (
          await put(admin, `/class-subjects/${mathRow.id}/teachers`, {
            membershipIds: [bTeacherMember],
          })
        ).status,
      ).toBe(422);
      expect(
        (
          await put(admin, `/class-subjects/${mathRow.id}/teachers`, {
            membershipIds: [teacherMember, teacherMember],
          })
        ).status,
      ).toBe(422);
      // Removing the subject from the class removes its teachers with it.
      ok(
        await put(admin, `/classes/${fx.cls.id}/subjects`, {
          subjects: [{ subjectId: fx.art.id, isCompulsory: false }],
        }),
      );
      expect(await w.owner.teacherAssignment.count({ where: { schoolId: w.schoolA } })).toBe(0);
      // Put it back for later tests.
      ok(
        await put(admin, `/classes/${fx.cls.id}/subjects`, {
          subjects: [{ subjectId: fx.math.id }, { subjectId: fx.art.id, isCompulsory: false }],
        }),
      );
      const again = ok(await get(admin, `/classes/${fx.cls.id}/subjects`)).find(
        (r) => r.subjectId === fx.math.id,
      );
      ok(
        await put(admin, `/class-subjects/${again.id}/teachers`, {
          membershipIds: [teacherMember],
        }),
      );
    });

    it('only lets people allowed to manage change assignments', async () => {
      const row = ok(await get(teacher, `/classes/${fx.cls.id}/subjects`))[0];
      expect(
        (await put(teacher, `/class-subjects/${row.id}/teachers`, { membershipIds: [] })).status,
      ).toBe(403);
      expect((await post(teacher, `/classes/${fx.cls.id}/apply-curriculum`)).status).toBe(403);
    });
  });

  describe('overview', () => {
    it('returns everything for the selected year; member names only for managers', async () => {
      const s = ok(await get(admin, '/structure'));
      expect(s.academicYearId).toBe(fx.year.id);
      expect(s.classes.map((c) => c.name)).toEqual(['A']);
      expect(s.sections).toHaveLength(1);
      expect(s.classSubjects).toHaveLength(2);
      expect(s.teacherAssignments).toHaveLength(1);
      expect(s.terms.length).toBeGreaterThanOrEqual(3);
      expect(s.members.map((m) => m.id)).toContain(teacherMember);
      expect(ok(await get(teacher, '/structure')).members.map((m) => m.id)).toContain(
        teacherMember,
      );
      expect((await get(admin, `/structure?academicYearId=${randomUUID()}`)).status).toBe(404);
    });
  });

  describe('rollover', () => {
    it('creates the next year with periods, classes, sections, subjects and teachers', async () => {
      const next = '2027/28 rolled';
      const res = ok(
        await post(admin, `/years/${fx.year.id}/rollover`, {
          name: next,
          startDate: '2028-07-01',
          endDate: '2029-04-30',
          copyTerms: false,
          copyClasses: true,
        }),
        201,
      );
      expect(res.year.status).toBe('PLANNED');
      expect(res.copied).toMatchObject({
        classes: 1,
        sections: 1,
        subjects: 2,
        teachers: 1,
        periods: 0,
      });
      const s = ok(await get(admin, `/structure?academicYearId=${res.year.id}`));
      expect(s.classes.map((c) => c.name)).toEqual(['A']);
      expect(s.classes[0].classTeacherId).toBe(teacherMember);
      expect(s.teacherAssignments).toHaveLength(1);
      // The source year is untouched.
      const src = ok(await get(admin, `/structure?academicYearId=${fx.year.id}`));
      expect(src.classes).toHaveLength(1);
      expect(src.classes[0].id).toBe(fx.cls.id);
      fx.rolled = res.year;
    });

    it('moves the periods with the new start date or refuses if they do not fit', async () => {
      const res = await post(admin, `/years/${fx.year.id}/rollover`, {
        name: 'Too short',
        startDate: '2029-05-01',
        endDate: '2029-06-01',
        copyTerms: true,
        copyClasses: false,
      });
      expect(res.status).toBe(422);
      // Nothing was left behind by the failed attempt.
      expect(ok(await get(admin, '/years')).some((y) => y.name === 'Too short')).toBe(false);
      const good = ok(
        await post(admin, `/years/${fx.year.id}/rollover`, {
          name: '2029/30',
          startDate: '2029-07-01',
          endDate: '2030-06-30',
          copyTerms: true,
          copyClasses: false,
        }),
        201,
      );
      expect(good.copied.periods).toBe(4);
      const cal = ok(await get(admin, `/years/${good.year.id}/calendar`));
      expect(cal.periods[0]).toMatchObject({ name: 'Term 1', startDate: '2029-07-01' });
      expect(
        (
          await post(admin, `/years/${fx.year.id}/rollover`, {
            name: '2029/30',
            startDate: '2032-09-01',
            endDate: '2033-06-30',
          })
        ).status,
      ).toBe(409);
    });
  });

  describe('closed years and history', () => {
    it('freezes a closed year while the history stays readable', async () => {
      const cur = ok(await get(admin, `/years/${fx.year.id}`));
      const closed = ok(await post(admin, `/years/${fx.year.id}/close`, { version: cur.version }));
      expect(closed.status).toBe('CLOSED');
      expect(closed.closedAt).toBeTruthy();

      const frozen = async (res) => {
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('ACADEMIC_YEAR_CLOSED');
      };
      await frozen(
        await patch(admin, `/years/${fx.year.id}`, { version: closed.version, name: 'Renamed' }),
      );
      await frozen(
        await post(admin, '/classes', {
          academicYearId: fx.year.id,
          gradeLevelId: fx.grade.id,
          name: 'New',
        }),
      );
      await frozen(
        await patch(admin, `/classes/${fx.cls.id}`, { version: fx.cls.version, name: 'Renamed' }),
      );
      await frozen(await post(admin, `/classes/${fx.cls.id}/archive`, { version: fx.cls.version }));
      await frozen(await post(admin, '/sections', { classId: fx.cls.id, name: 'Green' }));
      await frozen(
        await post(admin, '/terms', {
          academicYearId: fx.year.id,
          name: 'Extra',
          kind: 'HOLIDAY',
          startDate: '2027-05-01',
          endDate: '2027-05-03',
        }),
      );
      await frozen(await put(admin, `/classes/${fx.cls.id}/subjects`, { subjects: [] }));
      const cs = ok(await get(admin, `/classes/${fx.cls.id}/subjects`))[0];
      await frozen(await put(admin, `/class-subjects/${cs.id}/teachers`, { membershipIds: [] }));
      expect(
        (await post(admin, `/years/${fx.year.id}/activate`, { version: closed.version })).status,
      ).toBe(409);

      // The history is intact and readable, even for a teacher.
      const s = ok(await get(teacher, `/structure?academicYearId=${fx.year.id}`));
      expect(s.classes.map((c) => c.name)).toEqual(['A']);
      expect(s.teacherAssignments).toHaveLength(1);
      expect(s.years.find((y) => y.id === fx.year.id).status).toBe('CLOSED');
    });

    it('is enforced by the database itself, not only by the service', async () => {
      const attempt = (fn) => withTenant(w.prisma, w.schoolA, fn);
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(
            `UPDATE classes SET name = 'Hacked' WHERE id = '${fx.cls.id}'::uuid`,
          ),
        ),
      ).rejects.toThrow(/closed/);
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(
            `UPDATE academic_years SET name = 'Hacked' WHERE id = '${fx.year.id}'::uuid`,
          ),
        ),
      ).rejects.toThrow(/closed/);
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(`DELETE FROM class_subjects WHERE class_id = '${fx.cls.id}'::uuid`),
        ),
      ).rejects.toThrow(/closed/);
      // Years cannot be deleted or reopened, and overlaps are refused in SQL too.
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(`DELETE FROM academic_years WHERE id = '${fx.year.id}'::uuid`),
        ),
      ).rejects.toThrow();
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(
            `UPDATE academic_years SET status = 'ACTIVE', closed_at = NULL WHERE id = '${fx.year.id}'::uuid`,
          ),
        ),
      ).rejects.toThrow();
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(
            `INSERT INTO academic_years (school_id, name, start_date, end_date) VALUES ('${w.schoolA}'::uuid, 'Sneaky', '2026-10-01', '2026-11-01')`,
          ),
        ),
      ).rejects.toThrow(/overlap/);
      // Another school's context sees nothing of School A (RLS).
      const seen = await withTenant(w.prisma, w.schoolB, (tx) => tx.schoolClass.count());
      expect(seen).toBe(0);
    });

    it('lets the next year be activated and keeps archived grade levels out of new work only', async () => {
      const rolled = ok(await get(admin, `/years/${fx.rolled.id}`));
      ok(await post(admin, `/years/${rolled.id}/activate`, { version: rolled.version }));
      // Archive a grade level in use by the planned/active year: refused; the closed year does not block.
      const arch = await post(admin, `/grade-levels/${fx.grade.id}/archive`, {
        version: fx.grade.version,
      });
      expect(arch.status).toBe(409);
      expect(arch.body.error.message).toMatch(/planned or active year/);
    });

    it('audits the life cycle of a year', async () => {
      const rows = await w.owner.auditLog.findMany({
        where: { schoolId: w.schoolA, entityType: 'academic_year' },
        select: { action: true },
      });
      const actions = new Set(rows.map((r) => r.action));
      for (const a of [
        'academic_year.created',
        'academic_year.activated',
        'academic_year.closed',
        'academic_year.rolled_over',
      ]) {
        expect(actions.has(a)).toBe(true);
      }
    });
  });

  describe('offline reading through synchronisation', () => {
    async function device(session) {
      const deviceId = randomUUID();
      ok(await w.api().post('/api/v1/sync/devices').set(session.auth).send({ deviceId }));
      return { deviceId, headers: { ...session.auth, 'X-Device-Id': deviceId } };
    }

    it('downloads the structure for permitted users only, and never changes it', async () => {
      const t = await device(teacher);
      const status = ok(await w.api().get('/api/v1/sync/status').set(t.headers));
      const types = status.entityTypes.map((e) => e.entityType);
      expect(types).toEqual(
        expect.arrayContaining(['academic.year', 'academic.class', 'academic.teacher']),
      );
      const boot = ok(
        await w
          .api()
          .get('/api/v1/sync/bootstrap')
          .query({ entityType: 'academic.class' })
          .set(t.headers),
      );
      expect(boot.items.map((c) => c.name)).toContain('A');
      const pull = ok(await w.api().get('/api/v1/sync/pull').set(t.headers));
      const pulled = pull.changes.filter((c) => c.entityType.startsWith('academic.'));
      expect(pulled.length).toBeGreaterThan(5);
      // Devices cannot write the structure.
      const res = await w
        .api()
        .post('/api/v1/sync/push')
        .set(t.headers)
        .send({
          protocolVersion: 1,
          operations: [
            {
              opId: randomUUID(),
              deviceId: t.deviceId,
              entityType: 'academic.subject',
              entityId: randomUUID(),
              opType: 'CREATE',
              payload: { code: 'X', name: 'X' },
              baseVersion: null,
              createdAtLocal: Date.now(),
            },
          ],
        });
      expect(res.body.data.results[0].status).toBe('REJECTED');

      // A user without the permission gets none of it; School B's device never sees School A.
      const p = await device(await w.login('parent@a.example.test'));
      const pStatus = ok(await w.api().get('/api/v1/sync/status').set(p.headers));
      expect(pStatus.entityTypes.some((e) => e.entityType.startsWith('academic.'))).toBe(false);
      const b = await device(adminB);
      const bBoot = ok(
        await w
          .api()
          .get('/api/v1/sync/bootstrap')
          .query({ entityType: 'academic.class' })
          .set(b.headers),
      );
      expect(bBoot.items).toEqual([]);
    });
  });

  describe('concurrent changes', () => {
    it('lets only one of several overlapping years through', async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, n) =>
          post(adminB, '/years', {
            name: `Race ${n}`,
            startDate: `2040-0${n + 1}-01`,
            endDate: '2040-12-31',
          }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 422)).toHaveLength(5);
    });

    it('activates only one year when two are activated at once', async () => {
      const a = ok(
        await post(adminB, '/years', {
          name: 'Act A',
          startDate: '2045-01-01',
          endDate: '2045-12-31',
        }),
        201,
      );
      const b = ok(
        await post(adminB, '/years', {
          name: 'Act B',
          startDate: '2046-01-01',
          endDate: '2046-12-31',
        }),
        201,
      );
      const res = await Promise.all([
        post(adminB, `/years/${a.id}/activate`, { version: a.version }),
        post(adminB, `/years/${b.id}/activate`, { version: b.version }),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
      const active = ok(await get(adminB, '/years')).filter((y) => y.status === 'ACTIVE');
      expect(active).toHaveLength(1);
    });
  });
});
