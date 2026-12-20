import { ERROR_CODES, attendanceId, attendanceRate } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { enqueue, studentRecipients } from '../communication/notify.js';
import { canSeeStudent, studentScope } from '../access/studentScope.js';
import { mapDbError } from '../academics/academics.service.js';
import { record, ruleViolation } from '../students/core.js';
import { fullName } from '../students/present.js';
import { buildWorkbook, safeText } from '../students/xlsx.js';
import {
  assertClass,
  changeRecord,
  createRecord,
  dayString,
  loadSettings,
  lockRecord,
  markingContext,
  presentRecord,
  presentSettings,
  schoolNow,
  toDate,
} from './core.js';

const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload and try again.',
  );

const LEFT = ['RESIGNED', 'TERMINATED', 'RETIRED'];

/** Adds up grouped rows [{ <key>, status, _count }] into Map(key → { STATUS: n }). */
function tally(groups, keyOf) {
  const out = new Map();
  for (const g of groups) {
    const key = keyOf(g);
    if (!out.has(key)) out.set(key, {});
    const counts = out.get(key);
    counts[g.status] = (counts[g.status] ?? 0) + g._count._all;
  }
  return out;
}
const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

const loadClass = async (tx, schoolId, classId) => {
  const c = await tx.schoolClass.findFirst({
    where: { schoolId, id: classId },
    include: { gradeLevel: true },
  });
  if (!c) throw notFound('Class');
  return { id: c.id, name: `${c.gradeLevel.name} – ${c.name}` };
};

/** Enrollments of a class that were running on a date, with the student's name. */
const enrolledOn = (tx, schoolId, classId, date) =>
  tx.enrollment.findMany({
    where: {
      schoolId,
      classId,
      startDate: { lte: toDate(date) },
      OR: [{ endDate: null }, { endDate: { gte: toDate(date) } }],
      student: { archivedAt: null },
    },
    include: { student: true },
    orderBy: [{ student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
  });

const presentStaffDay = (staff, r) => ({
  staffId: staff.id,
  employeeNo: staff.employeeNo,
  fullName: fullName(staff),
  record: r
    ? {
        date: dayString(r.date),
        status: r.status,
        checkIn: r.checkIn,
        checkOut: r.checkOut,
        remark: r.remark,
      }
    : null,
});

export function createAttendanceService({ mailer }) {
  const run = (req, fn) =>
    req.tenant(fn).catch((err) => {
      throw mapDbError(err, 'Attendance for this day was just recorded by someone else');
    });
  const ctxOf = (req) => ({ schoolId: req.auth.schoolId, audit: req.audit });

  // ── Settings ─────────────────────────────────────────────────────────────────────────────
  const getSettings = (req) =>
    run(req, async (tx) => presentSettings(await loadSettings(tx, req.auth.schoolId)));

  const saveSettings = (req, { version, ...data }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const current = await tx.attendanceSettings.findUnique({ where: { schoolId } });
      if ((current?.version ?? 0) !== version) throw versionConflict();
      const row = current
        ? await tx.attendanceSettings.update({
            where: { schoolId },
            data: { ...data, updatedById: userId },
          })
        : await tx.attendanceSettings.create({
            data: { ...data, schoolId, updatedById: userId },
          });
      await record(tx, ctxOf(req), 'attendance.settings.updated', 'attendance_settings', row, {
        before: current && presentSettings(current),
        after: presentSettings(row),
      });
      return presentSettings(row);
    });

  // ── Class register ───────────────────────────────────────────────────────────────────────
  async function registerOf(tx, req, classId, { date, session }) {
    const { schoolId } = req.auth;
    assertClass(await studentScope(tx, req.auth), classId);
    const klass = await loadClass(tx, schoolId, classId);
    const enrollments = await enrolledOn(tx, schoolId, classId, date);
    const records = await tx.studentAttendance.findMany({
      where: { schoolId, classId, date: toDate(date), session },
    });
    const byEnrollment = new Map(records.map((r) => [r.enrollmentId, r]));
    return {
      class: klass,
      date,
      session,
      entries: enrollments.map((e) => {
        const r = byEnrollment.get(e.id);
        return {
          enrollmentId: e.id,
          studentId: e.studentId,
          admissionNo: e.student.admissionNo,
          fullName: fullName(e.student),
          record: r ? presentRecord(r) : null,
        };
      }),
    };
  }
  const register = (req, classId, query) => run(req, (tx) => registerOf(tx, req, classId, query));

  /** Bulk marking: all entries are saved, or none. */
  const mark = (req, classId, { date, session, entries }) =>
    run(req, async (tx) => {
      const ctx = await markingContext(tx, req.auth, req.audit);
      assertClass(ctx.scope, classId);
      await loadClass(tx, req.auth.schoolId, classId);
      const inClass = new Set(
        (await enrolledOn(tx, req.auth.schoolId, classId, date)).map((e) => e.id),
      );
      for (const entry of entries) {
        if (!inClass.has(entry.enrollmentId)) {
          throw ruleViolation('A listed student was not in this class on that date');
        }
        const id = attendanceId(entry.enrollmentId, date, session);
        await lockRecord(tx, id);
        const current = await tx.studentAttendance.findFirst({
          where: { schoolId: req.auth.schoolId, id },
        });
        if (!current) {
          await createRecord(tx, ctx, { ...entry, date, session });
        } else {
          if (entry.version && entry.version !== current.version) throw versionConflict();
          await changeRecord(tx, ctx, current, entry);
        }
      }
      return registerOf(tx, req, classId, { date, session });
    });

  const approve = (req, classId, { date, session }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      assertClass(await studentScope(tx, req.auth), classId);
      const settings = await loadSettings(tx, schoolId);
      if (!settings.approvalRequired) {
        throw ruleViolation('Attendance approval is not switched on for this school');
      }
      const { count } = await tx.studentAttendance.updateMany({
        where: { schoolId, classId, date: toDate(date), session, approvedAt: null },
        data: { approvedAt: new Date(), approvedById: userId, updatedById: userId },
      });
      if (count) {
        await record(
          tx,
          ctxOf(req),
          'attendance.approved',
          'class',
          { id: classId },
          {
            metadata: { date, session, count },
          },
        );
      }
      return { approved: count };
    });

  /** Who marked and corrected one record, oldest first. */
  const history = (req, id) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const row = await tx.studentAttendance.findFirst({ where: { schoolId, id } });
      if (!row) throw notFound('Attendance record');
      assertClass(await studentScope(tx, req.auth), row.classId);
      const entries = await tx.auditLog.findMany({
        where: { schoolId, entityType: 'student_attendance', entityId: id },
        orderBy: { occurredAt: 'asc' },
      });
      const users = await tx.schoolMembership.findMany({
        where: { schoolId, userId: { in: entries.map((e) => e.userId).filter(Boolean) } },
        select: { userId: true, user: { select: { fullName: true } } },
      });
      const names = new Map(users.map((u) => [u.userId, u.user.fullName]));
      return entries.map((e) => ({
        action: e.action,
        before: e.before,
        after: e.after,
        by: names.get(e.userId) ?? null,
        at: e.occurredAt.toISOString(),
      }));
    });

  // ── One student ──────────────────────────────────────────────────────────────────────────
  const studentHistory = (req, studentId, { from, to }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      if (!(await canSeeStudent(tx, req.auth, studentId))) throw notFound('Student');
      const internal =
        req.auth.permissions.has('attendance.mark') ||
        req.auth.permissions.has('students.read.all');
      const settings = await loadSettings(tx, schoolId);
      const rows = await tx.studentAttendance.findMany({
        where: { schoolId, studentId, date: { gte: toDate(from), lte: toDate(to) } },
        orderBy: [{ date: 'desc' }, { session: 'asc' }],
      });
      const counts = {};
      for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
      return {
        from,
        to,
        counts,
        rate: attendanceRate(counts, settings),
        // A teacher's remark is internal: a family (no marking or whole-school access) never sees it.
        records: rows.map((r) => {
          const out = presentRecord(r);
          if (!internal) delete out.remark;
          return out;
        }),
      };
    });

  // ── Reports ──────────────────────────────────────────────────────────────────────────────
  /**
   * Daily, weekly and monthly reports are this summary over the chosen dates; a class report adds
   * `classId`. Without `attendance.review` a user may only report on a class they teach.
   */
  const summary = (req, { from, to, classId }) =>
    run(req, async (tx) => {
      const { schoolId, permissions } = req.auth;
      if (classId) assertClass(await studentScope(tx, req.auth), classId);
      else if (!permissions.has('attendance.review')) {
        throw new ApiError(403, ERROR_CODES.FORBIDDEN, 'Choose one of your classes');
      }
      const settings = await loadSettings(tx, schoolId);
      const where = {
        schoolId,
        date: { gte: toDate(from), lte: toDate(to) },
        ...(classId && { classId }),
      };
      const group = (by) =>
        tx.studentAttendance.groupBy({ by: [...by, 'status'], where, _count: { _all: true } });
      const [perStudent, perDate, awaitingApproval] = await Promise.all([
        group(['studentId']),
        group(['date']),
        settings.approvalRequired
          ? tx.studentAttendance.count({ where: { ...where, approvedAt: null } })
          : 0,
      ]);
      const byStudent = tally(perStudent, (g) => g.studentId);
      const students = await tx.student.findMany({
        where: { schoolId, id: { in: [...byStudent.keys()] } },
        include: {
          enrollments: {
            where: { endDate: null },
            include: { class: { include: { gradeLevel: true } } },
          },
        },
      });
      const rows = students
        .map((s) => {
          const counts = byStudent.get(s.id);
          const rate = attendanceRate(counts, settings);
          const c = s.enrollments[0]?.class;
          return {
            studentId: s.id,
            admissionNo: s.admissionNo,
            fullName: fullName(s),
            className: c ? `${c.gradeLevel.name} – ${c.name}` : null,
            counts,
            rate,
            belowThreshold: rate !== null && rate < settings.lowThreshold,
          };
        })
        .sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101) || a.fullName.localeCompare(b.fullName));
      const days = [...tally(perDate, (g) => dayString(g.date))]
        .map(([date, counts]) => ({ date, counts, rate: attendanceRate(counts, settings) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      const totals = {};
      for (const d of days) {
        for (const [k, v] of Object.entries(d.counts)) totals[k] = (totals[k] ?? 0) + v;
      }
      return {
        from,
        to,
        rules: presentSettings(settings),
        marked: sum(totals),
        totals,
        rate: attendanceRate(totals, settings),
        awaitingApproval,
        days,
        students: rows,
      };
    });

  async function summaryWorkbook(req, query) {
    const data = await summary(req, query);
    const cells = (c) => ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].map((k) => c[k] ?? 0);
    const heads = ['Present', 'Absent', 'Late', 'Excused', 'Attendance %'];
    return buildWorkbook([
      {
        name: 'Students',
        widths: [14, 30, 18, 10, 10, 10, 10, 14],
        rows: [
          ['Admission no.', 'Name', 'Class', ...heads],
          ...data.students.map((s) => [
            safeText(s.admissionNo ?? ''),
            safeText(s.fullName),
            safeText(s.className ?? ''),
            ...cells(s.counts),
            s.rate,
          ]),
        ],
      },
      {
        name: 'Days',
        widths: [14, 10, 10, 10, 10, 14],
        rows: [['Date', ...heads], ...data.days.map((d) => [d.date, ...cells(d.counts), d.rate])],
      },
    ]);
  }

  // ── Notifications to parents ─────────────────────────────────────────────────────────────
  /**
   * Messages the verified guardians of students who were absent or late on a date. Only e-mail
   * can be sent today; other preferences are recorded as skipped. Nobody is messaged twice about
   * the same record.
   */
  async function notify(req, { date }) {
    const { schoolId } = req.auth;
    const targets = await run(req, async (tx) => {
      const records = await tx.studentAttendance.findMany({
        where: { schoolId, date: toDate(date), status: { in: ['ABSENT', 'LATE'] } },
        include: {
          enrollment: {
            include: {
              student: {
                include: {
                  guardians: {
                    where: {
                      verifiedAt: { not: null },
                      guardian: { archivedAt: null, notifyAttendance: true },
                    },
                    include: { guardian: true },
                  },
                },
              },
            },
          },
          notifications: true,
        },
      });
      return records.flatMap((r) =>
        r.enrollment.student.guardians
          .filter(
            ({ guardianId }) =>
              !r.notifications.some((n) => n.guardianId === guardianId && n.status === 'SENT'),
          )
          .map(({ guardian }) => ({ record: r, student: r.enrollment.student, guardian })),
      );
    });

    // In the app for every guardian or student with a login; e-mail follows the path below.
    await run(req, async (tx) => {
      for (const { record: r, student, guardian } of targets) {
        if (!guardian.membershipId) continue;
        const [to] = (
          await studentRecipients(tx, schoolId, [student.id], 'ATTENDANCE', { guardiansOnly: true })
        ).filter((x) => x.membershipId === guardian.membershipId);
        if (!to) continue;
        await enqueue(tx, schoolId, {
          event: 'attendance.absence',
          key: `attendance:${r.id}`,
          sourceId: r.id,
          vars: { status: r.status.toLowerCase(), date },
          // In-app only: the e-mail is sent and tracked by this action itself.
          recipients: [{ ...to, email: null }],
        });
      }
    });

    const result = { sent: 0, skipped: 0, failed: 0 };
    for (const { record: r, student, guardian } of targets) {
      const usable = guardian.preferredChannel === 'EMAIL' && guardian.email;
      const key = { schoolId, attendanceId: r.id, guardianId: guardian.id };
      const save = (status, reason = null) =>
        run(req, (tx) =>
          tx.attendanceNotification.upsert({
            where: { schoolId_attendanceId_guardianId: key },
            create: { ...key, channel: guardian.preferredChannel, status, reason },
            update: { channel: guardian.preferredChannel, status, reason },
          }),
        );
      if (!usable) {
        await save(
          'SKIPPED',
          guardian.preferredChannel === 'EMAIL'
            ? 'No e-mail address'
            : 'Only e-mail messages can be sent',
        );
        result.skipped += 1;
        continue;
      }
      try {
        await mailer.send({
          to: guardian.email,
          subject: `Attendance: ${fullName(student)} on ${date}`,
          text: `Dear ${guardian.fullName},\n\n${fullName(student)} was marked ${r.status.toLowerCase()} on ${date}.\nPlease contact ${req.auth.school.name} if you have a question.\n`,
        });
        await save('SENT');
        result.sent += 1;
      } catch {
        await save('FAILED', 'The message could not be sent');
        result.failed += 1;
      }
    }
    await run(req, (tx) =>
      record(
        tx,
        ctxOf(req),
        'attendance.notifications.sent',
        'attendance',
        { id: date },
        {
          metadata: result,
        },
      ),
    );
    return result;
  }

  // ── Staff ────────────────────────────────────────────────────────────────────────────────
  async function staffDayOf(tx, schoolId, date) {
    const staff = await tx.staffMember.findMany({
      where: {
        schoolId,
        archivedAt: null,
        status: { notIn: LEFT },
        employmentDate: { lte: toDate(date) },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      include: { attendance: { where: { date: toDate(date) } } },
    });
    return { date, entries: staff.map((s) => presentStaffDay(s, s.attendance[0])) };
  }
  const staffDay = (req, { date }) => run(req, (tx) => staffDayOf(tx, req.auth.schoolId, date));

  const markStaff = (req, { date, entries }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const [settings, now] = await Promise.all([
        loadSettings(tx, schoolId),
        schoolNow(tx, schoolId),
      ]);
      if (date > now.date) throw ruleViolation('Attendance cannot be recorded for a future date');
      const known = new Set((await staffDayOf(tx, schoolId, date)).entries.map((e) => e.staffId));
      for (const e of entries) {
        if (!known.has(e.staffId)) throw ruleViolation('A listed person was not employed then');
        const attended = e.status === 'PRESENT' || e.status === 'LATE';
        const checkIn = attended ? (e.checkIn ?? null) : null;
        const checkOut = attended ? (e.checkOut ?? null) : null;
        if (checkOut && (!checkIn || checkOut < checkIn)) {
          throw ruleViolation('Check-out must come after check-in');
        }
        const data = {
          // An arrival after the school's cut-off is late, whatever was picked.
          status: e.status === 'PRESENT' && checkIn > settings.staffLateAfter ? 'LATE' : e.status,
          checkIn,
          checkOut,
          remark: e.remark,
          recordedById: userId,
          updatedById: userId,
        };
        const where = {
          schoolId_staffId_date: { schoolId, staffId: e.staffId, date: toDate(date) },
        };
        const before = await tx.staffAttendance.findUnique({ where });
        const row = await tx.staffAttendance.upsert({
          where,
          create: { ...data, schoolId, staffId: e.staffId, date: toDate(date) },
          update: data,
        });
        await record(tx, ctxOf(req), 'attendance.staff.recorded', 'staff_attendance', row, {
          before: before && { status: before.status, checkIn: before.checkIn },
          after: { status: row.status, checkIn: row.checkIn, checkOut: row.checkOut },
        });
      }
      return staffDayOf(tx, schoolId, date);
    });

  const myStaffRecord = async (tx, req) => {
    const staff = await tx.staffMember.findFirst({
      where: {
        schoolId: req.auth.schoolId,
        membershipId: req.auth.membershipId,
        archivedAt: null,
        status: { notIn: LEFT },
      },
    });
    if (!staff) throw notFound('Your staff record');
    return staff;
  };

  const myToday = (req) =>
    run(req, async (tx) => {
      const staff = await myStaffRecord(tx, req);
      const { date } = await schoolNow(tx, req.auth.schoolId);
      const row = await tx.staffAttendance.findFirst({
        where: { schoolId: req.auth.schoolId, staffId: staff.id, date: toDate(date) },
      });
      return { ...presentStaffDay(staff, row), date };
    });

  /** Self check-in and check-out use the server's clock, in the school's time zone. */
  const clock = (req, direction) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const staff = await myStaffRecord(tx, req);
      const [settings, { date, time }] = await Promise.all([
        loadSettings(tx, schoolId),
        schoolNow(tx, schoolId),
      ]);
      const current = await tx.staffAttendance.findFirst({
        where: { schoolId, staffId: staff.id, date: toDate(date) },
      });
      let row;
      if (direction === 'in') {
        if (current) throw ruleViolation('Attendance for today is already recorded');
        row = await tx.staffAttendance.create({
          data: {
            schoolId,
            staffId: staff.id,
            date: toDate(date),
            status: time > settings.staffLateAfter ? 'LATE' : 'PRESENT',
            checkIn: time,
            recordedById: userId,
          },
        });
      } else {
        if (!current?.checkIn) throw ruleViolation('Check in first');
        if (current.checkOut) throw ruleViolation('You have already checked out');
        row = await tx.staffAttendance.update({
          where: { schoolId_id: { schoolId, id: current.id } },
          data: { checkOut: time, updatedById: userId },
        });
      }
      await record(tx, ctxOf(req), `attendance.staff.check_${direction}`, 'staff_attendance', row);
      return { ...presentStaffDay(staff, row), date };
    });

  const staffSummary = (req, { from, to }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const settings = await loadSettings(tx, schoolId);
      const groups = await tx.staffAttendance.groupBy({
        by: ['staffId', 'status'],
        where: { schoolId, date: { gte: toDate(from), lte: toDate(to) } },
        _count: { _all: true },
      });
      const counts = tally(groups, (g) => g.staffId);
      const staff = await tx.staffMember.findMany({
        where: { schoolId, id: { in: [...counts.keys()] } },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      });
      return {
        from,
        to,
        staff: staff.map((s) => {
          const { ON_LEAVE = 0, ...c } = counts.get(s.id);
          return {
            staffId: s.id,
            employeeNo: s.employeeNo,
            fullName: fullName(s),
            counts: counts.get(s.id),
            onLeave: ON_LEAVE,
            // Approved leave counts neither for nor against.
            rate: attendanceRate(c, settings),
          };
        }),
      };
    });

  return {
    getSettings,
    saveSettings,
    register,
    mark,
    approve,
    history,
    studentHistory,
    summary,
    summaryWorkbook,
    notify,
    staffDay,
    markStaff,
    myToday,
    clock,
    staffSummary,
  };
}
