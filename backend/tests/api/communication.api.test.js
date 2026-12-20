import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/database/tenant.js';
import { MAX_ATTEMPTS, processSchool } from '../../src/modules/communication/worker.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const iso = (d) => d.toISOString().slice(0, 10);
const dayOffset = (n) => iso(new Date(Date.now() + n * 86_400_000));

/**
 * One class with two pupils. P0 has a login and a parent with a login; P1 has a guardian without a
 * login who prefers SMS. The teacher is class teacher of class A only.
 */
describe('announcements and notifications', () => {
  let w;
  let admin;
  let teacher;
  let parent;
  let pupil;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${API}${path}`).set(s.auth).send(body);
  const announce = (s, over = {}) =>
    post(s, '/communication/announcements', {
      title: 'Notice',
      body: 'Please read',
      audience: 'EVERYONE',
      ...over,
    });
  const inbox = async (s) => ok(await get(s, '/communication/notifications'));
  const titles = async (s) => (await inbox(s)).items.map((n) => n.subject);
  const listed = async (s) => ok(await get(s, '/communication/announcements')).map((a) => a.title);
  const asSchool = (fn) => withTenant(w.prisma, w.schoolA, fn);
  const rows = (where) => asSchool((tx) => tx.notification.findMany({ where }));

  const sentMail = [];
  let mailDown = false;
  const mailer = {
    async send(message) {
      if (mailDown) throw new Error('mail server unavailable');
      sentMail.push(message);
    },
  };
  const work = async (now) => {
    let total;
    // The queue is drained in batches of 25.
    do {
      total = await processSchool({ prisma: w.prisma, mailer }, w.schoolA, now);
    } while (total.sent === 25);
    return total;
  };

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    teacher = await w.login('teacher@a.example.test');
    const teacherMember = ok(await get(admin, '/users?pageSize=50')).find(
      (u) => u.email === 'teacher@a.example.test',
    );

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
    const klass = (name, extra = {}) =>
      mk('/classes', { academicYearId: fx.year.id, gradeLevelId: grade.id, name, ...extra });
    fx.a = await klass('A', { classTeacherId: teacherMember.id });
    fx.b = await klass('B');

    fx.students = [];
    fx.enrollments = [];
    for (let n = 0; n < 2; n += 1) {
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
          classId: fx.a.id,
          date: dayOffset(-100),
        }),
        201,
      );
      fx.students.push(s.id);
      fx.enrollments.push(e.id);
    }

    const pupilMember = await w.invite(
      admin,
      'pupil@a.example.test',
      [w.rolesA.STUDENT.id],
      'Pupil Zero',
    );
    ok(
      await post(admin, `/students/${fx.students[0]}/account`, {
        mode: 'link',
        membershipId: pupilMember.id,
      }),
    );
    pupil = await w.login('pupil@a.example.test');

    const parentMember = await w.invite(
      admin,
      'parent@a.example.test',
      [w.rolesA.PARENT.id],
      'Pat Parent',
    );
    const link = async (body, studentId, account) => {
      const g = ok(await post(admin, '/guardians', body), 201);
      if (account) {
        ok(
          await post(admin, `/guardians/${g.id}/account`, {
            mode: 'link',
            membershipId: account.id,
          }),
        );
      }
      ok(
        await post(admin, `/guardians/${g.id}/children`, { studentId, relationship: 'Mother' }),
        201,
      );
      ok(await post(admin, `/guardians/${g.id}/children/${studentId}/verify`));
    };
    await link({ fullName: 'Pat Parent' }, fx.students[0], parentMember);
    await link(
      { fullName: 'Sam Sms', phone: '+252 61 000 0001', preferredChannel: 'SMS' },
      fx.students[1],
    );
    parent = await w.login('parent@a.example.test');
  });

  afterAll(() => w?.close());

  describe('announcements', () => {
    it('lets managers write to anyone and teachers only to their own class', async () => {
      expect((await announce(parent)).status).toBe(403);
      expect((await announce(pupil)).status).toBe(403);
      expect((await announce(teacher)).status).toBe(403);
      expect((await announce(teacher, { audience: 'CLASS', classId: fx.b.id })).status).toBe(403);
      ok(await announce(teacher, { title: 'Class A', audience: 'CLASS', classId: fx.a.id }), 201);
      expect((await announce(admin, { audience: 'CLASS' })).status).toBe(422);
    });

    it('reaches and shows only the chosen audience', async () => {
      ok(await announce(admin, { title: 'Staff only', audience: 'STAFF' }), 201);
      ok(await announce(admin, { title: 'For parents', audience: 'PARENTS' }), 201);
      ok(await announce(admin, { title: 'For students', audience: 'STUDENTS' }), 201);
      ok(await announce(admin, { title: 'Class B', audience: 'CLASS', classId: fx.b.id }), 201);

      expect(await listed(parent)).toEqual(expect.arrayContaining(['Class A', 'For parents']));
      for (const hidden of ['Staff only', 'For students', 'Class B']) {
        expect(await listed(parent), hidden).not.toContain(hidden);
        expect(await titles(parent), hidden).not.toContain(hidden);
      }
      expect(await titles(parent)).toEqual(expect.arrayContaining(['Class A', 'For parents']));
      expect(await titles(pupil)).toContain('For students');
      expect(await titles(pupil)).not.toContain('For parents');
      expect(await titles(teacher)).toContain('Staff only');
      expect(await titles(teacher)).not.toContain('For parents');
    });

    it('keeps drafts private and publishes a scheduled one only when due', async () => {
      const draft = ok(await announce(admin, { title: 'Draft', draft: true }), 201);
      expect(draft.status).toBe('DRAFT');
      const at = new Date(Date.now() + 3600_000).toISOString();
      const later = ok(await announce(admin, { title: 'Later', publishAt: at }), 201);
      expect(later.status).toBe('SCHEDULED');
      expect(await listed(parent)).not.toContain('Draft');
      expect(await listed(parent)).not.toContain('Later');

      expect((await work()).published).toBe(0);
      expect((await work(new Date(Date.now() + 2 * 3600_000))).published).toBe(1);
      expect(await titles(parent)).toContain('Later');
      expect((await work(new Date(Date.now() + 3 * 3600_000))).published).toBe(0);
    });

    it('can be withdrawn by its author or a manager, leaving inboxes and the queue', async () => {
      const a = ok(await announce(admin, { title: 'Mistake' }), 201);
      const stale = { version: a.version + 1 };
      expect(
        (await post(admin, `/communication/announcements/${a.id}/withdraw`, stale)).status,
      ).toBe(409);
      const url = `/communication/announcements/${a.id}/withdraw`;
      expect((await post(teacher, url, { version: a.version })).status).toBe(404);
      ok(await post(admin, url, { version: a.version }));
      expect(await titles(parent)).not.toContain('Mistake');
      expect(await listed(parent)).not.toContain('Mistake');
      const left = await rows({ sourceId: a.id, status: { in: ['QUEUED', 'DELIVERED'] } });
      expect(left).toEqual([]);
    });
  });

  describe('delivery, retries and honesty about status', () => {
    it('queues e-mail, then records it as sent, never as delivered', async () => {
      await work();
      const a = ok(await announce(admin, { title: 'Queued' }), 201);
      const before = await rows({
        sourceId: a.id,
        channel: 'EMAIL',
        recipientEmail: 'parent@a.example.test',
      });
      expect(before.map((n) => n.status)).toEqual(['QUEUED']);
      await work();
      const after = await rows({
        sourceId: a.id,
        channel: 'EMAIL',
        recipientEmail: 'parent@a.example.test',
      });
      expect(after.map((n) => [n.status, n.attempts])).toEqual([['SENT', 1]]);
      expect(
        sentMail.filter((m) => m.subject === 'Queued' && m.to === 'parent@a.example.test'),
      ).toHaveLength(1);
      await work();
      expect(
        sentMail.filter((m) => m.subject === 'Queued' && m.to === 'parent@a.example.test'),
      ).toHaveLength(1);
    });

    it('records an SMS guardian as skipped, not as sent', async () => {
      const sms = await rows({ channel: 'SMS' });
      expect(sms.length).toBeGreaterThan(0);
      expect(new Set(sms.map((n) => n.status))).toEqual(new Set(['SKIPPED']));
      expect(sms[0].lastError).toMatch(/No SMS provider/);
    });

    it('retries with a growing pause, fails after the limit and can be retried by hand', async () => {
      await work();
      const a = ok(await announce(admin, { title: 'Outage', audience: 'PARENTS' }), 201);
      const one = async () =>
        (
          await rows({ sourceId: a.id, channel: 'EMAIL', recipientEmail: 'parent@a.example.test' })
        )[0];
      mailDown = true;
      let now = new Date();
      await work(now);
      let row = await one();
      expect([row.status, row.attempts]).toEqual(['QUEUED', 1]);
      // Not due yet: nothing happens.
      await work(now);
      expect((await one()).attempts).toBe(1);
      for (let i = 1; i < MAX_ATTEMPTS; i += 1) {
        now = new Date((await one()).nextAttemptAt.getTime() + 1000);
        await work(now);
      }
      row = await one();
      expect([row.status, row.attempts]).toEqual(['FAILED', MAX_ATTEMPTS]);

      expect((await get(teacher, '/communication/deliveries')).status).toBe(403);
      const view = ok(await get(admin, '/communication/deliveries?status=FAILED'));
      expect(view.items.map((n) => n.id)).toContain(row.id);
      mailDown = false;
      ok(await post(admin, `/communication/deliveries/${row.id}/retry`));
      await work();
      expect((await one()).status).toBe('SENT');
      expect((await post(admin, `/communication/deliveries/${row.id}/retry`)).status).toBe(422);
    });

    it('takes over a message left half-sent by a crashed worker', async () => {
      await work();
      const a = ok(await announce(admin, { title: 'Crash', audience: 'PARENTS' }), 201);
      await asSchool((tx) =>
        tx.notification.updateMany({
          where: { sourceId: a.id, status: 'QUEUED' },
          data: { status: 'SENDING', lockedUntil: new Date(Date.now() + 60_000) },
        }),
      );
      expect((await work()).sent).toBe(0);
      expect((await work(new Date(Date.now() + 120_000))).sent).toBeGreaterThan(0);
    });
  });

  describe('preferences, templates and the inbox', () => {
    it('honours each person’s choice per category and channel', async () => {
      ok(
        await put(parent, '/communication/preferences', {
          preferences: [{ category: 'ANNOUNCEMENT', inApp: false, email: false }],
        }),
      );
      const a = ok(await announce(admin, { title: 'Muted', audience: 'PARENTS' }), 201);
      expect(await rows({ sourceId: a.id, recipientName: 'Pat Parent' })).toEqual([]);
      // Still readable on the announcements page.
      expect(await listed(parent)).toContain('Muted');
      ok(
        await put(parent, '/communication/preferences', {
          preferences: [{ category: 'ANNOUNCEMENT', inApp: true, email: true }],
        }),
      );
    });

    it('marks only one’s own messages as read', async () => {
      const mine = (await inbox(parent)).items[0];
      expect((await post(pupil, `/communication/notifications/${mine.id}/read`)).status).toBe(404);
      ok(await post(parent, `/communication/notifications/${mine.id}/read`));
      ok(await post(parent, '/communication/notifications/read-all'));
      expect((await inbox(parent)).unread).toBe(0);
    });

    it('uses the school’s wording and replaces only known placeholders', async () => {
      expect((await get(teacher, '/communication/templates')).status).toBe(403);
      ok(
        await put(admin, '/communication/templates/calendar.event', {
          subject: 'School diary: {{title}} {{unknown}}',
          body: '{{change}} – {{title}} ({{date}})',
          version: 0,
        }),
      );
      ok(
        await post(admin, '/calendar/events', {
          type: 'HOLIDAY',
          title: 'Sports day',
          startDate: dayOffset(5),
          endDate: dayOffset(5),
          audience: 'EVERYONE',
        }),
        201,
      );
      expect(await titles(parent)).toContain('School diary: Sports day {{unknown}}');
    });

    it('does not tell families about staff-only events', async () => {
      ok(
        await post(admin, '/calendar/events', {
          type: 'SCHOOL_MEETING',
          title: 'Staff meeting',
          startDate: dayOffset(6),
          endDate: dayOffset(6),
          audience: 'STAFF',
        }),
        201,
      );
      expect((await titles(parent)).join()).not.toMatch(/Staff meeting/);
      expect((await titles(teacher)).join()).toMatch(/Staff meeting/);
    });
  });

  describe('events from other modules', () => {
    it('tells the parent about an absence once', async () => {
      const date = dayOffset(-1);
      ok(
        await post(admin, `/attendance/classes/${fx.a.id}`, {
          date,
          session: 0,
          entries: [{ enrollmentId: fx.enrollments[0], status: 'ABSENT' }],
        }),
      );
      ok(await post(admin, '/attendance/notifications', { date }));
      ok(await post(admin, '/attendance/notifications', { date }));
      const got = (await titles(parent)).filter((t) => t.startsWith('Attendance:'));
      expect(got).toEqual([`Attendance: Pupil0 Last0 on ${date}`]);
    });

    it('confirms a payment to the family and reminds about overdue fees once a day', async () => {
      const setup = ok(await get(admin, '/finance/setup'));
      const cash = setup.methods.find((m) => m.code === 'CASH').id;
      const category = ok(
        await post(admin, '/finance/categories', { name: 'Tuition', kind: 'TUITION' }),
        201,
      );
      ok(
        await post(admin, '/finance/invoices', {
          studentId: fx.students[0],
          academicYearId: fx.year.id,
          dueDate: dayOffset(0),
          lines: [{ feeCategoryId: category.id, amount: '50', description: 'Tuition' }],
        }),
        201,
      );
      // Not overdue yet.
      expect(ok(await post(admin, '/communication/triggers/fee-reminders')).invoices).toBe(0);
      // Time cannot be moved for one request, so the owner backdates the invoice past the
      // triggers that (rightly) forbid the application from doing it.
      await w.owner.$transaction([
        w.owner.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'"),
        w.owner.$executeRawUnsafe(
          'UPDATE invoices SET issue_date = CURRENT_DATE - 3, due_date = CURRENT_DATE - 2',
        ),
      ]);
      const first = ok(await post(admin, '/communication/triggers/fee-reminders'));
      expect(first.invoices).toBe(1);
      expect(first.messages).toBeGreaterThan(0);
      expect(ok(await post(admin, '/communication/triggers/fee-reminders')).messages).toBe(0);

      ok(
        await w
          .api()
          .post(`${API}/finance/payments`)
          .set(admin.auth)
          .set('Idempotency-Key', randomUUID())
          .send({ studentId: fx.students[0], methodId: cash, amount: '20', paidOn: dayOffset(0) }),
        201,
      );
      const got = await titles(parent);
      expect(got.some((t) => t.startsWith('Payment received: '))).toBe(true);
      expect(got).toContain('Fees outstanding for Pupil0 Last0');
    });
  });

  describe('offline queue', () => {
    const device = async (session) => {
      const deviceId = randomUUID();
      ok(await w.api().post(`${API}/sync/devices`).set(session.auth).send({ deviceId }));
      return { deviceId, headers: { ...session.auth, 'X-Device-Id': deviceId } };
    };
    const queued = (d, payload, entityId = randomUUID()) => ({
      opId: randomUUID(),
      deviceId: d.deviceId,
      entityType: 'announcement.request',
      entityId,
      opType: 'CREATE',
      payload,
      baseVersion: null,
      createdAtLocal: Date.now(),
    });
    const push = async (d, operation) =>
      ok(
        await w
          .api()
          .post(`${API}/sync/push`)
          .set(d.headers)
          .send({ protocolVersion: 1, operations: [operation] }),
      ).results[0];

    it('publishes once when it arrives, under the same rules as online', async () => {
      const d = await device(teacher);
      const operation = queued(d, {
        title: 'Written offline',
        body: 'Bring a hat',
        audience: 'CLASS',
        classId: fx.a.id,
      });
      expect((await push(d, operation)).status).toBe('APPLIED');
      expect((await push(d, operation)).status).toBe('DUPLICATE');
      const mine = (await titles(parent)).filter((t) => t === 'Written offline');
      expect(mine).toHaveLength(1);

      const other = queued(d, { title: 'Nope', body: 'x', audience: 'EVERYONE' });
      expect((await push(d, other)).status).not.toBe('APPLIED');
      expect(await listed(parent)).not.toContain('Nope');
    });
  });

  describe('school isolation', () => {
    it('another school sees and reaches nothing of this one', async () => {
      const adminB = w.adminB;
      expect(await listed(adminB)).toEqual([]);
      expect(ok(await get(adminB, '/communication/deliveries')).items).toEqual([]);
      const any = (await rows({ channel: 'EMAIL' }))[0];
      expect((await post(adminB, `/communication/deliveries/${any.id}/retry`)).status).toBe(422);
      const theirs = await withTenant(w.prisma, w.schoolB, (tx) => tx.notification.count());
      expect(theirs).toBe(0);
    });
  });
});
