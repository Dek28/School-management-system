import {
  CIRCULATION_INCLUDE,
  COPY_INCLUDE,
  circulateOffline,
  presentCirculation,
  presentCopy,
} from '../library/core.js';
import { offlineCirculation } from '../library/offline.js';
import {
  MOVEMENT_INCLUDE,
  moveStock,
  offlineMovement,
  presentItem,
  presentMovement,
} from '../inventory/core.js';
import {
  ANNOUNCEMENT_INCLUDE,
  createAnnouncement,
  offlineAnnouncementSchema,
  presentAnnouncement,
} from '../communication/announcements.js';
import { toCents } from '@sms/shared';
import { z } from 'zod';
import { STRATEGIES } from './strategies.js';
import * as academic from '../academics/present.js';
import {
  changeRecord,
  createRecord,
  lockRecord,
  markingContext,
  presentRecord,
  presentSettings,
  toDate,
} from '../attendance/core.js';
import { offlineCreateSchema, offlineUpdateSchema } from '../attendance/attendance.validation.js';
import { enrollmentWhere, studentScope, studentWhere } from '../access/studentScope.js';
import {
  ENTRY_INCLUDE,
  SUBSTITUTION_INCLUDE,
  presentEntry,
  presentEvent,
  presentPeriod,
  presentSubstitution,
  presentTimetableSettings,
} from '../timetable/present.js';
import { entryWhere, eventWhere, substitutionWhere } from '../timetable/visibility.js';
import {
  PAPER_INCLUDE,
  assertMayEnter,
  loadPaper,
  lockMark,
  paperWhere,
  presentBand,
  presentExam,
  presentMark,
  presentPaper,
  presentSettings as presentGradingSettings,
  saveMark,
} from '../exams/core.js';
import { offlineMarkCreate, offlineMarkUpdate } from '../exams/exams.validation.js';
import {
  PAYMENT_INCLUDE,
  presentMethod,
  presentPayment,
  presentSettings as presentFinanceSettings,
  recordOfflinePayment,
} from '../finance/core.js';
import { offlinePaymentCreate } from '../finance/finance.validation.js';
import { createStudent, ruleViolation } from '../students/core.js';
import { presentEnrollment, presentStudentSync } from '../students/present.js';
import { offlineStudentSchema } from '../students/students.validation.js';

/**
 * Entities the sync engine knows. A handler is the ONLY place that knows an entity's table,
 * permissions, resource rules, validation and shape; the engine itself is generic. Modules of
 * other modules (students, attendance, marks, payments…) add a handler here and reuse their own
 * service-layer functions inside `create` / `update` / `archive`, so offline and online writes
 * follow one code path.
 *
 * Handler fields:
 *   entityType   name used by clients            table   change_log entity_type (table name)
 *   strategy     STRATEGIES.*                     readPermission  needed to download
 *   writePermissions { CREATE?, UPDATE?, ARCHIVE?, DELETE? }  (absent = operation not allowed)
 *   payload      { CREATE?, UPDATE? } Zod schemas (same as the online API would use)
 *   find(tx, auth, id)              current record IN THE CALLER'S SCOPE, or null
 *   findForReview(tx, schoolId, id) current record for a conflict reviewer
 *   findMany(tx, auth, ids)         same, for many ids
 *   page(tx, auth, after, limit)    bootstrap page in id order
 *   present(row)                    the record as devices store it
 *   create / update / archive       apply a validated change
 *   canResolve(auth, conflict)      who may resolve this entity's conflicts
 */

const presentDates = (row) => ({
  createdAt: row.createdAt?.toISOString?.() ?? row.createdAt,
  updatedAt: row.updatedAt?.toISOString?.() ?? row.updatedAt,
});

// ── test.note: the generic engine's first entity (roadmap). Private to its author. ────────────
const noteText = z.string().trim().min(1).max(500);
const testNote = {
  entityType: 'test.note',
  table: 'sync_test_notes',
  strategy: STRATEGIES.VERSION_REVIEW,
  readPermission: 'school.read',
  writePermissions: { CREATE: 'school.read', UPDATE: 'school.read', ARCHIVE: 'school.read' },
  payload: {
    CREATE: z.object({ text: noteText }).strip(),
    UPDATE: z.object({ text: noteText }).strip(),
  },
  // Resource rule: a note is visible to, and changeable by, its author only.
  scope: (auth) => ({ schoolId: auth.schoolId, membershipId: auth.membershipId }),
  find(tx, auth, id) {
    return tx.syncTestNote.findFirst({ where: { ...this.scope(auth), id } });
  },
  // For conflict review by someone allowed to resolve it (canResolve), outside the author scope.
  findForReview: (tx, schoolId, id) => tx.syncTestNote.findFirst({ where: { schoolId, id } }),
  findMany(tx, auth, ids) {
    return tx.syncTestNote.findMany({ where: { ...this.scope(auth), id: { in: ids } } });
  },
  page(tx, auth, after, limit) {
    return tx.syncTestNote.findMany({
      where: { ...this.scope(auth), ...(after && { id: { gt: after } }) },
      orderBy: { id: 'asc' },
      take: limit,
    });
  },
  present: (row) => ({
    id: row.id,
    text: row.text,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    version: row.version,
    ...presentDates(row),
  }),
  create: (tx, auth, id, data) =>
    tx.syncTestNote.create({
      data: { id, schoolId: auth.schoolId, membershipId: auth.membershipId, text: data.text },
    }),
  update: (tx, current, data) =>
    tx.syncTestNote.update({
      where: { schoolId_id: { schoolId: current.schoolId, id: current.id } },
      data: { text: data.text },
    }),
  archive: (tx, current) =>
    tx.syncTestNote.update({
      where: { schoolId_id: { schoolId: current.schoolId, id: current.id } },
      data: { archivedAt: new Date() },
    }),
  canResolve: (auth, conflict) =>
    conflict.membershipId === auth.membershipId || auth.permissions.has('sync.conflicts.manage'),
};

// ── School configuration: downloaded by every member, never written by devices. ───────────────
function readOnly({ entityType, table, model, present, readPermission = 'school.read' }) {
  return {
    entityType,
    table,
    strategy: STRATEGIES.SERVER_AUTHORITATIVE,
    readPermission,
    writePermissions: {},
    payload: {},
    scope: (auth) => ({ schoolId: auth.schoolId }),
    find(tx, auth, id) {
      return tx[model].findFirst({ where: { ...this.scope(auth), id } });
    },
    findForReview: (tx, schoolId, id) => tx[model].findFirst({ where: { schoolId, id } }),
    findMany(tx, auth, ids) {
      return tx[model].findMany({ where: { ...this.scope(auth), id: { in: ids } } });
    },
    page(tx, auth, after, limit) {
      return tx[model].findMany({
        where: { ...this.scope(auth), ...(after && { id: { gt: after } }) },
        orderBy: { id: 'asc' },
        take: limit,
      });
    },
    present,
    canResolve: () => false,
  };
}

const schoolSettings = readOnly({
  entityType: 'school.settings',
  table: 'school_settings',
  model: 'schoolSettings',
  present: (r) => ({
    id: r.id,
    dateFormat: r.dateFormat,
    timeFormat: r.timeFormat,
    weekStartsOn: r.weekStartsOn,
    offlineGrantDays: r.offlineGrantDays,
    version: r.version,
    ...presentDates(r),
  }),
});

const schoolBranch = readOnly({
  entityType: 'school.branch',
  table: 'school_branches',
  model: 'schoolBranch',
  present: (r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    address: r.address,
    phone: r.phone,
    isMain: r.isMain,
    archivedAt: r.archivedAt?.toISOString() ?? null,
    version: r.version,
    ...presentDates(r),
  }),
});

const schoolModule = readOnly({
  entityType: 'school.module',
  table: 'school_modules',
  model: 'schoolModule',
  present: (r) => ({
    id: r.id,
    moduleKey: r.moduleKey,
    enabled: r.enabled,
    version: r.version,
    ...presentDates(r),
  }),
});

// ── Academic structure: downloaded by everyone who may read it, changed online only. ──
// Authorised devices can therefore read years, periods, classes, subjects and assignments offline.
const academicRead = (entityType, table, model, present) =>
  readOnly({ entityType, table, model, present, readPermission: 'academics.read' });

const academicHandlers = [
  academicRead('academic.year', 'academic_years', 'academicYear', academic.presentYear),
  academicRead('academic.term', 'terms', 'term', academic.presentTerm),
  academicRead(
    'academic.level',
    'education_levels',
    'educationLevel',
    academic.presentEducationLevel,
  ),
  academicRead('academic.grade', 'grade_levels', 'gradeLevel', academic.presentGradeLevel),
  academicRead('academic.classroom', 'classrooms', 'classroom', academic.presentClassroom),
  academicRead('academic.subject', 'subjects', 'subject', academic.presentSubject),
  academicRead('academic.class', 'classes', 'schoolClass', academic.presentClass),
  academicRead('academic.section', 'sections', 'classSection', academic.presentSection),
  academicRead(
    'academic.grade_subject',
    'grade_level_subjects',
    'gradeLevelSubject',
    academic.presentGradeSubject,
  ),
  academicRead(
    'academic.class_subject',
    'class_subjects',
    'classSubject',
    academic.presentClassSubject,
  ),
  academicRead(
    'academic.teacher',
    'teacher_assignments',
    'teacherAssignment',
    academic.presentTeacherAssignment,
  ),
];

// ── Students: the identity roster downloads to devices; devices may register provisionally ─────
// Addresses, phone numbers, guardians and files never travel. The admission number is issued by
// the server when the registration arrives; a possible duplicate is created but flagged for review.
const studentBase = readOnly({
  entityType: 'student',
  table: 'students',
  model: 'student',
  present: presentStudentSync,
  readPermission: 'students.read',
});
// Resource rule: a device downloads only the students its user may see online (see
// access/studentScope.js): the whole school, or their classes and verified children.
const scoped = (base, model, where) => ({
  ...base,
  async find(tx, auth, id) {
    return tx[model].findFirst({
      where: { schoolId: auth.schoolId, id, ...where(await studentScope(tx, auth)) },
    });
  },
  async findMany(tx, auth, ids) {
    return tx[model].findMany({
      where: { schoolId: auth.schoolId, id: { in: ids }, ...where(await studentScope(tx, auth)) },
    });
  },
  async page(tx, auth, after, limit) {
    return tx[model].findMany({
      where: {
        schoolId: auth.schoolId,
        ...(after && { id: { gt: after } }),
        ...where(await studentScope(tx, auth)),
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
  },
});

const student = {
  ...scoped(studentBase, 'student', studentWhere),
  strategy: STRATEGIES.VERSION_REVIEW,
  writePermissions: { CREATE: 'students.create' },
  payload: { CREATE: offlineStudentSchema },
  create: (tx, auth, id, data) =>
    createStudent(tx, { schoolId: auth.schoolId, audit: { userId: auth.userId } }, data, {
      id,
      source: 'OFFLINE',
      duplicate: 'flag',
    }),
};

const enrollment = scoped(
  readOnly({
    entityType: 'enrollment',
    table: 'enrollments',
    model: 'enrollment',
    present: presentEnrollment,
    readPermission: 'students.read',
  }),
  'enrollment',
  enrollmentWhere,
);

// ── Attendance: marked offline, one record per student, date and session. ──────────────────────
// The record id is derived from that key, so a second device marking the same student reaches the
// same record: an identical mark is already done, a different one is a conflict to review.
/** How far back a new device downloads attendance. */
const ATTENDANCE_DAYS = 120;
const attendanceBase = readOnly({
  entityType: 'attendance',
  table: 'student_attendance',
  model: 'studentAttendance',
  present: presentRecord,
  readPermission: 'students.read',
});
const attendanceScoped = scoped(attendanceBase, 'studentAttendance', (scope) =>
  scope.all ? {} : { enrollment: enrollmentWhere(scope) },
);
const attendance = {
  ...attendanceScoped,
  async page(tx, auth, after, limit) {
    const since = new Date(Date.now() - ATTENDANCE_DAYS * 86_400_000).toISOString().slice(0, 10);
    const scope = await studentScope(tx, auth);
    return tx.studentAttendance.findMany({
      where: {
        schoolId: auth.schoolId,
        date: { gte: toDate(since) },
        ...(after && { id: { gt: after } }),
        ...(!scope.all && { enrollment: enrollmentWhere(scope) }),
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
  },
  strategy: STRATEGIES.UNIQUE_KEY,
  writePermissions: { CREATE: 'attendance.mark', UPDATE: 'attendance.mark' },
  payload: { CREATE: offlineCreateSchema, UPDATE: offlineUpdateSchema },
  lock: lockRecord,
  matchesKey: (row, data) =>
    row.enrollmentId === data.enrollmentId &&
    row.date.toISOString().startsWith(data.date) &&
    row.session === data.session,
  sameValue: (row, data) => row.status === data.status && row.remark === data.remark,
  create: async (tx, auth, id, data) =>
    createRecord(tx, await markingContext(tx, auth), data, { id }),
  update: async (tx, current, data, auth) =>
    changeRecord(tx, await markingContext(tx, auth), current, data),
  canResolve: (auth, conflict) =>
    auth.permissions.has('attendance.correct') ||
    (conflict.membershipId === auth.membershipId && auth.permissions.has('attendance.mark')),
};

const attendanceSettings = readOnly({
  entityType: 'attendance.settings',
  table: 'attendance_settings',
  model: 'attendanceSettings',
  present: (r) => ({ id: r.id, ...presentSettings(r), ...presentDates(r) }),
});

// ── Timetable and calendar: downloaded for offline reading, changed online only. ───────────────
/** A read-only entity whose rows carry related names and are limited by who is asking. */
function view({ entityType, table, model, present, include, where, readPermission }) {
  const query = async (tx, auth, filter, extra = {}) =>
    tx[model].findMany({
      where: { schoolId: auth.schoolId, ...filter, AND: [await where(tx, auth)] },
      ...(include && { include }),
      ...extra,
    });
  return {
    ...readOnly({ entityType, table, model, present, readPermission }),
    find: async (tx, auth, id) => (await query(tx, auth, { id }))[0] ?? null,
    findForReview: (tx, schoolId, id) =>
      tx[model].findFirst({ where: { schoolId, id }, ...(include && { include }) }),
    findMany: (tx, auth, ids) => query(tx, auth, { id: { in: ids } }),
    page: (tx, auth, after, limit) =>
      query(tx, auth, after ? { id: { gt: after } } : {}, { orderBy: { id: 'asc' }, take: limit }),
  };
}

const timetableHandlers = [
  readOnly({
    entityType: 'timetable.settings',
    table: 'timetable_settings',
    model: 'timetableSettings',
    present: presentTimetableSettings,
    readPermission: 'timetable.read',
  }),
  readOnly({
    entityType: 'timetable.period',
    table: 'timetable_periods',
    model: 'timetablePeriod',
    present: presentPeriod,
    readPermission: 'timetable.read',
  }),
  view({
    entityType: 'timetable.lesson',
    table: 'timetable_entries',
    model: 'timetableEntry',
    present: presentEntry,
    include: ENTRY_INCLUDE,
    where: entryWhere,
    readPermission: 'timetable.read',
  }),
  view({
    entityType: 'timetable.substitution',
    table: 'timetable_substitutions',
    model: 'timetableSubstitution',
    present: presentSubstitution,
    include: SUBSTITUTION_INCLUDE,
    where: substitutionWhere,
    readPermission: 'timetable.read',
  }),
  view({
    entityType: 'calendar.event',
    table: 'calendar_events',
    model: 'calendarEvent',
    present: presentEvent,
    where: (tx, auth) => eventWhere(auth),
    readPermission: 'school.read',
  }),
];

// ── Examinations: downloaded for offline use; marks may be entered offline as drafts. ──────────
const RESULTS_READ = ['results.read', 'results.enter'];
const libraryCopy = view({
  entityType: 'library.copy',
  table: 'book_copies',
  model: 'bookCopy',
  present: presentCopy,
  include: COPY_INCLUDE,
  where: () => ({}),
  readPermission: 'library.circulate',
});

// Lending and returning without a connection. What no longer fits is held for a librarian.
const libraryCirculationHandler = {
  ...view({
    entityType: 'library.circulation',
    table: 'library_circulation',
    model: 'libraryCirculation',
    present: presentCirculation,
    include: CIRCULATION_INCLUDE,
    // Only what this user recorded offline, to learn its outcome.
    where: (tx, auth) => ({ createdById: auth.userId }),
    readPermission: 'library.circulate',
  }),
  strategy: STRATEGIES.APPEND_ONLY,
  writePermissions: { CREATE: 'library.circulate' },
  payload: { CREATE: offlineCirculation },
  matchesKey: () => true,
  sameValue: (current, data) => current.type === data.type && current.copyId === data.copyId,
  create: (tx, auth, id, data) => circulateOffline(tx, markingCtx(auth).recordCtx, id, data),
};

const inventoryItem = view({
  entityType: 'inventory.item',
  table: 'inventory_items',
  model: 'inventoryItem',
  present: presentItem,
  where: () => ({}),
  readPermission: 'inventory.manage',
});

// Goods in and out without a connection. What would break the balance is held, not applied.
const inventoryMovementHandler = {
  ...view({
    entityType: 'inventory.movement',
    table: 'stock_movements',
    model: 'stockMovement',
    present: presentMovement,
    include: MOVEMENT_INCLUDE,
    // Only what this user recorded offline, to learn its outcome.
    where: (tx, auth) => ({ source: 'OFFLINE', createdById: auth.userId }),
    readPermission: 'inventory.manage',
  }),
  strategy: STRATEGIES.APPEND_ONLY,
  writePermissions: { CREATE: 'inventory.manage' },
  payload: { CREATE: offlineMovement },
  matchesKey: () => true,
  sameValue: (current, data) =>
    current.itemId === data.itemId && Math.abs(current.quantity) === data.quantity,
  create: (tx, auth, id, { type, quantity, ...data }) => {
    const ctx = { auth, audit: markingCtx(auth).recordCtx.audit };
    return moveStock(
      tx,
      ctx,
      { ...data, kind: type, quantity: type === 'ISSUE' ? -quantity : quantity },
      { id, source: 'OFFLINE' },
    );
  },
};

// An announcement written without a connection waits on the device; the server publishes it.
const announcementHandler = {
  ...view({
    entityType: 'announcement.request',
    table: 'announcements',
    model: 'announcement',
    present: presentAnnouncement,
    include: ANNOUNCEMENT_INCLUDE,
    // Only what this user queued offline, to learn its outcome.
    where: (tx, auth) => ({ source: 'OFFLINE', authorId: auth.userId }),
    readPermission: 'announcements.class',
  }),
  strategy: STRATEGIES.APPEND_ONLY,
  writePermissions: { CREATE: 'announcements.class' },
  payload: { CREATE: offlineAnnouncementSchema },
  matchesKey: () => true,
  sameValue: (current, data) => current.title === data.title && current.body === data.body,
  create: (tx, auth, id, data) =>
    createAnnouncement(
      tx,
      auth,
      { userId: auth.userId },
      { ...data, draft: false },
      { id, source: 'OFFLINE' },
    ),
};

const markingCtx = (auth) => ({
  auth,
  recordCtx: { schoolId: auth.schoolId, audit: { userId: auth.userId } },
});
const examHandlers = [
  {
    ...readOnly({
      entityType: 'grading.settings',
      table: 'grading_settings',
      model: 'gradingSettings',
      present: (r) => ({ ...presentGradingSettings(r), ...presentDates(r) }),
      readPermission: RESULTS_READ,
    }),
  },
  readOnly({
    entityType: 'grading.band',
    table: 'grade_bands',
    model: 'gradeBand',
    present: (r) => ({ ...presentBand(r), ...presentDates(r) }),
    readPermission: RESULTS_READ,
  }),
  readOnly({
    entityType: 'exam',
    table: 'exams',
    model: 'exam',
    present: presentExam,
    readPermission: RESULTS_READ,
  }),
  view({
    entityType: 'exam.paper',
    table: 'exam_papers',
    model: 'examPaper',
    present: presentPaper,
    include: PAPER_INCLUDE,
    where: paperWhere,
    readPermission: RESULTS_READ,
  }),
  {
    ...view({
      entityType: 'exam.mark',
      table: 'marks',
      model: 'mark',
      present: presentMark,
      where: async (tx, auth) => ({ paper: await paperWhere(tx, auth) }),
      readPermission: RESULTS_READ,
    }),
    strategy: STRATEGIES.VERSION_REVIEW,
    writePermissions: { CREATE: 'results.enter', UPDATE: 'results.enter' },
    payload: { CREATE: offlineMarkCreate, UPDATE: offlineMarkUpdate },
    lock: lockMark,
    create: async (tx, auth, id, data) => {
      const paper = await loadPaper(tx, auth.schoolId, data.paperId);
      await assertMayEnter(tx, auth, paper);
      const enrollment = await tx.enrollment.findFirst({
        where: { schoolId: auth.schoolId, id: data.enrollmentId },
      });
      if (!enrollment) throw ruleViolation('Unknown student');
      return saveMark(tx, markingCtx(auth), paper, enrollment, data, { id });
    },
    update: async (tx, current, data, auth) => {
      const paper = await loadPaper(tx, auth.schoolId, current.paperId);
      await assertMayEnter(tx, auth, paper);
      const enrollment = await tx.enrollment.findFirst({
        where: { schoolId: auth.schoolId, id: current.enrollmentId },
      });
      return saveMark(tx, markingCtx(auth), paper, enrollment, data, {
        version: current.version,
      });
    },
    canResolve: (auth, conflict) =>
      auth.permissions.has('results.approve') ||
      (conflict.membershipId === auth.membershipId && auth.permissions.has('results.enter')),
  },
];

// ── Finance: devices may only ADD cash payments, which the server holds as pending. ────────────
const financeHandlers = [
  readOnly({
    entityType: 'finance.settings',
    table: 'finance_settings',
    model: 'financeSettings',
    present: (r) => ({ ...presentFinanceSettings(r), ...presentDates(r) }),
    readPermission: 'payments.create',
  }),
  readOnly({
    entityType: 'payment.method',
    table: 'payment_methods',
    model: 'paymentMethod',
    present: (r) => ({ ...presentMethod(r), ...presentDates(r) }),
    readPermission: 'payments.create',
  }),
  {
    // A device holds only the offline payments its own user took, to learn their outcome.
    ...view({
      entityType: 'payment.provisional',
      table: 'payments',
      model: 'payment',
      present: presentPayment,
      include: PAYMENT_INCLUDE,
      where: (tx, auth) => ({ source: 'OFFLINE', receivedById: auth.userId }),
      readPermission: 'payments.create',
    }),
    strategy: STRATEGIES.APPEND_ONLY,
    writePermissions: { CREATE: 'payments.create' },
    payload: { CREATE: offlinePaymentCreate },
    matchesKey: () => true,
    sameValue: (current, data) =>
      current.studentId === data.studentId && toCents(current.amount) === toCents(data.amount),
    create: (tx, auth, id, data) => recordOfflinePayment(tx, markingCtx(auth).recordCtx, id, data),
    canResolve: (auth) => auth.permissions.has('finance.manage'),
  },
];

export const HANDLERS = Object.freeze([
  testNote,
  schoolSettings,
  schoolBranch,
  schoolModule,
  ...academicHandlers,
  student,
  enrollment,
  attendance,
  attendanceSettings,
  ...timetableHandlers,
  ...examHandlers,
  announcementHandler,
  libraryCopy,
  libraryCirculationHandler,
  inventoryItem,
  inventoryMovementHandler,
  ...financeHandlers,
]);
const byType = new Map(HANDLERS.map((h) => [h.entityType, h]));
const byTable = new Map(HANDLERS.map((h) => [h.table, h]));

export const handlerFor = (entityType) => byType.get(entityType) ?? null;
export const handlerForTable = (table) => byTable.get(table) ?? null;
export const isWritable = (h) => Object.keys(h.writePermissions).length > 0;
/** Entity types the caller may download. */
export const readableHandlers = (auth) =>
  HANDLERS.filter((h) => [].concat(h.readPermission).some((p) => auth.permissions.has(p)));
