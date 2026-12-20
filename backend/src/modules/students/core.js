// Student rules that the API, the Excel import and the offline sync all share. Everything here
// runs inside a tenant transaction (`tx`) and is backed by the database triggers.
import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { auditSchool } from '../audit/audit.service.js';
import { presentEnrollment, presentStudent } from './present.js';

export const toDate = (s) => new Date(`${s}T00:00:00Z`);
export const today = () => new Date().toISOString().slice(0, 10);
export const ruleViolation = (message, details) =>
  new ApiError(422, ERROR_CODES.RULE_VIOLATION, message, details);

/** ctx = { schoolId, audit } — `audit` carries the user, request and address for the trail. */
export const record = (tx, ctx, action, entityType, row, extra = {}) =>
  auditSchool(tx, ctx.schoolId, {
    action,
    entityType,
    entityId: row.id,
    ...extra,
    ...ctx.audit,
  });

const clamp = (d, year) => {
  const lo = year.startDate.toISOString().slice(0, 10);
  const hi = year.endDate.toISOString().slice(0, 10);
  return d < lo ? lo : d > hi ? hi : d;
};

// ── Admission numbers: issued by the server, never by a device ───────────────────────────────
/** `<year>-<0001>`; one counter per school and admission year, incremented atomically. */
export async function nextAdmissionNo(tx, schoolId, admissionDate) {
  const year = admissionDate.slice(0, 4);
  const [{ n }] = await tx.$queryRaw`
    INSERT INTO number_sequences (school_id, kind, scope_key, next_value)
    VALUES (${schoolId}::uuid, 'admission', ${year}, 2)
    ON CONFLICT (school_id, kind, scope_key)
    DO UPDATE SET next_value = number_sequences.next_value + 1, updated_at = now()
    RETURNING (next_value - 1)::int AS n`;
  return `${year}-${String(n).padStart(4, '0')}`;
}

// ── Duplicates ───────────────────────────────────────────────────────────────────────────────
/** Same first name, last name and date of birth (ignoring case) among current students. */
export function findPossibleDuplicate(
  tx,
  schoolId,
  { firstName, lastName, dateOfBirth },
  excludeId,
) {
  return tx.student.findFirst({
    where: {
      schoolId,
      archivedAt: null,
      ...(excludeId && { id: { not: excludeId } }),
      firstName: { equals: firstName, mode: 'insensitive' },
      lastName: { equals: lastName, mode: 'insensitive' },
      dateOfBirth: toDate(dateOfBirth),
    },
    select: { id: true, admissionNo: true, firstName: true, lastName: true },
  });
}

const CONTACT_KEYS = [
  'address',
  'phone',
  'email',
  'previousSchool',
  'emergencyName',
  'emergencyPhone',
  'emergencyRelationship',
];
export const hasContact = (c) => c && CONTACT_KEYS.some((k) => c[k]);

/**
 * Registers a student: identity, contact details and a first guardian, with a server-issued
 * admission number. `source` is ONLINE, OFFLINE or IMPORT.
 *   duplicate = 'refuse'  → 409 POSSIBLE_DUPLICATE unless input.confirmDuplicate
 *   duplicate = 'flag'    → create it and mark it for review (offline and import)
 */
export async function createStudent(tx, ctx, input, { id, source, duplicate = 'refuse' }) {
  const admissionDate = input.admissionDate ?? today();
  if (input.dateOfBirth >= admissionDate) {
    throw ruleViolation('The date of birth must be before the admission date');
  }
  const dup = await findPossibleDuplicate(tx, ctx.schoolId, input);
  if (dup && duplicate === 'refuse' && !input.confirmDuplicate) {
    throw new ApiError(
      409,
      ERROR_CODES.POSSIBLE_DUPLICATE,
      `A student named ${dup.firstName} ${dup.lastName} with the same date of birth already exists (${dup.admissionNo}).`,
      { existing: { id: dup.id, admissionNo: dup.admissionNo } },
    );
  }
  const admissionNo = await nextAdmissionNo(tx, ctx.schoolId, admissionDate);
  const row = await tx.student.create({
    data: {
      ...(id && { id }),
      schoolId: ctx.schoolId,
      admissionNo,
      firstName: input.firstName,
      lastName: input.lastName,
      otherNames: input.otherNames ?? null,
      dateOfBirth: toDate(input.dateOfBirth),
      gender: input.gender,
      admissionDate: toDate(admissionDate),
      source,
      duplicateOfId: dup && duplicate === 'flag' ? dup.id : null,
      updatedById: ctx.audit?.userId ?? null,
    },
  });
  if (hasContact(input.contact)) {
    await tx.studentContact.create({
      data: { schoolId: ctx.schoolId, studentId: row.id, ...input.contact },
    });
  }
  if (input.guardian) await addGuardian(tx, ctx, row.id, { ...input.guardian, isPrimary: true });
  await record(tx, ctx, 'student.create', 'student', row, {
    after: presentStudent(row),
    metadata: { source, admissionNo, possibleDuplicateOf: dup?.id ?? null },
  });
  return row;
}

/** Links a guardian (new, or an existing one) to a student. */
export async function addGuardian(tx, ctx, studentId, input) {
  const { schoolId } = ctx;
  let guardianId = input.guardianId;
  if (guardianId) {
    const g = await tx.guardian.findFirst({
      where: { schoolId, id: guardianId, archivedAt: null },
    });
    if (!g) throw ruleViolation('That guardian does not exist');
  } else {
    const g = await tx.guardian.create({
      data: {
        schoolId,
        fullName: input.fullName,
        phone: input.phone ?? null,
        email: input.email ?? null,
        address: input.address ?? null,
        occupation: input.occupation ?? null,
      },
    });
    guardianId = g.id;
  }
  const hasPrimary = await tx.studentGuardian.count({
    where: { schoolId, studentId, isPrimary: true },
  });
  const makePrimary = input.isPrimary ?? hasPrimary === 0;
  if (makePrimary) {
    await tx.studentGuardian.updateMany({
      where: { schoolId, studentId, isPrimary: true },
      data: { isPrimary: false },
    });
  }
  const link = await tx.studentGuardian.create({
    data: {
      schoolId,
      studentId,
      guardianId,
      relationship: input.relationship,
      isPrimary: makePrimary,
    },
  });
  await record(
    tx,
    ctx,
    'student.guardian.add',
    'student',
    { id: studentId },
    {
      metadata: { guardianId, relationship: input.relationship },
    },
  );
  return link;
}

// ── Enrollment ───────────────────────────────────────────────────────────────────────────────
const ENTRY = { PROMOTE: 'PROMOTION', REPEAT: 'REPETITION', TRANSFER_CLASS: 'CLASS_TRANSFER' };
const OUTCOME = { PROMOTE: 'PROMOTED', REPEAT: 'REPEATED', TRANSFER_CLASS: 'CLASS_TRANSFER' };

export const openEnrollment = (tx, schoolId, studentId) =>
  tx.enrollment.findFirst({ where: { schoolId, studentId, endDate: null } });

async function loadPlace(tx, schoolId, academicYearId, classId) {
  const year = await tx.academicYear.findFirst({ where: { schoolId, id: academicYearId } });
  if (!year) throw ruleViolation('That academic year does not exist');
  if (year.status === 'CLOSED') {
    throw new ApiError(
      409,
      ERROR_CODES.ACADEMIC_YEAR_CLOSED,
      `${year.name} is closed. Students cannot be placed in it.`,
    );
  }
  const klass = await tx.schoolClass.findFirst({
    where: { schoolId, id: classId, academicYearId, archivedAt: null },
    include: { gradeLevel: true },
  });
  if (!klass) throw ruleViolation('That class does not exist in this academic year');
  return { year, klass };
}

async function open(tx, ctx, student, data, previous) {
  const row = await tx.enrollment.create({
    data: {
      schoolId: ctx.schoolId,
      studentId: student.id,
      academicYearId: data.academicYearId,
      classId: data.classId,
      sectionId: data.sectionId ?? null,
      entryType: data.entryType,
      startDate: toDate(data.startDate),
      note: data.note ?? null,
      previousEnrollmentId: previous?.id ?? null,
      updatedById: ctx.audit?.userId ?? null,
    },
  });
  await record(tx, ctx, `enrollment.${data.entryType.toLowerCase()}`, 'enrollment', row, {
    after: presentEnrollment(row),
  });
  return row;
}

async function close(tx, ctx, enrollment, outcome, endDate) {
  if (endDate < enrollment.startDate.toISOString().slice(0, 10)) {
    throw ruleViolation('The date cannot be before the enrollment started');
  }
  const row = await tx.enrollment.update({
    where: { schoolId_id: { schoolId: ctx.schoolId, id: enrollment.id } },
    data: { endDate: toDate(endDate), outcome, updatedById: ctx.audit?.userId ?? null },
  });
  await record(tx, ctx, `enrollment.end.${outcome.toLowerCase()}`, 'enrollment', row, {
    before: presentEnrollment(enrollment),
    after: presentEnrollment(row),
  });
  return row;
}

/** First placement of a student (a new admission, or a transfer in from another school). */
export async function enrol(tx, ctx, student, input) {
  if (student.archivedAt || student.status !== 'ACTIVE') {
    throw ruleViolation('Only an active student can be enrolled');
  }
  if (await openEnrollment(tx, ctx.schoolId, student.id)) {
    throw ruleViolation('The student is already enrolled; promote or transfer them instead');
  }
  const { year } = await loadPlace(tx, ctx.schoolId, input.academicYearId, input.classId);
  return open(tx, ctx, student, {
    ...input,
    entryType: input.entryType ?? 'NEW',
    startDate: clamp(input.date ?? today(), year),
  });
}

/** Promotion, repetition or class transfer: ends the open enrollment and opens the next one. */
export async function move(tx, ctx, student, input) {
  const current = await openEnrollment(tx, ctx.schoolId, student.id);
  if (!current) throw ruleViolation('The student has no open enrollment');
  const [from, to] = await Promise.all([
    tx.schoolClass.findFirst({
      where: { schoolId: ctx.schoolId, id: current.classId },
      include: { gradeLevel: true, academicYear: true },
    }),
    loadPlace(tx, ctx.schoolId, input.academicYearId, input.classId),
  ]);
  const { year, klass } = to;
  if (input.kind === 'TRANSFER_CLASS') {
    if (year.id !== current.academicYearId) {
      throw ruleViolation('A class transfer stays in the same academic year');
    }
    if (klass.id === current.classId) {
      throw ruleViolation('The student is already in this class; change the section instead');
    }
  } else {
    if (year.startDate <= from.academicYear.startDate) {
      throw ruleViolation('Move the student into a later academic year');
    }
    if (input.kind === 'PROMOTE' && klass.gradeLevel.sequence <= from.gradeLevel.sequence) {
      throw ruleViolation('A promotion must go to a higher grade level');
    }
    if (input.kind === 'REPEAT' && klass.gradeLevelId !== from.gradeLevelId) {
      throw ruleViolation('A repeating student stays in the same grade level');
    }
  }
  const date = clamp(
    input.date ??
      (input.kind === 'TRANSFER_CLASS' ? today() : year.startDate.toISOString().slice(0, 10)),
    year,
  );
  const ended = await close(tx, ctx, current, OUTCOME[input.kind], date);
  const started = await open(
    tx,
    ctx,
    student,
    {
      academicYearId: year.id,
      classId: klass.id,
      sectionId: input.sectionId,
      entryType: ENTRY[input.kind],
      startDate: date,
      note: input.note,
    },
    ended,
  );
  return { ended, started };
}

/** Changes the section inside the current class (the class history itself is untouched). */
export async function setSection(tx, ctx, student, sectionId) {
  const current = await openEnrollment(tx, ctx.schoolId, student.id);
  if (!current) throw ruleViolation('The student has no open enrollment');
  const row = await tx.enrollment.update({
    where: { schoolId_id: { schoolId: ctx.schoolId, id: current.id } },
    data: { sectionId, updatedById: ctx.audit?.userId ?? null },
  });
  await record(tx, ctx, 'enrollment.section', 'enrollment', row, {
    before: presentEnrollment(current),
    after: presentEnrollment(row),
  });
  return row;
}

const STATUS_OF = { WITHDRAW: 'WITHDRAWN', TRANSFER_OUT: 'TRANSFERRED', GRADUATE: 'GRADUATED' };
const OUTCOME_OF = {
  WITHDRAW: 'WITHDRAWN',
  TRANSFER_OUT: 'TRANSFERRED_OUT',
  GRADUATE: 'GRADUATED',
};

/** Withdrawal, transfer out, graduation (ending any open enrollment) and re-activation. */
export async function changeStatus(tx, ctx, student, { action, date }) {
  if (student.archivedAt) throw ruleViolation('An archived student cannot change status');
  let status;
  if (action === 'REACTIVATE') {
    if (student.status === 'ACTIVE') throw ruleViolation('The student is already active');
    status = 'ACTIVE';
  } else {
    if (student.status !== 'ACTIVE') throw ruleViolation('Only an active student can leave');
    const current = await openEnrollment(tx, ctx.schoolId, student.id);
    if (current) await close(tx, ctx, current, OUTCOME_OF[action], date ?? today());
    status = STATUS_OF[action];
  }
  const row = await tx.student.update({
    where: { schoolId_id: { schoolId: ctx.schoolId, id: student.id } },
    data: { status, statusChangedAt: new Date(), updatedById: ctx.audit?.userId ?? null },
  });
  await record(tx, ctx, `student.${action.toLowerCase()}`, 'student', row, {
    before: { status: student.status },
    after: { status },
  });
  return row;
}
