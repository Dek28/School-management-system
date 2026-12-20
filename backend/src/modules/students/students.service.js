import { ERROR_CODES } from '@sms/shared';
import { canSeeStudent, studentScope, studentWhere } from '../access/studentScope.js';
import { withTenant } from '../../database/tenant.js';
import { ApiError } from '../../utils/ApiError.js';
import { mapDbError } from '../academics/academics.service.js';
import {
  addGuardian,
  changeStatus,
  createStudent,
  enrol,
  move,
  openEnrollment,
  record,
  ruleViolation,
  setSection,
  toDate,
} from './core.js';
import { checkUpload, cleanFileName } from './files.js';
import {
  fullName,
  presentContact,
  presentEnrollment,
  presentFile,
  presentGuardian,
  presentStudent,
} from './present.js';
import { buildWorkbook, safeText } from './xlsx.js';

const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload it and try again.',
  );

const SORTS = {
  name: (o) => [{ lastName: o }, { firstName: o }],
  admissionNo: (o) => [{ admissionNo: o }],
  admissionDate: (o) => [{ admissionDate: o }, { lastName: 'asc' }],
  createdAt: (o) => [{ createdAt: o }],
};

const PLACEMENT_INCLUDE = {
  enrollments: {
    where: { endDate: null },
    take: 1,
    include: {
      class: { select: { name: true, gradeLevel: { select: { name: true, code: true } } } },
      section: { select: { name: true } },
      academicYear: { select: { name: true } },
    },
  },
  duplicateOf: { select: { id: true, admissionNo: true, firstName: true, lastName: true } },
};

function placementOf(row) {
  const e = row.enrollments?.[0];
  return e
    ? {
        enrollmentId: e.id,
        academicYearId: e.academicYearId,
        academicYear: e.academicYear.name,
        classId: e.classId,
        className: `${e.class.gradeLevel.name} – ${e.class.name}`,
        gradeCode: e.class.gradeLevel.code,
        sectionId: e.sectionId,
        sectionName: e.section?.name ?? null,
        since: e.startDate.toISOString().slice(0, 10),
      }
    : null;
}

const presentListItem = (row) => ({
  ...presentStudent(row),
  placement: placementOf(row),
  duplicateOf: row.duplicateOf
    ? {
        id: row.duplicateOf.id,
        admissionNo: row.duplicateOf.admissionNo,
        fullName: `${row.duplicateOf.firstName} ${row.duplicateOf.lastName}`,
      }
    : null,
});

/** Prisma `where` for the list and export filters. */
function listWhere(schoolId, f) {
  const and = [];
  for (const t of (f.q ?? '').split(/\s+/).filter(Boolean)) {
    and.push({
      OR: ['firstName', 'lastName', 'otherNames', 'admissionNo'].map((k) => ({
        [k]: { contains: t, mode: 'insensitive' },
      })),
    });
  }
  if (f.academicYearId || f.classId || f.sectionId || f.gradeLevelId) {
    and.push({
      enrollments: {
        some: {
          endDate: null,
          ...(f.academicYearId && { academicYearId: f.academicYearId }),
          ...(f.classId && { classId: f.classId }),
          ...(f.sectionId && { sectionId: f.sectionId }),
          ...(f.gradeLevelId && { class: { gradeLevelId: f.gradeLevelId } }),
        },
      },
    });
  }
  if (f.unplaced) and.push({ status: 'ACTIVE' }, { enrollments: { none: { endDate: null } } });
  if (f.duplicates) and.push({ duplicateOfId: { not: null } });
  return {
    schoolId,
    ...(f.status && { status: f.status }),
    ...(f.gender && { gender: f.gender }),
    ...(f.archived === 'exclude' && { archivedAt: null }),
    ...(f.archived === 'only' && { archivedAt: { not: null } }),
    ...(and.length && { AND: and }),
  };
}

/**
 * Students of the ACTIVE school: registration, profile, enrollment, guardians, documents, class
 * lists and reports. Writes run in one tenant transaction with their audit entries.
 */
export function createStudentsService({ prisma }) {
  const ctxOf = (req) => ({ schoolId: req.auth.schoolId, audit: req.audit });
  const can = (req, p) => req.auth.permissions.has(p);
  const run = (req, fn, dup) =>
    req
      .tenant((tx) => fn(tx, ctxOf(req)))
      .catch((e) => {
        throw mapDbError(e, dup);
      });
  const runLong = (req, fn) =>
    withTenant(prisma, req.auth.schoolId, (tx) => fn(tx, ctxOf(req)), {
      userId: req.auth.userId,
      timeout: 60000,
    }).catch((e) => {
      throw mapDbError(e);
    });

  async function load(tx, schoolId, id, { archived = false } = {}) {
    const row = await tx.student.findFirst({ where: { schoolId, id } });
    if (!row) throw ApiError.notFound('Student not found');
    if (row.archivedAt && !archived) throw ruleViolation('This student is archived');
    return row;
  }

  const checkVersion = (row, version) => {
    if (version !== undefined && row.version !== version) throw versionConflict();
  };

  // ── Listing, profile ─────────────────────────────────────────────────────────────────────
  async function list(req, q) {
    return req.tenant(async (tx) => {
      const where = {
        AND: [listWhere(req.auth.schoolId, q), studentWhere(await studentScope(tx, req.auth))],
      };
      const [total, rows] = await Promise.all([
        tx.student.count({ where }),
        tx.student.findMany({
          where,
          include: PLACEMENT_INCLUDE,
          orderBy: SORTS[q.sort](q.order),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]);
      return {
        items: rows.map(presentListItem),
        meta: { page: q.page, pageSize: q.pageSize, total },
      };
    });
  }

  async function get(req, id) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const row = await tx.student.findFirst({
        where: { schoolId, id },
        include: PLACEMENT_INCLUDE,
      });
      if (!row) throw ApiError.notFound('Student not found');
      const photo = await tx.studentFile.findFirst({
        where: { schoolId, studentId: id, kind: 'PHOTO', archivedAt: null },
        select: { id: true },
      });
      const out = { ...presentListItem(row), hasPhoto: Boolean(photo) };
      if (can(req, 'students.contacts.read')) {
        const [contact, links] = await Promise.all([
          tx.studentContact.findFirst({ where: { schoolId, studentId: id } }),
          tx.studentGuardian.findMany({
            where: { schoolId, studentId: id },
            include: { guardian: true },
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          }),
        ]);
        out.contact = presentContact(contact);
        out.guardians = links.map((l) => presentGuardian(l.guardian, l));
      }
      return out;
    });
  }

  // ── Registration and changes ─────────────────────────────────────────────────────────────
  async function create(req, input) {
    return run(req, async (tx, ctx) => {
      const row = await createStudent(tx, ctx, input, { source: 'ONLINE', duplicate: 'refuse' });
      let enrollment = null;
      if (input.enrollment) {
        if (!can(req, 'students.enroll')) {
          throw new ApiError(
            403,
            ERROR_CODES.FORBIDDEN,
            'You may register students but not place them in a class',
          );
        }
        enrollment = presentEnrollment(await enrol(tx, ctx, row, input.enrollment));
      }
      return { ...presentStudent(row), enrollment };
    });
  }

  async function update(req, id, input) {
    return run(req, async (tx, ctx) => {
      const row = await load(tx, ctx.schoolId, id);
      checkVersion(row, input.version);
      const { version, contact, ...fields } = input;
      const dob = fields.dateOfBirth ?? row.dateOfBirth.toISOString().slice(0, 10);
      const adm = fields.admissionDate ?? row.admissionDate.toISOString().slice(0, 10);
      if (dob >= adm) throw ruleViolation('The date of birth must be before the admission date');
      const data = {
        ...fields,
        ...(fields.dateOfBirth && { dateOfBirth: toDate(fields.dateOfBirth) }),
        ...(fields.admissionDate && { admissionDate: toDate(fields.admissionDate) }),
        updatedById: ctx.audit.userId,
      };
      const { count } = await tx.student.updateMany({
        where: { schoolId: ctx.schoolId, id, version },
        data,
      });
      if (count !== 1) throw versionConflict();
      if (contact) {
        await tx.studentContact.upsert({
          where: { schoolId_studentId: { schoolId: ctx.schoolId, studentId: id } },
          create: { schoolId: ctx.schoolId, studentId: id, ...contact },
          update: contact,
        });
      }
      const after = await tx.student.findFirst({ where: { schoolId: ctx.schoolId, id } });
      await record(tx, ctx, 'student.update', 'student', after, {
        before: presentStudent(row),
        after: presentStudent(after),
        metadata: { contactChanged: Boolean(contact) },
      });
      return presentStudent(after);
    });
  }

  async function setArchived(req, id, archived, version) {
    return run(req, async (tx, ctx) => {
      const row = await load(tx, ctx.schoolId, id, { archived: true });
      checkVersion(row, version);
      const { count } = await tx.student.updateMany({
        where: { schoolId: ctx.schoolId, id, version: row.version },
        data: { archivedAt: archived ? new Date() : null, updatedById: ctx.audit.userId },
      });
      if (count !== 1) throw versionConflict();
      const after = await tx.student.findFirst({ where: { schoolId: ctx.schoolId, id } });
      await record(tx, ctx, archived ? 'student.archive' : 'student.restore', 'student', after);
      return presentStudent(after);
    });
  }

  async function status(req, id, input) {
    return run(req, async (tx, ctx) => {
      const row = await load(tx, ctx.schoolId, id);
      return presentStudent(await changeStatus(tx, ctx, row, input));
    });
  }

  async function resolveDuplicate(req, id, { action }) {
    return run(req, async (tx, ctx) => {
      const row = await load(tx, ctx.schoolId, id);
      if (!row.duplicateOfId)
        throw ruleViolation('This student is not marked as a possible duplicate');
      const data =
        action === 'KEEP'
          ? { duplicateOfId: null }
          : { duplicateOfId: null, archivedAt: new Date() };
      const after = await tx.student.update({
        where: { schoolId_id: { schoolId: ctx.schoolId, id } },
        data: { ...data, updatedById: ctx.audit.userId },
      });
      await record(tx, ctx, `student.duplicate.${action.toLowerCase()}`, 'student', after, {
        metadata: { duplicateOfId: row.duplicateOfId },
      });
      return presentStudent(after);
    });
  }

  // ── Guardians ────────────────────────────────────────────────────────────────────────────
  async function listGuardians(req, id) {
    return req.tenant(async (tx) => {
      await load(tx, req.auth.schoolId, id, { archived: true });
      const links = await tx.studentGuardian.findMany({
        where: { schoolId: req.auth.schoolId, studentId: id },
        include: { guardian: true },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
      });
      return links.map((l) => presentGuardian(l.guardian, l));
    });
  }

  async function searchGuardians(req, { q }) {
    return req.tenant(async (tx) => {
      const rows = await tx.guardian.findMany({
        where: {
          schoolId: req.auth.schoolId,
          archivedAt: null,
          OR: [{ fullName: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }],
        },
        orderBy: { fullName: 'asc' },
        take: 20,
      });
      return rows.map((g) => presentGuardian(g));
    });
  }

  async function addStudentGuardian(req, id, input) {
    return run(
      req,
      async (tx, ctx) => {
        const student = await load(tx, ctx.schoolId, id);
        const link = await addGuardian(tx, ctx, student.id, input);
        const g = await tx.guardian.findFirst({
          where: { schoolId: ctx.schoolId, id: link.guardianId },
        });
        return presentGuardian(g, link);
      },
      'This guardian is already linked to the student',
    );
  }

  async function updateStudentGuardian(req, id, guardianId, input) {
    return run(req, async (tx, ctx) => {
      const { schoolId } = ctx;
      await load(tx, schoolId, id);
      const link = await tx.studentGuardian.findFirst({
        where: { schoolId, studentId: id, guardianId },
      });
      if (!link) throw ApiError.notFound('That guardian is not linked to this student');
      if (input.isPrimary) {
        await tx.studentGuardian.updateMany({
          where: { schoolId, studentId: id, isPrimary: true, NOT: { id: link.id } },
          data: { isPrimary: false },
        });
      }
      if (input.relationship !== undefined || input.isPrimary !== undefined) {
        await tx.studentGuardian.update({
          where: { schoolId_id: { schoolId, id: link.id } },
          data: {
            ...(input.relationship !== undefined && { relationship: input.relationship }),
            ...(input.isPrimary !== undefined && { isPrimary: input.isPrimary }),
          },
        });
      }
      if (input.guardian) {
        const { version, ...fields } = input.guardian;
        const { count } = await tx.guardian.updateMany({
          where: { schoolId, id: guardianId, version },
          data: fields,
        });
        if (count !== 1) throw versionConflict();
      }
      await record(
        tx,
        ctx,
        'student.guardian.update',
        'student',
        { id },
        { metadata: { guardianId } },
      );
      const [g, l] = await Promise.all([
        tx.guardian.findFirst({ where: { schoolId, id: guardianId } }),
        tx.studentGuardian.findFirst({ where: { schoolId, id: link.id } }),
      ]);
      return presentGuardian(g, l);
    });
  }

  async function removeStudentGuardian(req, id, guardianId) {
    return run(req, async (tx, ctx) => {
      const { count } = await tx.studentGuardian.deleteMany({
        where: { schoolId: ctx.schoolId, studentId: id, guardianId },
      });
      if (count !== 1) throw ApiError.notFound('That guardian is not linked to this student');
      await record(
        tx,
        ctx,
        'student.guardian.remove',
        'student',
        { id },
        { metadata: { guardianId } },
      );
      return { removed: true };
    });
  }

  // ── Photograph and documents ─────────────────────────────────────────────────────────────
  async function storeFile(tx, ctx, studentId, body, { photo, category, name }) {
    const info = checkUpload(body, { photo });
    if (photo) {
      await tx.studentFile.updateMany({
        where: { schoolId: ctx.schoolId, studentId, kind: 'PHOTO', archivedAt: null },
        data: { archivedAt: new Date() },
      });
    }
    const row = await tx.studentFile.create({
      data: {
        schoolId: ctx.schoolId,
        studentId,
        kind: photo ? 'PHOTO' : 'DOCUMENT',
        category: photo ? 'PHOTO' : category,
        fileName: cleanFileName(name),
        data: body,
        updatedById: ctx.audit.userId,
        ...info,
      },
    });
    await record(
      tx,
      ctx,
      photo ? 'student.photo.set' : 'student.document.add',
      'student',
      { id: studentId },
      {
        metadata: { fileId: row.id, category: row.category, sizeBytes: row.sizeBytes },
      },
    );
    return presentFile(row);
  }

  async function putPhoto(req, id, body) {
    return run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      return storeFile(tx, ctx, id, body, { photo: true, name: 'photo' });
    });
  }

  async function addDocument(req, id, body, { category, name }) {
    return run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      return storeFile(tx, ctx, id, body, { photo: false, category, name });
    });
  }

  async function listFiles(req, id) {
    return req.tenant(async (tx) => {
      await load(tx, req.auth.schoolId, id, { archived: true });
      const rows = await tx.studentFile.findMany({
        where: { schoolId: req.auth.schoolId, studentId: id, kind: 'DOCUMENT', archivedAt: null },
        select: {
          id: true,
          studentId: true,
          kind: true,
          category: true,
          fileName: true,
          contentType: true,
          sizeBytes: true,
          archivedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      return rows.map(presentFile);
    });
  }

  /** Bytes of the current photograph, or of a document by id. */
  async function readFile(req, id, { fileId, photo }) {
    return req.tenant(async (tx) => {
      const file = await tx.studentFile.findFirst({
        where: {
          schoolId: req.auth.schoolId,
          studentId: id,
          archivedAt: null,
          ...(photo ? { kind: 'PHOTO' } : { id: fileId, kind: 'DOCUMENT' }),
        },
      });
      if (!file) throw ApiError.notFound('File not found');
      return file;
    });
  }

  async function archiveFile(req, id, fileId) {
    return run(req, async (tx, ctx) => {
      const { count } = await tx.studentFile.updateMany({
        where: {
          schoolId: ctx.schoolId,
          studentId: id,
          id: fileId,
          kind: 'DOCUMENT',
          archivedAt: null,
        },
        data: { archivedAt: new Date(), updatedById: ctx.audit.userId },
      });
      if (count !== 1) throw ApiError.notFound('File not found');
      await record(
        tx,
        ctx,
        'student.document.archive',
        'student',
        { id },
        { metadata: { fileId } },
      );
      return { archived: true };
    });
  }

  // ── Enrollment ───────────────────────────────────────────────────────────────────────────
  async function history(req, id) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      await load(tx, schoolId, id, { archived: true });
      const rows = await tx.enrollment.findMany({
        where: { schoolId, studentId: id },
        include: {
          academicYear: { select: { name: true } },
          class: { select: { name: true, gradeLevel: { select: { name: true } } } },
          section: { select: { name: true } },
        },
        orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
      });
      return rows.map((r) => ({
        ...presentEnrollment(r),
        academicYear: r.academicYear.name,
        className: `${r.class.gradeLevel.name} – ${r.class.name}`,
        sectionName: r.section?.name ?? null,
      }));
    });
  }

  async function enrolStudent(req, id, input) {
    return run(req, async (tx, ctx) => {
      const student = await load(tx, ctx.schoolId, id);
      return presentEnrollment(await enrol(tx, ctx, student, input));
    });
  }

  async function moveStudent(req, id, input) {
    return run(req, async (tx, ctx) => {
      const student = await load(tx, ctx.schoolId, id);
      const { ended, started } = await move(tx, ctx, student, input);
      return { ended: presentEnrollment(ended), started: presentEnrollment(started) };
    });
  }

  async function bulkMove(req, input) {
    return runLong(req, async (tx, ctx) => {
      const { studentIds, ...rest } = input;
      const unique = [...new Set(studentIds)];
      const done = [];
      for (const sid of unique) {
        const student = await load(tx, ctx.schoolId, sid);
        try {
          const { started } = await move(tx, ctx, student, rest);
          done.push({ studentId: sid, enrollmentId: started.id });
        } catch (err) {
          const e = mapDbError(err);
          throw new ApiError(
            e.status ?? 422,
            e.code ?? ERROR_CODES.RULE_VIOLATION,
            `${fullName(student)} (${student.admissionNo}): ${e.message}`,
          );
        }
      }
      return { moved: done.length, items: done };
    });
  }

  async function changeSection(req, id, { sectionId }) {
    return run(req, async (tx, ctx) => {
      const student = await load(tx, ctx.schoolId, id);
      return presentEnrollment(await setSection(tx, ctx, student, sectionId));
    });
  }

  async function currentEnrollment(req, id) {
    return req.tenant(async (tx) => {
      const e = await openEnrollment(tx, req.auth.schoolId, id);
      return e ? presentEnrollment(e) : null;
    });
  }

  // ── Class lists, reports, export ─────────────────────────────────────────────────────────
  /** Student-level access: throws 404 (never 403) for a student outside the caller's scope. */
  async function assertVisible(req, id) {
    const ok = await req.tenant((tx) => canSeeStudent(tx, req.auth, id));
    if (!ok) throw ApiError.notFound('Student not found');
  }

  async function classList(req, { classId, sectionId }) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const scope = await studentScope(tx, req.auth);
      if (!scope.all && !scope.classIds.includes(classId)) {
        throw ApiError.notFound('Class not found');
      }
      const klass = await tx.schoolClass.findFirst({
        where: { schoolId, id: classId },
        include: {
          gradeLevel: true,
          academicYear: true,
          classTeacher: { include: { user: true } },
        },
      });
      if (!klass) throw ApiError.notFound('Class not found');
      const rows = await tx.enrollment.findMany({
        where: { schoolId, classId, endDate: null, ...(sectionId && { sectionId }) },
        include: { student: true, section: { select: { name: true } } },
      });
      rows.sort((a, b) =>
        `${a.student.lastName} ${a.student.firstName}`.localeCompare(
          `${b.student.lastName} ${b.student.firstName}`,
        ),
      );
      return {
        class: {
          id: klass.id,
          name: `${klass.gradeLevel.name} – ${klass.name}`,
          academicYear: klass.academicYear.name,
          classTeacher: klass.classTeacher?.user?.fullName ?? null,
          capacity: klass.capacity,
        },
        students: rows.map((e, i) => ({
          number: i + 1,
          id: e.student.id,
          admissionNo: e.student.admissionNo,
          fullName: fullName(e.student),
          gender: e.student.gender,
          section: e.section?.name ?? '',
        })),
      };
    });
  }

  function classListWorkbook(data) {
    return buildWorkbook([
      {
        name: 'Class list',
        widths: [6, 16, 34, 10, 12],
        rows: [
          ['No.', 'Admission no.', 'Name', 'Gender', 'Section'],
          ...data.students.map((s) => [
            s.number,
            s.admissionNo,
            safeText(s.fullName),
            s.gender,
            safeText(s.section),
          ]),
        ],
      },
    ]);
  }

  async function enrollmentReport(req, { academicYearId }) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const years = await tx.academicYear.findMany({
        where: { schoolId },
        orderBy: { startDate: 'desc' },
      });
      const year = academicYearId
        ? years.find((y) => y.id === academicYearId)
        : (years.find((y) => y.status === 'ACTIVE') ?? years[0]);
      if (academicYearId && !year) throw ApiError.notFound('Academic year not found');
      if (!year) return { academicYear: null, classes: [], totals: null, movements: [] };
      const [classes, open, moves] = await Promise.all([
        tx.schoolClass.findMany({
          where: { schoolId, academicYearId: year.id, archivedAt: null },
          include: {
            gradeLevel: true,
            sections: { where: { archivedAt: null }, orderBy: { name: 'asc' } },
          },
        }),
        tx.enrollment.findMany({
          where: { schoolId, academicYearId: year.id, endDate: null },
          select: { classId: true, sectionId: true, student: { select: { gender: true } } },
        }),
        tx.enrollment.groupBy({
          by: ['entryType', 'outcome'],
          where: { schoolId, academicYearId: year.id },
          _count: { _all: true },
        }),
      ]);
      const tally = (list) => ({
        total: list.length,
        female: list.filter((e) => e.student.gender === 'FEMALE').length,
        male: list.filter((e) => e.student.gender === 'MALE').length,
        other: list.filter((e) => e.student.gender === 'OTHER').length,
      });
      const rows = classes
        .sort(
          (a, b) => a.gradeLevel.sequence - b.gradeLevel.sequence || a.name.localeCompare(b.name),
        )
        .map((c) => {
          const mine = open.filter((e) => e.classId === c.id);
          return {
            classId: c.id,
            grade: c.gradeLevel.name,
            name: c.name,
            capacity: c.capacity,
            ...tally(mine),
            sections: c.sections.map((s) => ({
              id: s.id,
              name: s.name,
              capacity: s.capacity,
              ...tally(mine.filter((e) => e.sectionId === s.id)),
            })),
          };
        });
      return {
        academicYear: { id: year.id, name: year.name, status: year.status },
        classes: rows,
        totals: tally(open),
        movements: moves.map((m) => ({
          entryType: m.entryType,
          outcome: m.outcome,
          count: m._count._all,
        })),
      };
    });
  }

  async function exportWorkbook(req, filters) {
    const includeContacts = can(req, 'students.contacts.read');
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const rows = await tx.student.findMany({
        where: listWhere(schoolId, filters),
        include: { ...PLACEMENT_INCLUDE, ...(includeContacts && { contact: true }) },
        orderBy: SORTS[filters.sort](filters.order),
        take: 5001,
      });
      if (rows.length > 5000)
        throw ruleViolation('Too many students to export at once; narrow the filters');
      const head = [
        'Admission no.',
        'First name',
        'Other names',
        'Last name',
        'Date of birth',
        'Gender',
        'Admission date',
        'Status',
        'Academic year',
        'Class',
        'Section',
        ...(includeContacts
          ? [
              'Address',
              'Phone',
              'E-mail',
              'Previous school',
              'Emergency contact',
              'Emergency phone',
            ]
          : []),
      ];
      const body = rows.map((r) => {
        const p = placementOf(r);
        return [
          r.admissionNo,
          safeText(r.firstName),
          safeText(r.otherNames ?? ''),
          safeText(r.lastName),
          r.dateOfBirth.toISOString().slice(0, 10),
          r.gender,
          r.admissionDate.toISOString().slice(0, 10),
          r.status,
          p?.academicYear ?? '',
          safeText(p?.className ?? ''),
          safeText(p?.sectionName ?? ''),
          ...(includeContacts
            ? [
                r.contact?.address,
                r.contact?.phone,
                r.contact?.email,
                r.contact?.previousSchool,
                r.contact?.emergencyName,
                r.contact?.emergencyPhone,
              ].map((v) => safeText(v ?? ''))
            : []),
        ];
      });
      await record(
        tx,
        ctxOf(req),
        'students.export',
        'student',
        { id: schoolId },
        {
          metadata: { rows: rows.length, includeContacts },
        },
      );
      return buildWorkbook([
        { name: 'Students', widths: head.map(() => 18), rows: [head, ...body] },
      ]);
    });
  }

  return {
    list,
    get,
    create,
    update,
    setArchived,
    status,
    resolveDuplicate,
    listGuardians,
    searchGuardians,
    addStudentGuardian,
    updateStudentGuardian,
    removeStudentGuardian,
    putPhoto,
    addDocument,
    listFiles,
    readFile,
    archiveFile,
    history,
    enrolStudent,
    moveStudent,
    bulkMove,
    changeSection,
    currentEnrollment,
    assertVisible,
    classList,
    classListWorkbook,
    enrollmentReport,
    exportWorkbook,
    // for the import module
    _run: run,
    _runLong: runLong,
  };
}
