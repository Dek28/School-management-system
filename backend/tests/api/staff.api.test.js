import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/database/tenant.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000', 'hex');

const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};

describe('teachers, staff, guardians and resource-level access', () => {
  let w;
  let admin;
  let adminB;
  let teacher;
  let hr;
  let registrar;
  let teacherMember;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const patch = (s, path, body) => w.api().patch(`${API}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${API}${path}`).set(s.auth).send(body);
  const del = (s, path) => w.api().delete(`${API}${path}`).set(s.auth);

  const person = (over = {}) => ({
    firstName: 'Nadia',
    lastName: 'Warsame',
    gender: 'FEMALE',
    category: 'TEACHER',
    employmentDate: '2026-09-01',
    ...over,
  });

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    adminB = w.adminB;
    teacher = await w.login('teacher@a.example.test');
    teacherMember = w.teacherA.id;
    await w.invite(admin, 'hr@a.example.test', [w.rolesA.HR_OFFICER.id], 'Hani HR');
    hr = await w.login('hr@a.example.test');
    await w.invite(admin, 'reg@a.example.test', [w.rolesA.REGISTRAR.id], 'Rita Registrar');
    registrar = await w.login('reg@a.example.test');

    const mk = async (path, body) => ok(await post(admin, `/academics${path}`, body), 201);
    fx.year = await mk('/years', {
      name: '2026/27',
      startDate: '2026-09-01',
      endDate: '2027-06-30',
    });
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
    fx.mine = await klass('A', { classTeacherId: teacherMember });
    fx.subjectClass = await klass('B');
    fx.other = await klass('C');
    fx.math = await mk('/subjects', { code: 'MATH', name: 'Mathematics' });
    const subjects = ok(
      await put(admin, `/academics/classes/${fx.subjectClass.id}/subjects`, {
        subjects: [{ subjectId: fx.math.id, isCompulsory: true }],
      }),
    );
    ok(
      await put(admin, `/academics/class-subjects/${subjects[0].id}/teachers`, {
        membershipIds: [teacherMember],
      }),
    );

    let n = 0;
    const student = async (classId) => {
      n += 1;
      return ok(
        await post(admin, '/students', {
          firstName: `Child${n}`,
          lastName: `Pupil${n}`,
          dateOfBirth: `2015-01-0${n}`,
          gender: 'MALE',
          admissionDate: '2026-09-01',
          contact: { address: `${n} Secret Street` },
          enrollment: { academicYearId: fx.year.id, classId },
        }),
        201,
      );
    };
    fx.inMine = await student(fx.mine.id);
    fx.inSubject = await student(fx.subjectClass.id);
    fx.inOther = await student(fx.other.id);
    fx.sibling = await student(fx.other.id);
  });

  afterAll(() => w?.close());

  describe('staff records', () => {
    it('registers a teacher with a server-issued number and an employment record', async () => {
      const created = ok(
        await post(
          hr,
          '/staff',
          person({
            contact: { phone: '+252 61 000 222', email: 'nadia@a.example.test' },
            qualifications: [{ title: 'BEd', yearAwarded: 2020 }],
          }),
        ),
        201,
      );
      expect(created.employeeNo).toBe('EMP-0001');
      fx.staff = created;
      const full = ok(await get(hr, `/staff/${created.id}`));
      expect(full.contact.phone).toBe('+252 61 000 222');
      expect(full.qualifications.map((q) => q.title)).toEqual(['BEd']);
      expect(full.employments).toHaveLength(1);
      expect(full.employments[0]).toMatchObject({ position: 'Teacher', endDate: null });
      const second = ok(await post(hr, '/staff', person({ firstName: 'Omar' })), 201);
      expect(second.employeeNo).toBe('EMP-0002');
      fx.second = second;
    });

    it('enforces permissions and keeps schools apart', async () => {
      expect((await get(teacher, '/staff')).status).toBe(403);
      expect((await post(teacher, '/staff', person())).status).toBe(403);
      expect((await get(registrar, `/staff/${fx.staff.id}`)).status).toBe(403);
      expect((await get(adminB, `/staff/${fx.staff.id}`)).status).toBe(404);
      expect(ok(await get(adminB, '/staff'))).toEqual([]);
    });

    it('manages departments and refuses to archive one that has staff', async () => {
      const dep = ok(await post(hr, '/staff/departments', { code: 'sci', name: 'Science' }), 201);
      expect(dep.code).toBe('SCI');
      expect((await post(hr, '/staff/departments', { code: 'SCI', name: 'Other' })).status).toBe(
        409,
      );
      ok(
        await patch(hr, `/staff/${fx.staff.id}`, {
          version: ok(await get(hr, `/staff/${fx.staff.id}`)).version,
          departmentId: dep.id,
        }),
      );
      expect((await post(hr, `/staff/departments/${dep.id}/archive`)).status).toBe(422);
      expect(ok(await get(hr, `/staff?departmentId=${dep.id}`))).toHaveLength(1);
    });

    it('keeps employment history: a new position closes the old record', async () => {
      ok(
        await post(hr, `/staff/${fx.staff.id}/employments`, {
          position: 'Head of Science',
          contractType: 'PERMANENT',
          startDate: '2026-11-01',
        }),
        201,
      );
      const { employments, jobTitle } = ok(await get(hr, `/staff/${fx.staff.id}`));
      expect(jobTitle).toBe('Head of Science');
      expect(employments.map((e) => e.endDate)).toEqual([null, '2026-11-01']);
      // The database refuses to rewrite or delete history, even for the application role.
      const { id: schoolId } = await w.owner.school.findFirst({ where: { code: 'SCH-A' } });
      await expect(
        withTenant(w.prisma, schoolId, (tx) =>
          tx.staffEmployment.update({
            where: { schoolId_id: { schoolId: schoolId, id: employments[1].id } },
            data: { note: 'rewritten' },
          }),
        ),
      ).rejects.toThrow(/closed employment record/);
    });

    it('stores photographs only when they are really images', async () => {
      const upload = (body) =>
        w
          .api()
          .put(`${API}/staff/${fx.staff.id}/photo`)
          .set(hr.auth)
          .set('Content-Type', 'image/png')
          .send(body);
      expect((await upload(Buffer.from('<script>alert(1)</script>'))).status).toBe(422);
      ok(await upload(PNG));
      expect((await get(hr, `/staff/${fx.staff.id}`)).body.data.hasPhoto).toBe(true);
    });

    it('invites an account only with roles the inviter holds, and links existing ones', async () => {
      // HR does not hold the teacher permissions, so cannot hand them out.
      const denied = await post(hr, `/staff/${fx.staff.id}/account`, {
        mode: 'invite',
        roleIds: [w.rolesA.TEACHER.id],
      });
      expect(denied.status).toBe(403);
      const linked = ok(
        await post(admin, `/staff/${fx.staff.id}/account`, {
          mode: 'link',
          membershipId: teacherMember,
        }),
      );
      expect(linked.account.email).toBe('teacher@a.example.test');
      expect(linked.teaching.workload).toEqual({ classes: 2, subjects: 1, assignments: 1 });
      // One account, one staff record; another school's account is not a member here.
      expect(
        (
          await post(admin, `/staff/${fx.second.id}/account`, {
            mode: 'link',
            membershipId: teacherMember,
          })
        ).status,
      ).toBe(422);
      expect(
        (
          await post(admin, `/staff/${fx.second.id}/account`, {
            mode: 'link',
            membershipId: w.teacherB.id,
          })
        ).status,
      ).toBe(422);
      const invited = ok(
        await post(admin, `/staff/${fx.second.id}/account`, {
          mode: 'invite',
          email: 'omar@a.example.test',
          roleIds: [w.rolesA.TEACHER.id],
        }),
      );
      expect(invited.account.status).toBe('INVITED');
    });

    it('tells a teacher what they teach', async () => {
      const mine = ok(await get(teacher, '/staff/me/teaching'));
      expect(mine.classTeacherOf.map((c) => c.className)).toEqual(['Grade 5 – A']);
      expect(mine.subjects.map((s) => `${s.subject} ${s.className}`)).toEqual([
        'Mathematics Grade 5 – B',
      ]);
    });
  });

  describe('teachers see only their own classes', () => {
    it('limits lists, profiles and class lists', async () => {
      const names = ok(await get(teacher, '/students')).map((s) => s.id);
      expect(names.sort()).toEqual([fx.inMine.id, fx.inSubject.id].sort());
      ok(await get(teacher, `/students/${fx.inMine.id}`));
      ok(await get(teacher, `/students/${fx.inSubject.id}/enrollments`));
      expect((await get(teacher, `/students/${fx.inOther.id}`)).status).toBe(404);
      expect((await get(teacher, `/students/${fx.inOther.id}/enrollments`)).status).toBe(404);
      expect((await get(teacher, `/students/${fx.inOther.id}/guardians`)).status).toBe(404);
      ok(await get(teacher, `/students/class-list?classId=${fx.mine.id}`));
      expect((await get(teacher, `/students/class-list?classId=${fx.other.id}`)).status).toBe(404);
      expect((await get(teacher, '/students/reports/enrollment')).status).toBe(403);
    });

    it('downloads only those students to a device', async () => {
      const deviceId = randomUUID();
      ok(await post(teacher, '/sync/devices', { deviceId }));
      const headers = { ...teacher.auth, 'X-Device-Id': deviceId };
      const boot = async (entityType) =>
        ok(await w.api().get(`${API}/sync/bootstrap`).query({ entityType }).set(headers)).items;
      expect((await boot('student')).map((s) => s.id).sort()).toEqual(
        [fx.inMine.id, fx.inSubject.id].sort(),
      );
      expect((await boot('enrollment')).map((e) => e.studentId).sort()).toEqual(
        [fx.inMine.id, fx.inSubject.id].sort(),
      );
    });
  });

  describe('parents and guardians', () => {
    let parent;

    it('registers a guardian with several children and several guardians per child', async () => {
      const g = ok(
        await post(registrar, '/guardians', {
          fullName: 'Faduma Parent',
          email: 'faduma@a.example.test',
          phone: '+252 61 999 000',
          preferredChannel: 'EMAIL',
        }),
        201,
      );
      fx.guardian = g;
      for (const s of [fx.inOther, fx.sibling]) {
        ok(
          await post(registrar, `/guardians/${g.id}/children`, {
            studentId: s.id,
            relationship: 'Mother',
          }),
          201,
        );
      }
      const second = ok(await post(registrar, '/guardians', { fullName: 'Ali Parent' }), 201);
      ok(
        await post(registrar, `/guardians/${second.id}/children`, {
          studentId: fx.inOther.id,
          relationship: 'Father',
          isEmergencyContact: true,
        }),
        201,
      );
      expect(ok(await get(registrar, `/students/${fx.inOther.id}/guardians`))).toHaveLength(2);
      const full = ok(await get(registrar, `/guardians/${g.id}`));
      expect(full.children).toHaveLength(2);
      expect(full.children.every((c) => !c.verified)).toBe(true);
      expect(
        (
          await post(registrar, `/guardians/${g.id}/children`, {
            studentId: fx.inOther.id,
            relationship: 'Mother',
          })
        ).status,
      ).toBe(409);
      expect((await get(teacher, '/guardians')).status).toBe(403);
      expect((await get(adminB, `/guardians/${g.id}`)).status).toBe(404);
    });

    it('gives an invited parent nothing until a relationship is verified', async () => {
      const invited = ok(
        await post(registrar, `/guardians/${fx.guardian.id}/account`, { mode: 'invite' }),
      );
      expect(invited.account.status).toBe('INVITED');
      await w.acceptInvite('faduma@a.example.test');
      parent = await w.login('faduma@a.example.test');
      expect(ok(await get(parent, '/guardians/me/children'))).toEqual([]);
      expect(ok(await get(parent, '/students'))).toEqual([]);
      expect((await get(parent, `/students/${fx.inOther.id}`)).status).toBe(404);
    });

    it('shows a parent exactly the verified children, without contact details', async () => {
      ok(await post(registrar, `/guardians/${fx.guardian.id}/children/${fx.inOther.id}/verify`));
      const kids = ok(await get(parent, '/guardians/me/children'));
      expect(kids.map((c) => c.studentId)).toEqual([fx.inOther.id]);
      expect(ok(await get(parent, '/students')).map((s) => s.id)).toEqual([fx.inOther.id]);
      const own = ok(await get(parent, `/students/${fx.inOther.id}`));
      expect(own.contact).toBeUndefined();
      expect(own.guardians).toBeUndefined();
      // The unverified sibling and everyone else stay hidden.
      expect((await get(parent, `/students/${fx.sibling.id}`)).status).toBe(404);
      expect((await get(parent, `/students/${fx.inMine.id}`)).status).toBe(404);
      expect((await get(parent, '/guardians')).status).toBe(403);
      expect((await patch(parent, `/students/${fx.inOther.id}`, { version: 1 })).status).toBe(403);
    });

    it('withdraws access when the relationship changes, is unverified or removed', async () => {
      const base = `/guardians/${fx.guardian.id}/children/${fx.inOther.id}`;
      const changed = ok(await patch(registrar, base, { relationship: 'Aunt' }));
      expect(changed.children.find((c) => c.studentId === fx.inOther.id).verified).toBe(false);
      expect((await get(parent, `/students/${fx.inOther.id}`)).status).toBe(404);
      ok(await post(registrar, `${base}/verify`));
      ok(await get(parent, `/students/${fx.inOther.id}`));
      ok(await post(registrar, `/guardians/${fx.guardian.id}/archive`));
      expect((await get(parent, `/students/${fx.inOther.id}`)).status).toBe(404);
      ok(await post(registrar, `/guardians/${fx.guardian.id}/restore`));
      ok(await del(registrar, base));
      expect((await get(parent, `/students/${fx.inOther.id}`)).status).toBe(404);
    });
  });

  describe('leaving the school', () => {
    it('closes the position, suspends the login and ends access at once', async () => {
      // A school administrator has authority over the teacher account.
      const left = ok(
        await post(admin, `/staff/${fx.staff.id}/status`, {
          status: 'RESIGNED',
          date: '2026-12-01',
        }),
      );
      expect(left.accountNotice).toMatch(/suspended/);
      const full = ok(await get(hr, `/staff/${fx.staff.id}`));
      expect(full.employments.every((e) => e.endDate)).toBe(true);
      expect(full.account.status).toBe('SUSPENDED');
      expect((await get(teacher, '/students')).status).toBe(403);
      expect((await post(admin, `/staff/${fx.staff.id}/status`, { status: 'ACTIVE' })).status).toBe(
        422,
      );
      ok(await post(hr, `/staff/${fx.staff.id}/archive`));
    });

    it('does not archive someone still employed, nor let HR suspend an account beyond them', async () => {
      expect((await post(hr, `/staff/${fx.second.id}/archive`)).status).toBe(422);
      const left = ok(await post(hr, `/staff/${fx.second.id}/status`, { status: 'TERMINATED' }));
      expect(left.accountNotice).toMatch(/still active/);
    });
  });
});
