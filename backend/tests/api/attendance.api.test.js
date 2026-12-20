import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attendanceId, attendanceRate } from '@sms/shared';
import { withTenant } from '../../src/database/tenant.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const dayOffset = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('attendance', () => {
  let w;
  let admin;
  let adminB;
  let teacher;
  let principal;
  let hr;
  let parent;
  const fx = {};
  // Safely in the past whatever the school's time zone.
  const D1 = dayOffset(-3);
  const D2 = dayOffset(-2);
  const OLD = dayOffset(-30);

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${API}${path}`).set(s.auth).send(body);
  const mark = (s, classId, date, entries, session = 0) =>
    post(s, `/attendance/classes/${classId}`, { date, session, entries });
  const entry = (student, status, extra = {}) => ({
    enrollmentId: student.enrollmentId,
    status,
    ...extra,
  });
  const settings = (over) => ({
    periodsPerDay: 0,
    approvalRequired: false,
    lateCountsAsPresent: true,
    excusedRule: 'EXCLUDE',
    correctionWindowDays: 7,
    lowThreshold: 75,
    staffLateAfter: '08:00',
    ...over,
  });
  const saveSettings = async (over) => {
    const { version } = ok(await get(admin, '/attendance/settings'));
    return ok(await put(admin, '/attendance/settings', { version, ...settings(over) }));
  };

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    adminB = w.adminB;
    teacher = await w.login('teacher@a.example.test');
    await w.invite(admin, 'head@a.example.test', [w.rolesA.PRINCIPAL.id], 'Pia Principal');
    principal = await w.login('head@a.example.test');
    await w.invite(admin, 'hr@a.example.test', [w.rolesA.HR_OFFICER.id], 'Hani HR');
    hr = await w.login('hr@a.example.test');

    const start = dayOffset(-120);
    const mk = async (path, body) => ok(await post(admin, `/academics${path}`, body), 201);
    fx.year = await mk('/years', { name: 'Current', startDate: start, endDate: dayOffset(200) });
    ok(await post(admin, `/academics/years/${fx.year.id}/activate`, { version: fx.year.version }));
    const level = await mk('/education-levels', { name: 'Primary', sequence: 1 });
    const grade = await mk('/grade-levels', {
      educationLevelId: level.id,
      code: 'G5',
      name: 'Grade 5',
      sequence: 5,
    });
    const klass = (name, extra = {}) =>
      mk('/classes', { academicYearId: fx.year.id, gradeLevelId: grade.id, name, ...extra });
    fx.mine = await klass('A', { classTeacherId: w.teacherA.id });
    fx.other = await klass('B');

    let n = 0;
    const student = async (classId, extra = {}) => {
      n += 1;
      const s = ok(
        await post(admin, '/students', {
          firstName: `Pupil${n}`,
          lastName: `Last${n}`,
          dateOfBirth: `2015-02-0${n}`,
          gender: 'FEMALE',
          admissionDate: start,
          ...extra,
        }),
        201,
      );
      const e = ok(
        await post(admin, `/students/${s.id}/enrollments`, {
          academicYearId: fx.year.id,
          classId,
          date: start,
        }),
        201,
      );
      return { ...s, enrollmentId: e.id ?? e.enrollmentId };
    };
    fx.a = await student(fx.mine.id);
    fx.b = await student(fx.mine.id);
    fx.c = await student(fx.mine.id);
    fx.x = await student(fx.other.id);
  });

  afterAll(() => w?.close());

  describe('calculation rules', () => {
    it('applies the school’s treatment of late and excused', () => {
      const counts = { PRESENT: 6, LATE: 2, ABSENT: 1, EXCUSED: 1 };
      expect(attendanceRate(counts, settings())).toBe(88.9);
      expect(attendanceRate(counts, settings({ lateCountsAsPresent: false }))).toBe(66.7);
      expect(attendanceRate(counts, settings({ excusedRule: 'PRESENT' }))).toBe(90);
      expect(attendanceRate(counts, settings({ excusedRule: 'ABSENT' }))).toBe(80);
      expect(attendanceRate({ EXCUSED: 3 }, settings())).toBeNull();
    });

    it('derives one id per student, date and session', () => {
      const e = randomUUID();
      expect(attendanceId(e, D1, 0)).toBe(attendanceId(e.toUpperCase(), D1, 0));
      expect(attendanceId(e, D1, 0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab]/);
      expect(
        new Set([attendanceId(e, D1, 0), attendanceId(e, D1, 1), attendanceId(e, D2, 0)]).size,
      ).toBe(3);
    });
  });

  describe('class register', () => {
    it('lets a teacher mark a whole class at once, with remarks', async () => {
      const empty = ok(await get(teacher, `/attendance/classes/${fx.mine.id}?date=${D1}`));
      expect(empty.entries).toHaveLength(3);
      expect(empty.entries.every((e) => e.record === null)).toBe(true);
      const saved = ok(
        await mark(teacher, fx.mine.id, D1, [
          entry(fx.a, 'PRESENT'),
          entry(fx.b, 'ABSENT', { remark: 'No word from home' }),
          entry(fx.c, 'LATE'),
        ]),
      );
      const by = Object.fromEntries(saved.entries.map((e) => [e.studentId, e.record]));
      expect(by[fx.b.id]).toMatchObject({ status: 'ABSENT', remark: 'No word from home' });
      expect(by[fx.a.id].id).toBe(attendanceId(fx.a.enrollmentId, D1, 0));
    });

    it('corrects a mark and keeps the history', async () => {
      ok(await mark(teacher, fx.mine.id, D1, [entry(fx.c, 'PRESENT')]));
      const id = attendanceId(fx.c.enrollmentId, D1, 0);
      const history = ok(await get(teacher, `/attendance/records/${id}/history`));
      expect(history.map((h) => h.action)).toEqual(['attendance.marked', 'attendance.corrected']);
      expect(history[1]).toMatchObject({
        before: { status: 'LATE' },
        after: { status: 'PRESENT' },
        by: 'Teacher A',
      });
      // A stale version is refused rather than overwritten.
      expect(
        (await mark(teacher, fx.mine.id, D1, [entry(fx.c, 'ABSENT', { version: 1 })])).status,
      ).toBe(409);
    });

    it('saves all entries or none', async () => {
      const res = await mark(teacher, fx.mine.id, D2, [
        entry(fx.a, 'PRESENT'),
        entry(fx.x, 'PRESENT'),
      ]);
      expect(res.status).toBe(422);
      const reg = ok(await get(teacher, `/attendance/classes/${fx.mine.id}?date=${D2}`));
      expect(reg.entries.every((e) => e.record === null)).toBe(true);
    });

    it('refuses other classes, other schools, future dates and unconfigured periods', async () => {
      expect((await get(teacher, `/attendance/classes/${fx.other.id}?date=${D1}`)).status).toBe(
        404,
      );
      expect((await mark(teacher, fx.other.id, D1, [entry(fx.x, 'PRESENT')])).status).toBe(404);
      expect((await mark(adminB, fx.mine.id, D1, [entry(fx.a, 'PRESENT')])).status).toBe(404);
      expect((await mark(hr, fx.mine.id, D1, [entry(fx.a, 'PRESENT')])).status).toBe(403);
      expect((await mark(teacher, fx.mine.id, dayOffset(3), [entry(fx.a, 'PRESENT')])).status).toBe(
        422,
      );
      expect((await mark(teacher, fx.mine.id, D1, [entry(fx.a, 'PRESENT')], 2)).status).toBe(422);
    });

    it('allows period attendance once the school configures periods', async () => {
      await saveSettings({ periodsPerDay: 3 });
      ok(await mark(teacher, fx.mine.id, D1, [entry(fx.a, 'LATE')], 2));
      const daily = ok(await get(teacher, `/attendance/classes/${fx.mine.id}?date=${D1}`));
      expect(daily.entries.find((e) => e.studentId === fx.a.id).record.status).toBe('PRESENT');
      expect((await put(teacher, '/attendance/settings', {})).status).toBe(403);
      expect((await put(admin, '/attendance/settings', { version: 0, ...settings() })).status).toBe(
        409,
      );
    });

    it('limits how far back a teacher may go', async () => {
      expect((await mark(teacher, fx.mine.id, OLD, [entry(fx.a, 'PRESENT')])).status).toBe(403);
      ok(await mark(principal, fx.mine.id, OLD, [entry(fx.a, 'PRESENT')]));
    });

    it('locks approved attendance against the marker, not against a corrector', async () => {
      expect(
        (await post(principal, `/attendance/classes/${fx.mine.id}/approve`, { date: D1 })).status,
      ).toBe(422);
      await saveSettings({ approvalRequired: true });
      expect(
        (await post(teacher, `/attendance/classes/${fx.mine.id}/approve`, { date: D1 })).status,
      ).toBe(403);
      expect(
        ok(await post(principal, `/attendance/classes/${fx.mine.id}/approve`, { date: D1 }))
          .approved,
      ).toBe(3);
      expect((await mark(teacher, fx.mine.id, D1, [entry(fx.a, 'ABSENT')])).status).toBe(403);
      ok(await mark(principal, fx.mine.id, D1, [entry(fx.a, 'EXCUSED')]));
      await saveSettings({});
    });

    it('cannot delete a record, even as the application', async () => {
      const { id: schoolId } = await w.owner.school.findFirst({ where: { code: 'SCH-A' } });
      await expect(
        withTenant(w.prisma, schoolId, (tx) => tx.studentAttendance.deleteMany({})),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe('offline synchronisation', () => {
    async function device(session) {
      const deviceId = randomUUID();
      ok(await post(session, '/sync/devices', { deviceId }));
      return { deviceId, headers: { ...session.auth, 'X-Device-Id': deviceId } };
    }
    const op = (d, student, date, status, extra = {}) => ({
      opId: randomUUID(),
      deviceId: d.deviceId,
      entityType: 'attendance',
      entityId: attendanceId(student.enrollmentId, date, 0),
      opType: 'CREATE',
      payload: { enrollmentId: student.enrollmentId, date, session: 0, status, remark: null },
      baseVersion: null,
      createdAtLocal: Date.now(),
      ...extra,
    });
    const push = async (d, ...operations) =>
      ok(
        await w
          .api()
          .post(`${API}/sync/push`)
          .set(d.headers)
          .send({ protocolVersion: 1, operations }),
      ).results;
    const D = dayOffset(-1);
    let d1;
    let d2;

    beforeAll(async () => {
      d1 = await device(teacher);
      d2 = await device(admin);
    });

    it('accepts a whole class marked offline, and a retry creates nothing twice', async () => {
      const ops = [fx.a, fx.b, fx.c].map((s) => op(d1, s, D, 'PRESENT'));
      expect((await push(d1, ...ops)).map((r) => r.status)).toEqual([
        'APPLIED',
        'APPLIED',
        'APPLIED',
      ]);
      expect((await push(d1, ...ops)).map((r) => r.status)).toEqual([
        'DUPLICATE',
        'DUPLICATE',
        'DUPLICATE',
      ]);
      const reg = ok(await get(admin, `/attendance/classes/${fx.mine.id}?date=${D}`));
      expect(reg.entries.filter((e) => e.record)).toHaveLength(3);
    });

    it('treats the same mark from a second device as done, a different one as a conflict', async () => {
      const [same] = await push(d2, op(d2, fx.a, D, 'PRESENT'));
      expect(same.status).toBe('APPLIED');
      const [different] = await push(d2, op(d2, fx.b, D, 'ABSENT'));
      expect(different).toMatchObject({ status: 'CONFLICT', code: 'DIFFERENT_VALUE' });
      expect(different.serverRecord.status).toBe('PRESENT');
      const resolved = ok(
        await post(admin, `/sync/conflicts/${different.conflictId}/resolve`, {
          resolution: 'CLIENT',
          currentVersion: different.serverVersion,
        }),
      );
      expect(resolved.record.status).toBe('ABSENT');
    });

    it('applies an offline correction, and flags one made from an old copy', async () => {
      const update = (d, status, baseVersion) =>
        op(d, fx.c, D, status, {
          opType: 'UPDATE',
          baseVersion,
          payload: { status, remark: null },
        });
      const [first] = await push(d1, update(d1, 'LATE', 1));
      expect(first).toMatchObject({ status: 'APPLIED', serverVersion: 2 });
      const [stale] = await push(d2, update(d2, 'ABSENT', 1));
      expect(stale).toMatchObject({ status: 'CONFLICT', code: 'VERSION_MISMATCH' });
    });

    it('re-checks every rule when the operation arrives', async () => {
      const [foreign] = await push(d1, op(d1, fx.x, D, 'PRESENT'));
      expect(foreign).toMatchObject({ status: 'REJECTED', code: 'FORBIDDEN' });
      const [future] = await push(d1, op(d1, fx.a, dayOffset(3), 'PRESENT'));
      expect(future.status).toBe('REJECTED');
      const [forged] = await push(d1, { ...op(d1, fx.a, D2, 'PRESENT'), entityId: randomUUID() });
      expect(forged.status).toBe('REJECTED');
    });

    it('downloads only the teacher’s classes', async () => {
      ok(await mark(admin, fx.other.id, D, [entry(fx.x, 'PRESENT')]));
      const items = ok(
        await w
          .api()
          .get(`${API}/sync/bootstrap`)
          .query({ entityType: 'attendance' })
          .set(d1.headers),
      ).items;
      expect(items.length).toBeGreaterThan(3);
      expect(items.every((i) => i.classId === fx.mine.id)).toBe(true);
    });
  });

  describe('reports and notifications', () => {
    it('summarises by student and day with percentages', async () => {
      const range = `from=${OLD}&to=${dayOffset(0)}`;
      const all = ok(await get(principal, `/attendance/reports/summary?${range}`));
      expect(all.marked).toBe(
        all.days.reduce((n, d) => n + Object.values(d.counts).reduce((a, b) => a + b, 0), 0),
      );
      const b = all.students.find((s) => s.studentId === fx.b.id);
      expect(b.counts).toEqual({ ABSENT: 2 });
      expect(b).toMatchObject({ rate: 0, belowThreshold: true });
      // A teacher reports on their own classes only.
      ok(await get(teacher, `/attendance/reports/summary?${range}&classId=${fx.mine.id}`));
      expect((await get(teacher, `/attendance/reports/summary?${range}`)).status).toBe(403);
      expect(
        (await get(teacher, `/attendance/reports/summary?${range}&classId=${fx.other.id}`)).status,
      ).toBe(404);
      const file = await get(principal, `/attendance/reports/summary?${range}&format=xlsx`);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toContain('spreadsheetml');
    });

    it('messages verified guardians once, and only them', async () => {
      const guardian = async (email, preferredChannel, verify) => {
        const g = ok(
          await post(admin, '/guardians', { fullName: email, email, preferredChannel }),
          201,
        );
        ok(
          await post(admin, `/guardians/${g.id}/children`, {
            studentId: fx.b.id,
            relationship: 'Mother',
          }),
          201,
        );
        if (verify) ok(await post(admin, `/guardians/${g.id}/children/${fx.b.id}/verify`));
        return g;
      };
      fx.guardian = await guardian('mum@a.example.test', 'EMAIL', true);
      await guardian('sms@a.example.test', 'SMS', true);
      await guardian('stranger@a.example.test', 'EMAIL', false);
      expect((await post(teacher, '/attendance/notifications', { date: D1 })).status).toBe(403);
      expect(ok(await post(principal, '/attendance/notifications', { date: D1 }))).toEqual({
        sent: 1,
        skipped: 1,
        failed: 0,
      });
      expect(w.lastMailTo('mum@a.example.test').text).toContain('absent');
      expect(w.lastMailTo('stranger@a.example.test')).toBeUndefined();
      expect(ok(await post(principal, '/attendance/notifications', { date: D1 })).sent).toBe(0);
    });

    it('shows a parent their verified child’s history and nobody else’s', async () => {
      ok(await post(admin, `/guardians/${fx.guardian.id}/account`, { mode: 'invite' }));
      await w.acceptInvite('mum@a.example.test');
      parent = await w.login('mum@a.example.test');
      const range = `from=${OLD}&to=${dayOffset(0)}`;
      const own = ok(await get(parent, `/attendance/students/${fx.b.id}?${range}`));
      expect(own.records.length).toBe(2);
      expect((await get(parent, `/attendance/students/${fx.a.id}?${range}`)).status).toBe(404);
      expect((await get(parent, `/attendance/classes/${fx.mine.id}?date=${D1}`)).status).toBe(403);
    });
  });

  describe('staff attendance', () => {
    it('records check-in, check-out, lateness and absence, and summarises', async () => {
      const person = async (firstName) =>
        ok(
          await post(hr, '/staff', {
            firstName,
            lastName: 'Worker',
            gender: 'MALE',
            category: 'SUPPORT',
            employmentDate: dayOffset(-60),
          }),
          201,
        );
      const one = await person('Ali');
      const two = await person('Bashir');
      const day = ok(
        await post(hr, '/attendance/staff', {
          date: D1,
          entries: [
            { staffId: one.id, status: 'PRESENT', checkIn: '08:20', checkOut: '16:00' },
            { staffId: two.id, status: 'ABSENT', remark: 'No call' },
          ],
        }),
      );
      const rec = Object.fromEntries(day.entries.map((e) => [e.staffId, e.record]));
      expect(rec[one.id]).toMatchObject({ status: 'LATE', checkOut: '16:00' });
      expect(rec[two.id]).toMatchObject({ status: 'ABSENT', checkIn: null });
      expect(
        (
          await post(hr, '/attendance/staff', {
            date: D1,
            entries: [{ staffId: one.id, status: 'PRESENT', checkIn: '09:00', checkOut: '08:00' }],
          })
        ).status,
      ).toBe(422);
      const summary = ok(await get(principal, `/attendance/staff/summary?from=${D1}&to=${D1}`));
      expect(summary.staff.map((s) => s.rate).sort()).toEqual([0, 100]);
      expect((await get(teacher, `/attendance/staff?date=${D1}`)).status).toBe(403);
      expect((await post(principal, '/attendance/staff', {})).status).toBe(403);
      fx.staff = one;
    });

    it('lets a staff member check themselves in and out once', async () => {
      expect((await post(teacher, '/attendance/staff/me/check-in')).status).toBe(404);
      ok(
        await post(admin, `/staff/${fx.staff.id}/account`, {
          mode: 'link',
          membershipId: w.teacherA.id,
        }),
      );
      expect((await post(teacher, '/attendance/staff/me/check-out')).status).toBe(422);
      const inn = ok(await post(teacher, '/attendance/staff/me/check-in'));
      expect(inn.record.checkIn).toMatch(/^\d\d:\d\d$/);
      expect((await post(teacher, '/attendance/staff/me/check-in')).status).toBe(422);
      expect(
        ok(await post(teacher, '/attendance/staff/me/check-out')).record.checkOut,
      ).toBeTruthy();
    });
  });
});
