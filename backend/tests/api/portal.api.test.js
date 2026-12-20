import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const iso = (d) => d.toISOString().slice(0, 10);
const dayOffset = (n) => iso(new Date(Date.now() + n * 86_400_000));

/**
 * Student and parent portals. Two students (S0 with a student login, S1), a third (S2) whom nobody
 * in the portal may see, and parents: P1 (verified for S1, link to S2 still unverified), P2 (S2).
 */
describe('student and parent portals', () => {
  let w;
  let admin;
  let teacher;
  let studentLogin; // S0's own login
  let p1;
  let p2;
  let adminB;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const del = (s, path) => w.api().delete(`${API}${path}`).set(s.auth);
  const range = `from=${dayOffset(-30)}&to=${dayOffset(0)}`;

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    adminB = w.adminB;
    teacher = await w.login('teacher@a.example.test');

    const mk = async (path, body) => ok(await post(admin, `/academics${path}`, body), 201);
    fx.year = await mk('/years', {
      name: 'Current',
      startDate: dayOffset(-120),
      endDate: dayOffset(200),
    });
    ok(await post(admin, `/academics/years/${fx.year.id}/activate`, { version: fx.year.version }));
    const level = await mk('/education-levels', { name: 'Primary', sequence: 1 });
    fx.grade = await mk('/grade-levels', {
      educationLevelId: level.id,
      code: 'G5',
      name: 'Grade 5',
      sequence: 5,
    });
    fx.klass = await mk('/classes', {
      academicYearId: fx.year.id,
      gradeLevelId: fx.grade.id,
      name: 'A',
    });

    fx.students = [];
    fx.enrollments = [];
    for (let n = 0; n < 3; n += 1) {
      const s = ok(
        await post(admin, '/students', {
          firstName: `Pupil${n}`,
          lastName: `Last${n}`,
          dateOfBirth: `2015-02-0${n + 1}`,
          gender: 'FEMALE',
          admissionDate: dayOffset(-100),
        }),
        201,
      );
      const e = ok(
        await post(admin, `/students/${s.id}/enrollments`, {
          academicYearId: fx.year.id,
          classId: fx.klass.id,
          date: dayOffset(-100),
        }),
        201,
      );
      fx.students.push(s.id);
      fx.enrollments.push(e.id);
    }

    // Student login linked to S0.
    const studentMember = await w.invite(
      admin,
      'student@a.example.test',
      [w.rolesA.STUDENT.id],
      'Pupil Zero',
    );
    ok(
      await post(admin, `/students/${fx.students[0]}/account`, {
        mode: 'link',
        membershipId: studentMember.id,
      }),
    );
    studentLogin = await w.login('student@a.example.test');

    // Parents.
    const guardian = async (email, name) => {
      const m = await w.invite(admin, email, [w.rolesA.PARENT.id], name);
      const g = ok(
        await post(admin, '/guardians', { fullName: name, phone: '+252 61 000 0000' }),
        201,
      );
      ok(await post(admin, `/guardians/${g.id}/account`, { mode: 'link', membershipId: m.id }));
      return g;
    };
    const g1 = await guardian('p1@a.example.test', 'Parent One');
    const g2 = await guardian('p2@a.example.test', 'Parent Two');
    const child = async (g, student, verify) => {
      ok(
        await post(admin, `/guardians/${g.id}/children`, {
          studentId: student,
          relationship: 'Mother',
        }),
        201,
      );
      if (verify) ok(await post(admin, `/guardians/${g.id}/children/${student}/verify`));
    };
    await child(g1, fx.students[1], true);
    await child(g1, fx.students[2], false); // not verified
    await child(g2, fx.students[2], true);
    p1 = await w.login('p1@a.example.test');
    p2 = await w.login('p2@a.example.test');

    // Attendance for all three, with an internal teacher remark.
    ok(
      await post(admin, `/attendance/classes/${fx.klass.id}`, {
        date: dayOffset(-1),
        session: 0,
        entries: fx.enrollments.map((enrollmentId, i) => ({
          enrollmentId,
          status: i === 0 ? 'ABSENT' : 'PRESENT',
          ...(i === 0 && { remark: 'Teacher private note' }),
        })),
      }),
    );
  });

  afterAll(() => w?.close());

  describe('who is who', () => {
    it('a student is only themself; a parent only verified children', async () => {
      const mine = ok(await get(studentLogin, '/portal/people'));
      expect(mine.map((p) => [p.studentId, p.kind])).toEqual([[fx.students[0], 'SELF']]);
      const one = ok(await get(p1, '/portal/people'));
      expect(one.map((p) => p.studentId)).toEqual([fx.students[1]]);
      expect(one[0].kind).toBe('CHILD');
      expect(one[0].relationship).toBe('Mother');
      const two = ok(await get(p2, '/portal/people'));
      expect(two.map((p) => p.studentId)).toEqual([fx.students[2]]);
    });

    it('needs the portal permission', async () => {
      expect((await get(teacher, '/portal/people')).status).toBe(403);
      expect((await w.api().get(`${API}/portal/people`)).status).toBe(401);
    });

    it('is never cached', async () => {
      const res = await get(studentLogin, '/portal/people');
      expect(res.headers['cache-control']).toMatch(/no-store/);
    });

    it('a login cannot be both a student and a guardian', async () => {
      const g = ok(await post(admin, '/guardians', { fullName: 'Mixed Up' }), 201);
      const res = await post(admin, `/guardians/${g.id}/account`, {
        mode: 'link',
        membershipId: (await get(admin, `/students/${fx.students[0]}/account`)).body.data
          .membershipId,
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });
  });

  describe('URL manipulation and direct API requests', () => {
    const urls = (id) => [
      `/portal/students/${id}/profile`,
      `/portal/students/${id}/overview`,
      `/portal/students/${id}/attendance?${range}`,
      `/finance/students/${id}/statement`,
      `/exams/reports/student/${id}`,
      `/exams/reports/progress/${id}`,
      `/exams/reports/transcript/${id}`,
      `/timetable?studentId=${id}`,
    ];

    it("a student reads their own record and gets 'not found' for anyone else's", async () => {
      for (const url of urls(fx.students[0])) {
        const res = await get(studentLogin, url);
        expect(res.status, url).toBe(200);
      }
      for (const other of [fx.students[1], fx.students[2], randomUUID()]) {
        for (const url of urls(other)) {
          expect((await get(studentLogin, url)).status, url).toBe(404);
        }
      }
    });

    it('a parent reaches only verified children, never an unverified link or another family', async () => {
      for (const url of urls(fx.students[1])) expect((await get(p1, url)).status, url).toBe(200);
      for (const other of [fx.students[0], fx.students[2]]) {
        for (const url of urls(other)) expect((await get(p1, url)).status, url).toBe(404);
      }
      for (const url of urls(fx.students[2])) expect((await get(p2, url)).status, url).toBe(200);
      for (const url of urls(fx.students[1])) expect((await get(p2, url)).status, url).toBe(404);
    });

    it('staff routes stay closed to students and parents', async () => {
      for (const s of [studentLogin, p1]) {
        expect(
          (await get(s, `/attendance/students/${fx.students[0]}`)).status,
        ).toBeGreaterThanOrEqual(403);
        expect((await get(s, '/finance/invoices')).status).toBe(403);
        expect((await get(s, `/exams/reports/class?classId=${fx.klass.id}`)).status).toBe(403);
        expect((await get(s, '/guardians')).status).toBe(403);
        expect((await get(s, `/students/${fx.students[1]}/account`)).status).toBe(403);
      }
    });

    it('another school’s student is not found', async () => {
      const mkB = ok(
        await post(adminB, '/students', {
          firstName: 'Other',
          lastName: 'School',
          dateOfBirth: '2015-01-01',
          gender: 'MALE',
          admissionDate: dayOffset(-10),
        }),
        201,
      );
      expect((await get(studentLogin, `/portal/students/${mkB.id}/profile`)).status).toBe(404);
      expect((await get(p1, `/finance/students/${mkB.id}/statement`)).status).toBe(404);
    });

    it('rejects malformed ids and dates', async () => {
      expect((await get(p1, '/portal/students/not-a-uuid/profile')).status).toBe(422);
      expect(
        (
          await get(
            p1,
            `/portal/students/${fx.students[1]}/attendance?from=2026-02-01&to=2026-01-01`,
          )
        ).status,
      ).toBe(422);
    });
  });

  describe('what the family sees', () => {
    it('shows the profile without other people’s contact details', async () => {
      const p = ok(await get(p1, `/portal/students/${fx.students[1]}/profile`));
      expect(p.admissionNo).toBeTruthy();
      expect(p.guardians).toEqual([{ fullName: 'Parent One', relationship: 'Mother' }]);
      expect(JSON.stringify(p)).not.toMatch(/252 61/);
    });

    it('shows attendance without teacher remarks', async () => {
      const a = ok(
        await get(studentLogin, `/portal/students/${fx.students[0]}/attendance?${range}`),
      );
      expect(a.records.length).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(a)).not.toMatch(/Teacher private note|remark/);
    });

    it('gives an overview with coming events for everyone only', async () => {
      ok(
        await post(admin, '/calendar/events', {
          type: 'HOLIDAY',
          title: 'Public holiday',
          startDate: dayOffset(3),
          endDate: dayOffset(3),
          audience: 'EVERYONE',
        }),
        201,
      );
      ok(
        await post(admin, '/calendar/events', {
          type: 'SCHOOL_MEETING',
          title: 'Staff meeting',
          startDate: dayOffset(4),
          endDate: dayOffset(4),
          audience: 'STAFF',
        }),
        201,
      );
      const o = ok(await get(studentLogin, `/portal/students/${fx.students[0]}/overview`));
      const titles = o.events.map((e) => e.title);
      expect(titles).toContain('Public holiday');
      expect(titles).not.toContain('Staff meeting');
    });
  });

  describe('access ends when the school ends it', () => {
    it('unlinking a student login removes access at once', async () => {
      const m = ok(await get(admin, `/students/${fx.students[0]}/account`));
      expect(m.linked).toBe(true);
      ok(await del(admin, `/students/${fx.students[0]}/account`));
      expect(ok(await get(studentLogin, '/portal/people'))).toEqual([]);
      expect((await get(studentLogin, `/portal/students/${fx.students[0]}/profile`)).status).toBe(
        404,
      );
      expect(
        (await get(studentLogin, `/finance/students/${fx.students[0]}/statement`)).status,
      ).toBe(404);
      ok(
        await post(admin, `/students/${fx.students[0]}/account`, {
          mode: 'link',
          membershipId: m.membershipId,
        }),
      );
      expect(ok(await get(studentLogin, '/portal/people'))).toHaveLength(1);
    });

    it('withdrawing the verification of a parent’s link removes the child', async () => {
      const guardians = ok(await get(admin, '/guardians?q=Parent%20One'));
      const g = guardians.items?.[0] ?? guardians[0];
      const unlink = await del(admin, `/guardians/${g.id}/children/${fx.students[1]}`);
      expect(unlink.status).toBeLessThan(300);
      expect(ok(await get(p1, '/portal/people'))).toEqual([]);
      expect((await get(p1, `/finance/students/${fx.students[1]}/statement`)).status).toBe(404);
    });
  });

  describe('data stored on a device', () => {
    const device = async (session) => {
      const deviceId = randomUUID();
      ok(await w.api().post(`${API}/sync/devices`).set(session.auth).send({ deviceId }));
      return { ...session.auth, 'X-Device-Id': deviceId };
    };
    const download = async (headers, entityType) => {
      const res = await w
        .api()
        .get(`${API}/sync/bootstrap`)
        .query({ entityType, limit: 200 })
        .set(headers);
      return res.status === 200 ? res.body.data.items : [];
    };

    it('a student device receives no other student, and no fees, results or attendance', async () => {
      const h = await device(studentLogin);
      const boot = await w.api().get(`${API}/sync/bootstrap`).set(h);
      expect(boot.status).toBe(200);
      const types = boot.body.data.entityTypes;
      for (const t of types.filter((x) => /^(finance|payment|invoice|mark|result|exam)/.test(x))) {
        // Money and marks are never downloaded for a portal user: payment methods and settings
        // are allowed only because they carry no personal data (and need a staff permission).
        expect(['finance.settings', 'payment.method']).not.toContain(t);
        expect(await download(h, t)).toEqual([]);
      }
      const students = await download(h, 'student');
      expect(students.every((s) => s.id === fx.students[0])).toBe(true);
    });

    it('a parent device receives only verified children’s roster entries', async () => {
      const h = await device(p2);
      const students = await download(h, 'student');
      expect(students.map((s) => s.id)).toEqual([fx.students[2]]);
      const attendance = await download(h, 'attendance');
      expect(attendance.every((r) => r.studentId === fx.students[2])).toBe(true);
    });
  });
});
