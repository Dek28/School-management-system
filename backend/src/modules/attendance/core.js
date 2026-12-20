/**
 * The rules of student attendance, used by BOTH the online API and the offline sync, so a mark
 * is accepted or refused the same way however it arrives.
 */
import { DEFAULT_ATTENDANCE_SETTINGS, ERROR_CODES, attendanceId } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { studentScope } from '../access/studentScope.js';
import { auditSchool } from '../audit/audit.service.js';
import { ruleViolation } from '../students/core.js';

const forbidden = (message) => new ApiError(403, ERROR_CODES.FORBIDDEN, message);
export const dayString = (d) => d.toISOString().slice(0, 10);
export const toDate = (s) => new Date(`${s}T00:00:00Z`);

export async function loadSettings(tx, schoolId) {
  const row = await tx.attendanceSettings.findUnique({ where: { schoolId } });
  return row ?? { ...DEFAULT_ATTENDANCE_SETTINGS, version: 0 };
}

/** Today's date and the time of day where the school is. */
export async function schoolNow(tx, schoolId, now = new Date()) {
  const { timezone } = await tx.school.findUniqueOrThrow({
    where: { id: schoolId },
    select: { timezone: true },
  });
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return { date, time };
}

/** Everything the rules need, loaded once per request. */
export async function markingContext(tx, auth, audit) {
  const [settings, scope, now] = await Promise.all([
    loadSettings(tx, auth.schoolId),
    studentScope(tx, auth),
    schoolNow(tx, auth.schoolId),
  ]);
  return { auth, audit: audit ?? { userId: auth.userId }, settings, scope, today: now.date };
}

/** Whether the user works with this class: whole school, or a class they teach. */
export const coversClass = (scope, classId) => scope.all || scope.classIds.includes(classId);

export function assertClass(scope, classId) {
  if (!coversClass(scope, classId)) {
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, 'Class not found');
  }
}

function assertSlot(ctx, date, session) {
  if (date > ctx.today) throw ruleViolation('Attendance cannot be marked for a future date');
  if (session > ctx.settings.periodsPerDay) {
    throw ruleViolation(
      ctx.settings.periodsPerDay === 0
        ? 'This school records daily attendance only'
        : `This school has ${ctx.settings.periodsPerDay} periods a day`,
    );
  }
}

/** Teachers may mark and correct recent, unapproved records; anything else needs correction. */
function assertOpen(ctx, date, existing) {
  if (ctx.auth.permissions.has('attendance.correct')) return;
  if (existing?.approvedAt) {
    throw forbidden('This attendance is approved; only an authorised person can correct it');
  }
  const age = (Date.parse(ctx.today) - Date.parse(date)) / 86_400_000;
  if (age > ctx.settings.correctionWindowDays) {
    throw forbidden(
      `Attendance older than ${ctx.settings.correctionWindowDays} days can only be changed by an authorised person`,
    );
  }
}

const snapshot = (r) => ({ status: r.status, remark: r.remark });
const audit = (tx, ctx, action, row, extra) =>
  auditSchool(tx, ctx.auth.schoolId, {
    action,
    entityType: 'student_attendance',
    entityId: row.id,
    ...extra,
    ...ctx.audit,
  });

/** Serialises writers of one record, including ones creating it for the first time. */
export const lockRecord = (tx, id) =>
  tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))::text`;

export async function createRecord(tx, ctx, input, { id } = {}) {
  const { enrollmentId, date, session, status, remark } = input;
  const expected = attendanceId(enrollmentId, date, session);
  if (id && id !== expected)
    throw ruleViolation('The record id does not match the student and date');
  const enrollment = await tx.enrollment.findFirst({
    where: { schoolId: ctx.auth.schoolId, id: enrollmentId },
  });
  if (!enrollment || !coversClass(ctx.scope, enrollment.classId)) {
    throw forbidden('You may not mark attendance for this student');
  }
  assertSlot(ctx, date, session);
  assertOpen(ctx, date, null);
  if (
    date < dayString(enrollment.startDate) ||
    (enrollment.endDate && date > dayString(enrollment.endDate))
  ) {
    throw ruleViolation('The student was not enrolled in this class on that date');
  }
  const row = await tx.studentAttendance.create({
    data: {
      id: expected,
      schoolId: ctx.auth.schoolId,
      enrollmentId,
      studentId: enrollment.studentId,
      classId: enrollment.classId,
      date: toDate(date),
      session,
      status,
      remark,
      markedById: ctx.auth.userId,
      updatedById: ctx.auth.userId,
    },
  });
  await audit(tx, ctx, 'attendance.marked', row, { after: snapshot(row) });
  return row;
}

export async function changeRecord(tx, ctx, current, { status, remark }) {
  if (!coversClass(ctx.scope, current.classId)) {
    throw forbidden('You may not change attendance for this class');
  }
  if (current.status === status && current.remark === remark) return current;
  assertOpen(ctx, dayString(current.date), current);
  const row = await tx.studentAttendance.update({
    where: { schoolId_id: { schoolId: current.schoolId, id: current.id } },
    data: { status, remark, updatedById: ctx.auth.userId },
  });
  await audit(tx, ctx, 'attendance.corrected', row, {
    before: snapshot(current),
    after: snapshot(row),
  });
  return row;
}

export const presentRecord = (r) => ({
  id: r.id,
  enrollmentId: r.enrollmentId,
  studentId: r.studentId,
  classId: r.classId,
  date: dayString(r.date),
  session: r.session,
  status: r.status,
  remark: r.remark,
  approved: Boolean(r.approvedAt),
  version: r.version,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

export const presentSettings = (s) => ({
  periodsPerDay: s.periodsPerDay,
  approvalRequired: s.approvalRequired,
  lateCountsAsPresent: s.lateCountsAsPresent,
  excusedRule: s.excusedRule,
  correctionWindowDays: s.correctionWindowDays,
  lowThreshold: s.lowThreshold,
  staffLateAfter: s.staffLateAfter,
  version: s.version,
});
