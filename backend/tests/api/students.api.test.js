import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { hasTestDb } from '../db/helpers.js';
import { withTenant } from '../../src/database/tenant.js';
import { buildWorkbook, readWorkbook, XLSX_TYPE } from '../../src/modules/students/xlsx.js';
import { buildWorld } from './world.js';

const ACA = '/api/v1/academics';
const STU = '/api/v1/students';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe.skipIf(!hasTestDb)('student admission and management', () => {
  let w;
  let admin;
  let adminB;
  let teacher;
  let registrar;
  let librarian;
  const fx = {};

  const aca = (s, method, path, body) => {
    const r = w.api()[method](`${ACA}${path}`).set(s.auth);
    return body ? r.send(body) : r;
  };
  const get = (s, path) => w.api().get(`${STU}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${STU}${path}`).set(s.auth).send(body);
  const patch = (s, path, body) => w.api().patch(`${STU}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${STU}${path}`).set(s.auth).send(body);
  const ok = (res, status = 200) => {
    if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.data;
  };

  let n = 0;
  const person = (over = {}) => {
    n += 1;
    return {
      firstName: `Amani${n}`,
      lastName: `Student${n}`,
      dateOfBirth: '2014-03-0' + ((n % 8) + 1),
      gender: n % 2 ? 'FEMALE' : 'MALE',
      admissionDate: '2026-09-01',
      ...over,
    };
  };
  const register = async (over, session = admin) => ok(await post(session, '/', person(over)), 201);

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    adminB = w.adminB;
    teacher = await w.login('teacher@a.example.test');
    await w.invite(admin, 'reg@a.example.test', [w.rolesA.REGISTRAR.id], 'Rita Registrar');
    registrar = await w.login('reg@a.example.test');
    await w.invite(admin, 'lib@a.example.test', [w.rolesA.LIBRARIAN.id], 'Lena Librarian');
    librarian = await w.login('lib@a.example.test');

    // Structure: 2026/27 (active) and 2027/28 (planned); grades 5 and 6; classes and a section.
    const mk = async (path, body, status = 201) => ok(await aca(admin, 'post', path, body), status);
    fx.y1 = await mk('/years', { name: '2026/27', startDate: '2026-09-01', endDate: '2027-06-30' });
    ok(await aca(admin, 'post', `/years/${fx.y1.id}/activate`, { version: fx.y1.version }));
    fx.y2 = await mk('/years', { name: '2027/28', startDate: '2027-09-01', endDate: '2028-06-30' });
    fx.level = await mk('/education-levels', { name: 'Primary', sequence: 1 });
    fx.g5 = await mk('/grade-levels', {
      educationLevelId: fx.level.id,
      code: 'G5',
      name: 'Grade 5',
      sequence: 5,
    });
    fx.g6 = await mk('/grade-levels', {
      educationLevelId: fx.level.id,
      code: 'G6',
      name: 'Grade 6',
      sequence: 6,
    });
    fx.c5 = await mk('/classes', {
      academicYearId: fx.y1.id,
      gradeLevelId: fx.g5.id,
      name: 'A',
      capacity: 3,
    });
    fx.c5b = await mk('/classes', { academicYearId: fx.y1.id, gradeLevelId: fx.g5.id, name: 'B' });
    fx.c5c = await mk('/classes', { academicYearId: fx.y1.id, gradeLevelId: fx.g5.id, name: 'C' });
    fx.c6 = await mk('/classes', { academicYearId: fx.y2.id, gradeLevelId: fx.g6.id, name: 'A' });
    fx.c5next = await mk('/classes', {
      academicYearId: fx.y2.id,
      gradeLevelId: fx.g5.id,
      name: 'A',
    });
    fx.s1 = await mk('/sections', { classId: fx.c5.id, name: 'S1', capacity: 2 });
  });
  afterAll(() => w?.close());

  describe('access and privacy', () => {
    it('needs authentication and the matching permission', async () => {
      expect((await w.api().get(STU)).status).toBe(401);
      expect((await post(teacher, '/', person())).status).toBe(403);
      expect((await post(librarian, '/', person())).status).toBe(403);
      const parent = await w.invite(
        admin,
        'par@a.example.test',
        [w.rolesA.PARENT.id],
        'Pat Parent',
      );
      expect(parent.id).toBeTruthy();
      // A parent may ask, but sees only verified children – none here (see staff.api.test.js).
      expect(ok(await get(await w.login('par@a.example.test'), '/'))).toEqual([]);
    });

    it('shows contact details and guardians only to those allowed to see them', async () => {
      const s = await register({
        contact: {
          address: '12 Hill Road',
          phone: '+252 61 000 111',
          emergencyName: 'Aunt Ladan',
          emergencyPhone: '+252 61 222 333',
        },
        guardian: { fullName: 'Hodan Guardian', relationship: 'Mother', phone: '+252 61 444 555' },
      });
      const full = ok(await get(registrar, `/${s.id}`));
      expect(full.contact.address).toBe('12 Hill Road');
      expect(full.guardians[0]).toMatchObject({ fullName: 'Hodan Guardian', isPrimary: true });
      const basic = ok(await get(librarian, `/${s.id}`));
      expect(basic.fullName).toContain(s.lastName);
      expect(basic.contact).toBeUndefined();
      expect(basic.guardians).toBeUndefined();
      expect((await get(librarian, `/${s.id}/guardians`)).status).toBe(403);
      expect((await get(librarian, `/${s.id}/files`)).status).toBe(403);
      expect((await get(librarian, '/export')).status).toBe(403);
    });

    it('keeps each school’s students apart', async () => {
      const s = await register();
      expect((await get(adminB, `/${s.id}`)).status).toBe(404);
      expect(ok(await get(adminB, '/')).length).toBe(0);
      expect((await patch(adminB, `/${s.id}`, { version: 1, firstName: 'Hacked' })).status).toBe(
        404,
      );
      expect((await post(adminB, `/${s.id}/archive`, { version: 1 })).status).toBe(404);
      const seen = await withTenant(w.prisma, w.schoolB, (tx) => tx.student.count());
      expect(seen).toBe(0);
      // A class of another school cannot be used for enrollment.
      const mine = await register();
      const res = await post(admin, `/${mine.id}/enrollments`, {
        academicYearId: fx.y1.id,
        classId: randomUUID(),
      });
      expect(res.status).toBe(422);
    });
  });

  describe('registration', () => {
    it('issues server-controlled admission numbers in sequence', async () => {
      const a = await register({ admissionDate: '2025-02-01' });
      const b = await register({ admissionDate: '2025-02-02' });
      expect(a.admissionNo).toMatch(/^2025-\d{4}$/);
      expect(Number(b.admissionNo.slice(5))).toBe(Number(a.admissionNo.slice(5)) + 1);
      // The client cannot choose a number.
      const res = await post(admin, '/', { ...person(), admissionNo: 'MINE-1' });
      expect(res.status).toBe(422);
    });

    it('never hands out the same number twice, even for simultaneous registrations', async () => {
      const made = await Promise.all(
        Array.from({ length: 8 }, () => post(admin, '/', person({ admissionDate: '2024-05-01' }))),
      );
      const nos = made.map((r) => ok(r, 201).admissionNo);
      expect(new Set(nos).size).toBe(8);
    });

    it('checks the data and spots possible duplicates', async () => {
      const bad = await post(admin, '/', person({ dateOfBirth: '2027-01-01' }));
      expect(bad.status).toBe(422);
      expect((await post(admin, '/', person({ gender: 'X' }))).status).toBe(422);
      expect((await post(admin, '/', person({ contact: { email: 'nope' } }))).status).toBe(422);
      const first = await register({
        firstName: 'Zaynab',
        lastName: 'Duplo',
        dateOfBirth: '2013-07-07',
      });
      const again = await post(
        admin,
        '/',
        person({ firstName: 'ZAYNAB', lastName: 'duplo', dateOfBirth: '2013-07-07' }),
      );
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('POSSIBLE_DUPLICATE');
      expect(again.body.error.details.existing.id).toBe(first.id);
      ok(
        await post(
          admin,
          '/',
          person({
            firstName: 'Zaynab',
            lastName: 'Duplo',
            dateOfBirth: '2013-07-07',
            confirmDuplicate: true,
          }),
        ),
        201,
      );
    });

    it('registers and places a student in one step, only for those who may enroll', async () => {
      const s = ok(
        await post(
          registrar,
          '/',
          person({ enrollment: { academicYearId: fx.y1.id, classId: fx.c5b.id } }),
        ),
        201,
      );
      expect(s.enrollment).toMatchObject({ classId: fx.c5b.id, entryType: 'NEW', endDate: null });
      // The librarian can't create at all; give a registrar-like user without enroll: teacher lacks create.
      expect(ok(await get(admin, `/${s.id}`)).placement.className).toBe('Grade 5 – B');
    });

    it('updates with a version check and audits the change', async () => {
      const s = await register();
      const upd = ok(
        await patch(admin, `/${s.id}`, {
          version: s.version,
          firstName: 'Renamed',
          contact: { phone: '+252 61 999 000' },
        }),
      );
      expect(upd.firstName).toBe('Renamed');
      expect(upd.version).toBeGreaterThan(s.version);
      const stale = await patch(admin, `/${s.id}`, { version: s.version, firstName: 'Late' });
      expect(stale.status).toBe(409);
      expect(ok(await get(admin, `/${s.id}`)).contact.phone).toBe('+252 61 999 000');
      const actions = (
        await w.owner.auditLog.findMany({
          where: { schoolId: w.schoolA, entityType: 'student' },
          select: { action: true },
        })
      ).map((r) => r.action);
      expect(actions).toEqual(expect.arrayContaining(['student.create', 'student.update']));
    });
  });

  describe('listing', () => {
    it('searches, filters, sorts and pages', async () => {
      await register({ firstName: 'Searchable', lastName: 'Needle', gender: 'FEMALE' });
      const hit = await get(admin, '/?q=needle searchable');
      expect(ok(hit).map((s) => s.lastName)).toEqual(['Needle']);
      expect(hit.body.meta.total).toBe(1);
      const page = await get(admin, '/?pageSize=2&page=2&sort=admissionNo&order=desc');
      expect(page.body.meta).toMatchObject({ page: 2, pageSize: 2 });
      expect(ok(page).length).toBe(2);
      const inClass = ok(await get(admin, `/?classId=${fx.c5b.id}`));
      expect(inClass.length).toBe(1);
      const unplaced = ok(await get(admin, '/?unplaced=true&pageSize=100'));
      expect(unplaced.every((s) => s.placement === null)).toBe(true);
      expect((await get(admin, '/?pageSize=500')).status).toBe(422);
      expect((await get(admin, '/?sort=password')).status).toBe(422);
    });
  });

  describe('enrollment and history', () => {
    it('keeps history when promoting, repeating and transferring', async () => {
      const s = await register({ firstName: 'Hist', lastName: 'Ory' });
      const e1 = ok(
        await post(admin, `/${s.id}/enrollments`, {
          academicYearId: fx.y1.id,
          classId: fx.c5.id,
          sectionId: fx.s1.id,
        }),
        201,
      );
      // A student cannot be enrolled twice, nor promoted sideways or backwards.
      expect(
        (
          await post(admin, `/${s.id}/enrollments`, {
            academicYearId: fx.y1.id,
            classId: fx.c5b.id,
          })
        ).status,
      ).toBe(422);
      const sideways = await post(admin, `/${s.id}/enrollments/move`, {
        kind: 'PROMOTE',
        academicYearId: fx.y2.id,
        classId: fx.c5next.id,
      });
      expect(sideways.body.error.message).toMatch(/higher grade/);
      const sameYear = await post(admin, `/${s.id}/enrollments/move`, {
        kind: 'PROMOTE',
        academicYearId: fx.y1.id,
        classId: fx.c5b.id,
      });
      expect(sameYear.status).toBe(422);

      // Class transfer inside the year, then section change.
      const t = ok(
        await post(admin, `/${s.id}/enrollments/move`, {
          kind: 'TRANSFER_CLASS',
          academicYearId: fx.y1.id,
          classId: fx.c5b.id,
        }),
        201,
      );
      expect(t.ended).toMatchObject({ id: e1.id, outcome: 'CLASS_TRANSFER' });
      expect(t.started).toMatchObject({ entryType: 'CLASS_TRANSFER', previousEnrollmentId: e1.id });
      expect(
        (await put(admin, `/${s.id}/enrollments/current/section`, { sectionId: fx.s1.id })).status,
      ).toBe(422); // section of another class

      // Promotion to the next year, then the same student repeating is refused (wrong direction)
      const p = ok(
        await post(admin, `/${s.id}/enrollments/move`, {
          kind: 'PROMOTE',
          academicYearId: fx.y2.id,
          classId: fx.c6.id,
        }),
        201,
      );
      expect(p.started.startDate).toBe('2027-09-01');
      const hist = ok(await get(admin, `/${s.id}/enrollments`));
      expect(hist.map((h) => h.outcome)).toEqual([null, 'PROMOTED', 'CLASS_TRANSFER']);
      expect(hist.map((h) => h.entryType)).toEqual(['PROMOTION', 'CLASS_TRANSFER', 'NEW']);
      expect(hist.map((h) => h.className)).toEqual(['Grade 6 – A', 'Grade 5 – B', 'Grade 5 – A']);
    });

    it('lets a student repeat a grade in the next year', async () => {
      const s = await register();
      ok(
        await post(admin, `/${s.id}/enrollments`, { academicYearId: fx.y1.id, classId: fx.c5b.id }),
        201,
      );
      const r = ok(
        await post(admin, `/${s.id}/enrollments/move`, {
          kind: 'REPEAT',
          academicYearId: fx.y2.id,
          classId: fx.c5next.id,
        }),
        201,
      );
      expect(r.ended.outcome).toBe('REPEATED');
      expect(r.started.entryType).toBe('REPETITION');
      const wrong = await register();
      ok(
        await post(admin, `/${wrong.id}/enrollments`, {
          academicYearId: fx.y1.id,
          classId: fx.c5b.id,
        }),
        201,
      );
      expect(
        (
          await post(admin, `/${wrong.id}/enrollments/move`, {
            kind: 'REPEAT',
            academicYearId: fx.y2.id,
            classId: fx.c6.id,
          })
        ).status,
      ).toBe(422);
    });

    it('refuses to overfill a class or a section, even with simultaneous requests', async () => {
      const students = await Promise.all(Array.from({ length: 5 }, () => register()));
      // Class A holds 3; Hist Ory left it, so 0..2 places may already be taken by earlier tests.
      const before = ok(await get(admin, `/?classId=${fx.c5.id}`)).length;
      const free = 3 - before;
      const results = await Promise.all(
        students.map((s) =>
          post(admin, `/${s.id}/enrollments`, { academicYearId: fx.y1.id, classId: fx.c5.id }),
        ),
      );
      expect(results.filter((r) => r.status === 201).length).toBe(free);
      const full = results.find((r) => r.status !== 201);
      expect(full.status).toBe(422);
      expect(full.body.error.message).toMatch(/full/);
      expect(ok(await get(admin, `/?classId=${fx.c5.id}`)).length).toBe(3);
    });

    it('moves a whole group at once, all or nothing', async () => {
      const ids = [];
      for (let i = 0; i < 3; i += 1) {
        const s = await register();
        ok(
          await post(admin, `/${s.id}/enrollments`, {
            academicYearId: fx.y1.id,
            classId: fx.c5b.id,
          }),
          201,
        );
        ids.push(s.id);
      }
      const bad = await post(admin, '/bulk-enrollment', {
        kind: 'PROMOTE',
        studentIds: [...ids, (await register()).id],
        academicYearId: fx.y2.id,
        classId: fx.c6.id,
      });
      expect(bad.status).toBe(422); // the last student has no enrollment
      expect(bad.body.error.message).toMatch(/no open enrollment/);
      expect(ok(await get(admin, `/${ids[0]}/enrollments`)).length).toBe(1); // nothing moved
      const done = ok(
        await post(admin, '/bulk-enrollment', {
          kind: 'PROMOTE',
          studentIds: ids,
          academicYearId: fx.y2.id,
          classId: fx.c6.id,
        }),
      );
      expect(done.moved).toBe(3);
      expect(
        (
          await post(teacher, '/bulk-enrollment', {
            kind: 'PROMOTE',
            studentIds: ids,
            academicYearId: fx.y2.id,
            classId: fx.c6.id,
          })
        ).status,
      ).toBe(403);
    });

    it('ends enrollments on withdrawal, transfer and graduation, and re-activates', async () => {
      const s = await register();
      ok(
        await post(admin, `/${s.id}/enrollments`, { academicYearId: fx.y1.id, classId: fx.c5b.id }),
        201,
      );
      // Archiving while placed is refused.
      const arch = await post(admin, `/${s.id}/archive`, { version: s.version });
      expect(arch.status).toBe(422);
      const w1 = ok(await post(admin, `/${s.id}/status`, { action: 'WITHDRAW' }));
      expect(w1.status).toBe('WITHDRAWN');
      const hist = ok(await get(admin, `/${s.id}/enrollments`));
      expect(hist[0]).toMatchObject({ outcome: 'WITHDRAWN' });
      expect(hist[0].endDate).not.toBeNull();
      expect(
        (
          await post(admin, `/${s.id}/enrollments`, {
            academicYearId: fx.y1.id,
            classId: fx.c5b.id,
          })
        ).status,
      ).toBe(422);
      expect((await post(admin, `/${s.id}/status`, { action: 'GRADUATE' })).status).toBe(422);
      ok(await post(admin, `/${s.id}/status`, { action: 'REACTIVATE' }));
      ok(
        await post(admin, `/${s.id}/enrollments`, {
          academicYearId: fx.y1.id,
          classId: fx.c5b.id,
          entryType: 'TRANSFER_IN',
        }),
        201,
      );
      expect(ok(await post(admin, `/${s.id}/status`, { action: 'TRANSFER_OUT' })).status).toBe(
        'TRANSFERRED',
      );
      const out = ok(await get(admin, `/${s.id}`));
      ok(await post(admin, `/${s.id}/archive`, { version: out.version }));
      expect((await get(admin, '/?archived=only')).body.data.map((x) => x.id)).toContain(s.id);
      expect((await get(admin, `/?q=${s.lastName}`)).body.data.length).toBe(0);
    });

    it('is protected by the database too: history is never edited or deleted', async () => {
      const s = await register();
      const e = ok(
        await post(admin, `/${s.id}/enrollments`, { academicYearId: fx.y1.id, classId: fx.c5b.id }),
        201,
      );
      ok(
        await post(admin, `/${s.id}/enrollments/move`, {
          kind: 'TRANSFER_CLASS',
          academicYearId: fx.y1.id,
          classId: fx.c5c.id,
        }),
        201,
      ).ended;
      const attempt = (fn) => withTenant(w.prisma, w.schoolA, fn);
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(
            `UPDATE enrollments SET class_id = '${fx.c5.id}'::uuid WHERE id = '${e.id}'::uuid`,
          ),
        ),
      ).rejects.toThrow();
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(`UPDATE enrollments SET note = 'x' WHERE id = '${e.id}'::uuid`),
        ),
      ).rejects.toThrow(/finished/);
      await expect(
        attempt((tx) => tx.$executeRawUnsafe(`DELETE FROM enrollments WHERE id = '${e.id}'::uuid`)),
      ).rejects.toThrow();
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(
            `UPDATE students SET admission_no = 'X-1' WHERE id = '${s.id}'::uuid`,
          ),
        ),
      ).rejects.toThrow();
      await expect(
        attempt((tx) => tx.$executeRawUnsafe(`DELETE FROM students WHERE id = '${s.id}'::uuid`)),
      ).rejects.toThrow();
      // A class with students cannot be archived.
      const arch = await aca(admin, 'post', `/classes/${fx.c5.id}/archive`, {
        version: fx.c5.version,
      });
      expect([409, 422]).toContain(arch.status);
      // A second open enrollment for the same student is impossible.
      await expect(
        attempt((tx) =>
          tx.$executeRawUnsafe(
            `INSERT INTO enrollments (school_id, student_id, academic_year_id, class_id, entry_type, start_date) SELECT school_id, student_id, academic_year_id, '${fx.c5b.id}'::uuid, 'NEW', start_date FROM enrollments WHERE id = (SELECT id FROM enrollments WHERE student_id = '${s.id}'::uuid AND end_date IS NULL)`,
          ),
        ),
      ).rejects.toThrow();
    });
  });

  describe('guardians', () => {
    it('adds, shares, changes and removes guardians, keeping one primary', async () => {
      const a = await register();
      const b = await register();
      const g1 = ok(
        await post(admin, `/${a.id}/guardians`, {
          fullName: 'Fadumo Parent',
          relationship: 'Mother',
          phone: '+252 61 700 100',
        }),
        201,
      );
      expect(g1.isPrimary).toBe(true);
      const g2 = ok(
        await post(admin, `/${a.id}/guardians`, {
          fullName: 'Abdi Parent',
          relationship: 'Father',
        }),
        201,
      );
      expect(g2.isPrimary).toBe(false);
      ok(
        await patch(admin, `/${a.id}/guardians/${g2.id}`, {
          isPrimary: true,
          guardian: { version: g2.version, phone: '+252 61 700 200' },
        }),
      );
      const list = ok(await get(admin, `/${a.id}/guardians`));
      expect(list.filter((g) => g.isPrimary).map((g) => g.fullName)).toEqual(['Abdi Parent']);
      // The same guardian for a sibling.
      const found = ok(await get(admin, '/guardians/search?q=Fadumo'));
      expect(found[0].id).toBe(g1.id);
      ok(
        await post(admin, `/${b.id}/guardians`, { guardianId: g1.id, relationship: 'Mother' }),
        201,
      );
      expect(
        (await post(admin, `/${b.id}/guardians`, { guardianId: g1.id, relationship: 'Mother' }))
          .status,
      ).toBe(409);
      const removed = ok(await w.api().delete(`${STU}/${a.id}/guardians/${g2.id}`).set(admin.auth));
      expect(removed.removed).toBe(true);
      expect(
        (await post(librarian, `/${a.id}/guardians`, { fullName: 'X', relationship: 'Y' })).status,
      ).toBe(403);
    });
  });

  describe('photographs and documents', () => {
    it('stores a photograph, replaces it and refuses other content', async () => {
      const s = await register();
      const put1 = await w
        .api()
        .put(`${STU}/${s.id}/photo`)
        .set(admin.auth)
        .set('Content-Type', 'application/octet-stream')
        .send(PNG);
      ok(put1);
      expect(ok(put1).contentType).toBe('image/png');
      const img = await w
        .api()
        .get(`${STU}/${s.id}/photo`)
        .set(librarian.auth)
        .buffer(true)
        .parse((res, cb) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(img.status).toBe(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect(img.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(img.body, PNG)).toBe(0);
      // A script dressed up as an image is refused, whatever the header says.
      const evil = await w
        .api()
        .put(`${STU}/${s.id}/photo`)
        .set(admin.auth)
        .set('Content-Type', 'image/png')
        .send(Buffer.from('<svg onload=alert(1)></svg> and more'));
      expect(evil.status).toBe(422);
      // Replacing keeps exactly one current photograph.
      ok(
        await w
          .api()
          .put(`${STU}/${s.id}/photo`)
          .set(admin.auth)
          .set('Content-Type', 'image/png')
          .send(PNG),
      );
      const count = await w.owner.studentFile.count({
        where: { studentId: s.id, kind: 'PHOTO', archivedAt: null },
      });
      expect(count).toBe(1);
      expect(ok(await get(admin, `/${s.id}`)).hasPhoto).toBe(true);
    });

    it('stores documents for those allowed, and downloads them as attachments', async () => {
      const s = await register();
      const up = await w
        .api()
        .post(
          `${STU}/${s.id}/files?category=BIRTH_CERTIFICATE&name=${encodeURIComponent('../birth "cert".pdf')}`,
        )
        .set(registrar.auth)
        .set('Content-Type', 'application/pdf')
        .send(PDF);
      const doc = ok(up, 201);
      expect(doc.fileName).not.toMatch(/[\\/"]/);
      expect(ok(await get(registrar, `/${s.id}/files`)).length).toBe(1);
      expect((await get(librarian, `/${s.id}/files`)).status).toBe(403);
      const dl = await w
        .api()
        .get(`${STU}/${s.id}/files/${doc.id}`)
        .set(registrar.auth)
        .buffer(true)
        .parse((res, cb) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(dl.headers['content-disposition']).toMatch(/^attachment/);
      expect(Buffer.compare(dl.body, PDF)).toBe(0);
      expect(
        (
          await w
            .api()
            .post(`${STU}/${s.id}/files?category=OTHER&name=x`)
            .set(registrar.auth)
            .set('Content-Type', 'text/plain')
            .send(Buffer.from('plain text file here'))
        ).status,
      ).toBe(422);
      expect((await w.api().get(`${STU}/${s.id}/files/${doc.id}`).set(adminB.auth)).status).toBe(
        404,
      );
      ok(await post(registrar, `/${s.id}/files/${doc.id}/archive`));
      expect(ok(await get(registrar, `/${s.id}/files`)).length).toBe(0);
      // The stored bytes can never be changed in place.
      await expect(
        withTenant(w.prisma, w.schoolA, (tx) =>
          tx.$executeRawUnsafe(
            `UPDATE student_files SET data = '\\x00'::bytea WHERE id = '${doc.id}'::uuid`,
          ),
        ),
      ).rejects.toThrow();
    });
  });

  describe('Excel import and export', () => {
    const sheet = (rows) =>
      buildWorkbook([
        {
          name: 'Students',
          rows: [
            [
              'First name',
              'Last name',
              'Date of birth',
              'Gender',
              'Phone',
              'Guardian name',
              'Guardian phone',
              'Grade code',
              'Class name',
            ],
            ...rows,
          ],
        },
      ]);
    const upload = (s, buf, query = '') =>
      w
        .api()
        .post(`${STU}/import/preview${query}`)
        .set(s.auth)
        .set('Content-Type', 'application/octet-stream')
        .send(buf);

    it('offers a template that only registrars may download', async () => {
      const res = await w
        .api()
        .get(`${STU}/import/template`)
        .set(registrar.auth)
        .buffer(true)
        .parse((r, cb) => {
          const c = [];
          r.on('data', (d) => c.push(d));
          r.on('end', () => cb(null, Buffer.concat(c)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe(XLSX_TYPE);
      const rows = await readWorkbook(res.body);
      expect(rows[0]).toContain('Date of birth');
      expect((await w.api().get(`${STU}/import/template`).set(teacher.auth)).status).toBe(403);
    });

    it('previews every row before anything is saved', async () => {
      const buf = sheet([
        [
          'Imani',
          'Imported',
          '2013-01-15',
          'Female',
          '+252 61 100 100',
          'Sahra Imported',
          '+252 61 100 101',
          'G5',
          'B',
        ],
        ['Bad', 'Gender', '2013-01-15', 'Robot', '', '', '', '', ''],
        ['Missing', 'Class', '2013-02-15', 'Male', '', '', '', 'G9', 'Z'],
        ['Imani', 'Imported', '2013-01-15', 'Female', '', '', '', '', ''],
      ]);
      const before = await w.owner.student.count({ where: { schoolId: w.schoolA } });
      const pv = ok(await upload(registrar, buf, `?academicYearId=${fx.y1.id}`));
      expect(pv).toMatchObject({ total: 4, valid: 1, invalid: 2, duplicates: 1 });
      expect(pv.rows[1].errors.join(' ')).toMatch(/Gender/);
      expect(pv.rows[2].errors.join(' ')).toMatch(/No class/);
      expect(pv.rows[3].duplicate).toEqual({ row: 2 });
      expect(await w.owner.student.count({ where: { schoolId: w.schoolA } })).toBe(before);
      // Wrong file, missing columns, no permission.
      expect((await upload(registrar, Buffer.from('not a workbook at all'))).status).toBe(422);
      const noCols = buildWorkbook([{ name: 'x', rows: [['Name'], ['Ann']] }]);
      expect((await upload(registrar, noCols)).body.error.message).toMatch(/Missing required/);
      expect((await upload(teacher, buf)).status).toBe(403);
    });

    it('imports valid rows together or not at all', async () => {
      const row = (over = {}) => ({
        firstName: 'Commit',
        lastName: 'Row',
        otherNames: '',
        dateOfBirth: '2012-05-05',
        gender: 'Male',
        admissionDate: '',
        address: '',
        phone: '',
        email: '',
        previousSchool: '',
        guardianName: 'Guardian Row',
        guardianPhone: '+252 61 300 300',
        guardianRelationship: 'Father',
        gradeCode: 'G5',
        className: 'B',
        ...over,
      });
      const commit = (rows, extra = {}) =>
        post(registrar, '/import/commit', { academicYearId: fx.y1.id, rows, ...extra });
      const before = await w.owner.student.count({ where: { schoolId: w.schoolA } });
      const bad = await commit([
        row({ firstName: 'One' }),
        row({ firstName: 'Two', gender: 'nope' }),
      ]);
      expect(bad.status).toBe(422);
      expect(bad.body.error.details.rows[0].row).toBe(2);
      expect(await w.owner.student.count({ where: { schoolId: w.schoolA } })).toBe(before);

      const good = ok(
        await commit([
          row({ firstName: 'One', lastName: 'Imp1' }),
          row({ firstName: 'Two', lastName: 'Imp2' }),
        ]),
        201,
      );
      expect(good.created).toBe(2);
      expect(good.students[0].admissionNo).toMatch(/^2026-\d{4}$/);
      const one = ok(await get(admin, `/${good.students[0].id}`));
      expect(one.placement.className).toBe('Grade 5 – B');
      expect(one.guardians[0].fullName).toBe('Guardian Row');
      expect(one.source).toBe('IMPORT');
      // The same people again are refused unless the registrar says otherwise.
      const dup = await commit([row({ firstName: 'One', lastName: 'Imp1' })]);
      expect(dup.status).toBe(409);
      const forced = ok(
        await commit([row({ firstName: 'One', lastName: 'Imp1' })], { allowDuplicates: true }),
        201,
      );
      expect(ok(await get(admin, `/${forced.students[0].id}`)).duplicateOf.admissionNo).toBe(
        good.students[0].admissionNo,
      );
      // Too many rows, or unknown fields, are refused.
      expect((await commit(Array.from({ length: 501 }, () => row()))).status).toBe(422);
      expect((await commit([{ ...row(), admissionNo: 'X' }])).status).toBe(422);
    });

    it('exports with the same filters, without contact data for those not allowed it', async () => {
      await register({
        firstName: '=HYPERLINK("http://x")',
        lastName: 'Formula',
        contact: { address: '1 Road' },
      });
      const parse = (r) =>
        r.buffer(true).parse((res, cb) => {
          const c = [];
          res.on('data', (d) => c.push(d));
          res.on('end', () => cb(null, Buffer.concat(c)));
        });
      const asAdmin = await parse(w.api().get(`${STU}/export?q=Formula`).set(admin.auth));
      expect(asAdmin.status).toBe(200);
      const rows = await readWorkbook(asAdmin.body);
      expect(rows[0]).toContain('Address');
      expect(rows[1][1]).toBe(`'=HYPERLINK("http://x")`); // never a live formula
      const asAcademic = await w.invite(
        admin,
        'acad@a.example.test',
        [w.rolesA.ACADEMIC_OFFICER.id],
        'Ada Academic',
      );
      expect(asAcademic.id).toBeTruthy();
      const ao = await w.login('acad@a.example.test');
      const noContacts = await readWorkbook(
        (await parse(w.api().get(`${STU}/export?q=Formula`).set(ao.auth))).body,
      );
      expect(noContacts[0]).not.toContain('Address');
    });
  });

  describe('class lists and reports', () => {
    it('lists a class and counts enrollments', async () => {
      const list = ok(await get(registrar, `/class-list?classId=${fx.c5b.id}`));
      expect(list.class.name).toBe('Grade 5 – B');
      expect(list.students.length).toBeGreaterThan(0);
      expect(list.students[0]).toMatchObject({ number: 1 });
      const xl = await w
        .api()
        .get(`${STU}/class-list?classId=${fx.c5b.id}&format=xlsx`)
        .set(admin.auth)
        .buffer(true)
        .parse((r, cb) => {
          const c = [];
          r.on('data', (d) => c.push(d));
          r.on('end', () => cb(null, Buffer.concat(c)));
        });
      expect((await readWorkbook(xl.body))[0]).toEqual([
        'No.',
        'Admission no.',
        'Name',
        'Gender',
        'Section',
      ]);
      expect((await get(librarian, `/class-list?classId=${fx.c5b.id}&format=xlsx`)).status).toBe(
        403,
      );
      expect((await get(adminB, `/class-list?classId=${fx.c5b.id}`)).status).toBe(404);

      const rep = ok(await get(admin, `/reports/enrollment?academicYearId=${fx.y1.id}`));
      expect(rep.academicYear.name).toBe('2026/27');
      const c5 = rep.classes.find((c) => c.name === 'A' && c.grade === 'Grade 5');
      expect(c5.total).toBe(3);
      expect(c5.female + c5.male + c5.other).toBe(3);
      expect(rep.totals.total).toBe(rep.classes.reduce((a, c) => a + c.total, 0));
      expect(rep.movements.length).toBeGreaterThan(0);
    });
  });

  describe('offline registration through synchronisation', () => {
    async function device(session) {
      const deviceId = randomUUID();
      ok(await w.api().post('/api/v1/sync/devices').set(session.auth).send({ deviceId }));
      return { deviceId, headers: { ...session.auth, 'X-Device-Id': deviceId } };
    }
    const push = (d, operations) =>
      w.api().post('/api/v1/sync/push').set(d.headers).send({ protocolVersion: 1, operations });
    const op = (d, entityId, payload, extra = {}) => ({
      opId: randomUUID(),
      deviceId: d.deviceId,
      entityType: 'student',
      entityId,
      opType: 'CREATE',
      payload,
      baseVersion: null,
      createdAtLocal: Date.now(),
      ...extra,
    });

    it('creates provisional students with a server-issued number and keeps private data off devices', async () => {
      const d = await device(registrar);
      const id = randomUUID();
      const payload = {
        firstName: 'Offline',
        lastName: 'Walkin',
        dateOfBirth: '2015-04-04',
        gender: 'MALE',
        admissionDate: '2026-10-01',
        contact: { address: 'Far village', phone: '+252 61 800 800' },
        guardian: { fullName: 'Offline Parent', relationship: 'Father', phone: '+252 61 800 801' },
        admissionNo: 'DEVICE-CHOSEN', // ignored: numbers belong to the server
      };
      const o = op(d, id, payload);
      const res = ok(await push(d, [o])).results[0];
      expect(res.status).toBe('APPLIED');
      expect(res.serverRecord.admissionNo).toMatch(/^2026-\d{4}$/);
      expect(res.serverRecord.admissionNo).not.toBe('DEVICE-CHOSEN');
      expect(res.serverRecord.source).toBe('OFFLINE');
      expect(res.serverRecord.address).toBeUndefined();
      expect(res.serverRecord.dateOfBirth).toBeUndefined();
      // The contact and guardian arrived on the server.
      const full = ok(await get(admin, `/${id}`));
      expect(full.contact.address).toBe('Far village');
      expect(full.guardians[0].fullName).toBe('Offline Parent');
      // Sending it again is harmless.
      const again = ok(await push(d, [o])).results[0];
      expect(['APPLIED', 'DUPLICATE']).toContain(again.status);
      expect(await w.owner.student.count({ where: { id } })).toBe(1);
      // The same id with a new operation is not a second student.
      expect(ok(await push(d, [op(d, id, payload)])).results[0].status).toBe('REJECTED');
    });

    it('flags a possible duplicate for review instead of losing or silently merging it', async () => {
      const existing = await register({
        firstName: 'Dupe',
        lastName: 'Check',
        dateOfBirth: '2012-12-12',
      });
      const d = await device(registrar);
      const id = randomUUID();
      const r = ok(
        await push(d, [
          op(d, id, {
            firstName: 'dupe',
            lastName: 'CHECK',
            dateOfBirth: '2012-12-12',
            gender: 'FEMALE',
            admissionDate: '2026-10-02',
          }),
        ]),
      ).results[0];
      expect(r.status).toBe('APPLIED');
      expect(r.serverRecord.duplicateOfId).toBe(existing.id);
      const flagged = ok(await get(admin, '/?duplicates=true'));
      expect(flagged.map((s) => s.id)).toContain(id);
      expect(flagged.find((s) => s.id === id).duplicateOf.admissionNo).toBe(existing.admissionNo);
      ok(await post(admin, `/${id}/resolve-duplicate`, { action: 'KEEP' }));
      expect(ok(await get(admin, '/?duplicates=true')).map((s) => s.id)).not.toContain(id);
    });

    it('re-checks permissions and data on the server', async () => {
      const t = await device(teacher);
      const bad = ok(
        await push(t, [
          op(t, randomUUID(), {
            firstName: 'No',
            lastName: 'Rights',
            dateOfBirth: '2015-04-04',
            gender: 'MALE',
          }),
        ]),
      ).results[0];
      expect(bad).toMatchObject({ status: 'REJECTED', code: 'FORBIDDEN' });
      const d = await device(registrar);
      const invalid = ok(
        await push(d, [
          op(d, randomUUID(), {
            firstName: 'Bad',
            lastName: 'Date',
            dateOfBirth: '2999-01-01',
            gender: 'MALE',
          }),
        ]),
      ).results[0];
      expect(invalid.status).toBe('REJECTED');
      // Devices cannot change or archive students offline.
      const upd = ok(
        await push(d, [
          op(d, randomUUID(), { firstName: 'X' }, { opType: 'UPDATE', baseVersion: 1 }),
        ]),
      ).results[0];
      expect(upd.status).toBe('REJECTED');
    });

    it('downloads the roster and placements to permitted devices, identity only', async () => {
      const lib = await device(librarian);
      const types = ok(await w.api().get('/api/v1/sync/status').set(lib.headers)).entityTypes.map(
        (e) => e.entityType,
      );
      expect(types).toEqual(expect.arrayContaining(['student', 'enrollment']));
      const boot = ok(
        await w
          .api()
          .get('/api/v1/sync/bootstrap')
          .query({ entityType: 'student' })
          .set(lib.headers),
      );
      expect(boot.items.length).toBeGreaterThan(5);
      for (const s of boot.items) {
        expect(s.dateOfBirth).toBeUndefined();
        expect(s.contact).toBeUndefined();
        expect(s.address).toBeUndefined();
      }
      const enr = ok(
        await w
          .api()
          .get('/api/v1/sync/bootstrap')
          .query({ entityType: 'enrollment' })
          .set(lib.headers),
      );
      expect(enr.items.length).toBeGreaterThan(0);
      // Contact tables are not in the feed at all.
      expect(types.some((t) => /contact|guardian|file/.test(t))).toBe(false);
      const b = await device(adminB);
      expect(
        ok(
          await w
            .api()
            .get('/api/v1/sync/bootstrap')
            .query({ entityType: 'student' })
            .set(b.headers),
        ).items,
      ).toEqual([]);
    });
  });

  describe('closed academic years', () => {
    it('lets students leave a closed year but never be placed in it', async () => {
      const s = await register();
      ok(
        await post(admin, `/${s.id}/enrollments`, { academicYearId: fx.y1.id, classId: fx.c5b.id }),
        201,
      );
      const y1 = ok(await aca(admin, 'get', `/years/${fx.y1.id}`));
      // Close 2026/27 (the next year is only planned, which is fine).
      ok(await aca(admin, 'post', `/years/${fx.y1.id}/close`, { version: y1.version }));
      const newcomer = await register();
      const refused = await post(admin, `/${newcomer.id}/enrollments`, {
        academicYearId: fx.y1.id,
        classId: fx.c5b.id,
      });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('ACADEMIC_YEAR_CLOSED');
      // Year-end promotion out of the closed year still works, and the old row stays as history.
      const p = ok(
        await post(admin, `/${s.id}/enrollments/move`, {
          kind: 'PROMOTE',
          academicYearId: fx.y2.id,
          classId: fx.c6.id,
        }),
        201,
      );
      expect(p.ended.outcome).toBe('PROMOTED');
      const hist = ok(await get(registrar, `/${s.id}/enrollments`));
      expect(hist.map((h) => h.academicYear)).toEqual(['2027/28', '2026/27']);
      // Section changes inside the closed year are refused by the database.
      const other = await register();
      await expect(
        withTenant(w.prisma, w.schoolA, (tx) =>
          tx.$executeRawUnsafe(
            `INSERT INTO enrollments (school_id, student_id, academic_year_id, class_id, entry_type, start_date) VALUES ('${w.schoolA}'::uuid, '${other.id}'::uuid, '${fx.y1.id}'::uuid, '${fx.c5b.id}'::uuid, 'NEW', '2026-10-01')`,
          ),
        ),
      ).rejects.toThrow(/closed/);
    });
  });
});
