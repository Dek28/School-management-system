import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { mapDbError } from '../academics/academics.service.js';
import { record, ruleViolation, toDate, today } from '../students/core.js';
import { checkUpload, cleanFileName } from '../students/files.js';
import {
  presentContact,
  presentDepartment,
  presentEmployment,
  presentFile,
  presentQualification,
  presentStaff,
  presentStaffItem,
} from './present.js';
import { LEFT } from './staff.validation.js';

const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload and try again.',
  );
const forbidden = (message) => new ApiError(403, ERROR_CODES.FORBIDDEN, message);

const SORTS = {
  name: (o) => [{ lastName: o }, { firstName: o }, { id: o }],
  employeeNo: (o) => [{ employeeNo: o }],
  employmentDate: (o) => [{ employmentDate: o }, { id: o }],
};

/** `EMP-0001`: one counter per school, incremented atomically. */
async function nextEmployeeNo(tx, schoolId) {
  const [{ n }] = await tx.$queryRaw`
    INSERT INTO number_sequences (school_id, kind, scope_key, next_value)
    VALUES (${schoolId}::uuid, 'employee', '', 2)
    ON CONFLICT (school_id, kind, scope_key)
    DO UPDATE SET next_value = number_sequences.next_value + 1, updated_at = now()
    RETURNING (next_value - 1)::int AS n`;
  return `EMP-${String(n).padStart(4, '0')}`;
}

/** What a login teaches: its class-teacher classes and its class–subject assignments. */
export async function teachingOf(tx, schoolId, membershipId) {
  const classInclude = { gradeLevel: true, academicYear: true };
  const [leads, assignments] = await Promise.all([
    tx.schoolClass.findMany({
      where: { schoolId, classTeacherId: membershipId, archivedAt: null },
      include: classInclude,
    }),
    tx.teacherAssignment.findMany({
      where: { schoolId, membershipId },
      include: { classSubject: { include: { subject: true, class: { include: classInclude } } } },
    }),
  ]);
  const describe = (c) => ({
    classId: c.id,
    className: `${c.gradeLevel.name} – ${c.name}`,
    academicYear: c.academicYear.name,
    yearStatus: c.academicYear.status,
  });
  const classTeacherOf = leads.map(describe);
  const subjects = assignments.map((a) => ({
    assignmentId: a.id,
    classSubjectId: a.classSubjectId,
    subjectId: a.classSubject.subjectId,
    subject: a.classSubject.subject.name,
    ...describe(a.classSubject.class),
  }));
  // Workload counts the years still running; closed years are history.
  const current = (x) => x.yearStatus !== 'CLOSED';
  const live = subjects.filter(current);
  return {
    classTeacherOf,
    subjects,
    workload: {
      classes: new Set([...live, ...classTeacherOf.filter(current)].map((x) => x.classId)).size,
      subjects: new Set(live.map((x) => x.subjectId)).size,
      assignments: live.length,
    },
  };
}

/** Teachers and other staff of the ACTIVE school. */
export function createStaffService({ usersService }) {
  const can = (req, p) => req.auth.permissions.has(p);
  const run = (req, fn, duplicateMessage) =>
    req
      .tenant((tx) => fn(tx, { schoolId: req.auth.schoolId, audit: req.audit }))
      .catch((e) => {
        throw mapDbError(e, duplicateMessage);
      });

  async function load(tx, schoolId, id, { archived = false } = {}) {
    const row = await tx.staffMember.findFirst({
      where: { schoolId, id },
      include: { department: true },
    });
    if (!row) throw ApiError.notFound('Staff member not found');
    if (row.archivedAt && !archived) throw ruleViolation('This staff record is archived');
    return row;
  }

  async function checkDepartment(tx, schoolId, departmentId) {
    if (!departmentId) return;
    const d = await tx.department.findFirst({
      where: { schoolId, id: departmentId, archivedAt: null },
      select: { id: true },
    });
    if (!d) throw ruleViolation('That department does not exist');
  }

  // ── Listing and profile ──────────────────────────────────────────────────────────────────
  async function list(req, q) {
    const and = (q.q ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => ({
        OR: ['firstName', 'lastName', 'otherNames', 'employeeNo'].map((k) => ({
          [k]: { contains: t, mode: 'insensitive' },
        })),
      }));
    const where = {
      schoolId: req.auth.schoolId,
      ...(q.category && { category: q.category }),
      ...(q.status && { status: q.status }),
      ...(q.departmentId && { departmentId: q.departmentId }),
      ...(q.archived === 'exclude' && { archivedAt: null }),
      ...(q.archived === 'only' && { archivedAt: { not: null } }),
      ...(and.length && { AND: and }),
    };
    return req.tenant(async (tx) => {
      const [total, rows] = await Promise.all([
        tx.staffMember.count({ where }),
        tx.staffMember.findMany({
          where,
          include: { department: true },
          orderBy: SORTS[q.sort](q.order),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]);
      return {
        items: rows.map(presentStaffItem),
        meta: { page: q.page, pageSize: q.pageSize, total },
      };
    });
  }

  async function get(req, id) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const row = await load(tx, schoolId, id, { archived: true });
      const [qualifications, employments, photo, account, contact] = await Promise.all([
        tx.staffQualification.findMany({
          where: { schoolId, staffId: id, archivedAt: null },
          orderBy: [{ yearAwarded: 'desc' }, { createdAt: 'asc' }],
        }),
        tx.staffEmployment.findMany({
          where: { schoolId, staffId: id },
          include: { department: true },
          orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        }),
        tx.staffFile.findFirst({
          where: { schoolId, staffId: id, kind: 'PHOTO', archivedAt: null },
          select: { id: true },
        }),
        row.membershipId
          ? tx.schoolMembership.findFirst({
              where: { schoolId, id: row.membershipId },
              select: { id: true, status: true, user: { select: { email: true } } },
            })
          : null,
        can(req, 'staff.contacts.read')
          ? tx.staffContact.findFirst({ where: { schoolId, staffId: id } })
          : null,
      ]);
      return {
        ...presentStaff(row),
        hasPhoto: Boolean(photo),
        qualifications: qualifications.map(presentQualification),
        employments: employments.map(presentEmployment),
        account: account
          ? { membershipId: account.id, status: account.status, email: account.user.email }
          : null,
        teaching: row.membershipId ? await teachingOf(tx, schoolId, row.membershipId) : null,
        ...(can(req, 'staff.contacts.read') && { contact: presentContact(contact) }),
      };
    });
  }

  /** The caller's own classes and subjects (what a teacher is authorised to work with). */
  async function myTeaching(req) {
    return req.tenant((tx) => teachingOf(tx, req.auth.schoolId, req.auth.membershipId));
  }

  // ── Registration and changes ─────────────────────────────────────────────────────────────
  async function create(req, input) {
    const { contact, qualifications, contractType, ...fields } = input;
    if (contact && !can(req, 'staff.contacts.read')) {
      throw forbidden('You may not record contact details');
    }
    if (fields.dateOfBirth && fields.dateOfBirth >= fields.employmentDate) {
      throw ruleViolation('The date of birth must be before the employment date');
    }
    return run(req, async (tx, ctx) => {
      const { schoolId } = ctx;
      await checkDepartment(tx, schoolId, fields.departmentId);
      const row = await tx.staffMember.create({
        data: {
          ...fields,
          schoolId,
          employeeNo: await nextEmployeeNo(tx, schoolId),
          dateOfBirth: fields.dateOfBirth ? toDate(fields.dateOfBirth) : null,
          employmentDate: toDate(fields.employmentDate),
          updatedById: ctx.audit.userId,
        },
        include: { department: true },
      });
      if (contact) {
        await tx.staffContact.create({ data: { schoolId, staffId: row.id, ...contact } });
      }
      await tx.staffEmployment.create({
        data: {
          schoolId,
          staffId: row.id,
          position: fields.jobTitle ?? (fields.category === 'TEACHER' ? 'Teacher' : 'Staff member'),
          departmentId: fields.departmentId ?? null,
          contractType,
          startDate: toDate(fields.employmentDate),
          updatedById: ctx.audit.userId,
        },
      });
      for (const q of qualifications ?? []) {
        await tx.staffQualification.create({ data: { schoolId, staffId: row.id, ...q } });
      }
      await record(tx, ctx, 'staff.create', 'staff', row, { after: presentStaff(row) });
      return presentStaff(row);
    });
  }

  async function update(req, id, input) {
    const { version, contact, ...fields } = input;
    if (contact && !can(req, 'staff.contacts.read')) {
      throw forbidden('You may not change contact details');
    }
    return run(req, async (tx, ctx) => {
      const { schoolId } = ctx;
      const row = await load(tx, schoolId, id);
      await checkDepartment(tx, schoolId, fields.departmentId);
      const dob =
        fields.dateOfBirth === undefined
          ? row.dateOfBirth?.toISOString().slice(0, 10)
          : fields.dateOfBirth;
      if (dob && dob >= row.employmentDate.toISOString().slice(0, 10)) {
        throw ruleViolation('The date of birth must be before the employment date');
      }
      const { count } = await tx.staffMember.updateMany({
        where: { schoolId, id, version },
        data: {
          ...fields,
          ...(fields.dateOfBirth !== undefined && {
            dateOfBirth: fields.dateOfBirth ? toDate(fields.dateOfBirth) : null,
          }),
          updatedById: ctx.audit.userId,
        },
      });
      if (count !== 1) throw versionConflict();
      if (contact) {
        await tx.staffContact.upsert({
          where: { schoolId_staffId: { schoolId, staffId: id } },
          create: { schoolId, staffId: id, ...contact },
          update: contact,
        });
      }
      const after = await load(tx, schoolId, id);
      await record(tx, ctx, 'staff.update', 'staff', after, {
        before: presentStaff(row),
        after: presentStaff(after),
        metadata: { contactChanged: Boolean(contact) },
      });
      return presentStaff(after);
    });
  }

  /**
   * Suspends the login of someone who has left, so their access to school records ends at once.
   * Not done when the caller lacks authority over that account; the caller is told instead.
   */
  async function closeAccount(tx, req, membershipId) {
    const m = await tx.schoolMembership.findFirst({
      where: { schoolId: req.auth.schoolId, id: membershipId },
      include: { userRoles: { include: { role: { include: { permissions: true } } } } },
    });
    if (!m || m.status === 'SUSPENDED') return null;
    const isAdmin = m.userRoles.some((r) => r.role.key === 'SCHOOL_ADMIN');
    const beyondCaller = m.userRoles.some((r) =>
      r.role.permissions.some((p) => !req.auth.permissions.has(p.permissionCode)),
    );
    if (isAdmin || beyondCaller || m.id === req.auth.membershipId) {
      return 'The login account is still active. Ask a school administrator to suspend it.';
    }
    await tx.schoolMembership.update({
      where: { schoolId_id: { schoolId: req.auth.schoolId, id: membershipId } },
      data: { status: 'SUSPENDED', updatedById: req.auth.userId },
    });
    return 'The login account was suspended.';
  }

  async function setStatus(req, id, { status, date, note }) {
    return run(req, async (tx, ctx) => {
      const row = await load(tx, ctx.schoolId, id);
      if (row.status === status) throw ruleViolation('The status is already set to that value');
      if (LEFT.includes(row.status)) {
        throw ruleViolation('This person has left the school; their status cannot change again');
      }
      const effective = date ?? today();
      let accountNotice = null;
      if (LEFT.includes(status)) {
        const open = await tx.staffEmployment.findFirst({
          where: { schoolId: ctx.schoolId, staffId: id, endDate: null },
        });
        if (open) {
          if (toDate(effective) < open.startDate) {
            throw ruleViolation('The date is before the current position started');
          }
          await tx.staffEmployment.update({
            where: { schoolId_id: { schoolId: ctx.schoolId, id: open.id } },
            data: { endDate: toDate(effective), updatedById: ctx.audit.userId },
          });
        }
        if (row.membershipId) accountNotice = await closeAccount(tx, req, row.membershipId);
      }
      await tx.staffMember.update({
        where: { schoolId_id: { schoolId: ctx.schoolId, id } },
        data: { status, statusChangedAt: new Date(), updatedById: ctx.audit.userId },
      });
      const after = await load(tx, ctx.schoolId, id);
      await record(tx, ctx, 'staff.status', 'staff', after, {
        before: { status: row.status },
        after: { status },
        metadata: { date: effective, note: note ?? null },
      });
      return { ...presentStaff(after), accountNotice };
    });
  }

  async function setArchived(req, id, archived, version) {
    return run(req, async (tx, ctx) => {
      const row = await load(tx, ctx.schoolId, id, { archived: true });
      if (version !== undefined && row.version !== version) throw versionConflict();
      if (archived && !LEFT.includes(row.status)) {
        throw ruleViolation('Only someone who has resigned, retired or left can be archived');
      }
      await tx.staffMember.update({
        where: { schoolId_id: { schoolId: ctx.schoolId, id } },
        data: { archivedAt: archived ? new Date() : null, updatedById: ctx.audit.userId },
      });
      const after = await load(tx, ctx.schoolId, id, { archived: true });
      await record(tx, ctx, archived ? 'staff.archive' : 'staff.restore', 'staff', after);
      return presentStaff(after);
    });
  }

  // ── Qualifications ───────────────────────────────────────────────────────────────────────
  async function addQualification(req, id, input) {
    return run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      const q = await tx.staffQualification.create({
        data: { schoolId: ctx.schoolId, staffId: id, updatedById: ctx.audit.userId, ...input },
      });
      await record(tx, ctx, 'staff.qualification.add', 'staff', { id }, { after: input });
      return presentQualification(q);
    });
  }

  async function changeQualification(req, id, qid, data, action) {
    return run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      const { version, ...fields } = data;
      const { count } = await tx.staffQualification.updateMany({
        where: {
          schoolId: ctx.schoolId,
          staffId: id,
          id: qid,
          archivedAt: null,
          ...(version && { version }),
        },
        data: { ...fields, updatedById: ctx.audit.userId },
      });
      if (count !== 1) throw ApiError.notFound('Qualification not found or changed elsewhere');
      await record(
        tx,
        ctx,
        `staff.qualification.${action}`,
        'staff',
        { id },
        {
          metadata: { qualificationId: qid },
        },
      );
      return presentQualification(
        await tx.staffQualification.findFirst({ where: { schoolId: ctx.schoolId, id: qid } }),
      );
    });
  }
  const updateQualification = (req, id, qid, input) =>
    changeQualification(req, id, qid, input, 'update');
  const archiveQualification = (req, id, qid) =>
    changeQualification(req, id, qid, { archivedAt: new Date() }, 'archive');

  // ── Employment records ───────────────────────────────────────────────────────────────────
  /** A new position: closes the current record the day it starts and opens the new one. */
  async function addEmployment(req, id, input) {
    return run(req, async (tx, ctx) => {
      const { schoolId } = ctx;
      const staff = await load(tx, schoolId, id);
      if (LEFT.includes(staff.status)) throw ruleViolation('This person has left the school');
      await checkDepartment(tx, schoolId, input.departmentId);
      const start = toDate(input.startDate);
      const open = await tx.staffEmployment.findFirst({
        where: { schoolId, staffId: id, endDate: null },
      });
      if (open) {
        if (start <= open.startDate) {
          throw ruleViolation('The new position must start after the current one');
        }
        await tx.staffEmployment.update({
          where: { schoolId_id: { schoolId, id: open.id } },
          data: { endDate: start, updatedById: ctx.audit.userId },
        });
      }
      const created = await tx.staffEmployment.create({
        data: {
          schoolId,
          staffId: id,
          position: input.position,
          departmentId: input.departmentId ?? null,
          contractType: input.contractType,
          startDate: start,
          note: input.note ?? null,
          updatedById: ctx.audit.userId,
        },
        include: { department: true },
      });
      await tx.staffMember.update({
        where: { schoolId_id: { schoolId, id } },
        data: {
          jobTitle: input.position,
          departmentId: input.departmentId ?? null,
          updatedById: ctx.audit.userId,
        },
      });
      await record(
        tx,
        ctx,
        'staff.employment.add',
        'staff',
        { id },
        {
          after: presentEmployment(created),
        },
      );
      return presentEmployment(created);
    });
  }

  // ── Login account ────────────────────────────────────────────────────────────────────────
  async function attach(tx, ctx, id, membershipId, how) {
    await tx.staffMember.update({
      where: { schoolId_id: { schoolId: ctx.schoolId, id } },
      data: { membershipId, updatedById: ctx.audit.userId },
    });
    await record(
      tx,
      ctx,
      `staff.account.${how}`,
      'staff',
      { id },
      {
        metadata: { membershipId },
      },
    );
  }

  const assertCanLink = (staff) => {
    if (staff.membershipId) throw ruleViolation('This person already has a linked account');
    if (LEFT.includes(staff.status)) throw ruleViolation('This person has left the school');
  };

  async function linkAccount(req, id, input) {
    const inUse = 'That account is already linked to another staff record';
    if (input.mode === 'link') {
      await run(
        req,
        async (tx, ctx) => {
          assertCanLink(await load(tx, ctx.schoolId, id));
          const m = await tx.schoolMembership.findFirst({
            where: { schoolId: ctx.schoolId, id: input.membershipId },
            include: { staffMember: true },
          });
          if (!m) throw ruleViolation('That user is not a member of this school');
          if (m.staffMember) throw ruleViolation(inUse);
          await attach(tx, ctx, id, m.id, 'link');
        },
        inUse,
      );
    } else {
      // Check everything that can be checked before an invitation e-mail goes out.
      const { staff, email } = await req.tenant(async (tx) => {
        const s = await load(tx, req.auth.schoolId, id);
        assertCanLink(s);
        const contact = await tx.staffContact.findFirst({
          where: { schoolId: req.auth.schoolId, staffId: id },
        });
        return { staff: s, email: input.email ?? contact?.email };
      });
      if (!email) throw ruleViolation('Enter an e-mail address for the invitation');
      // The user service enforces that the caller holds every permission of the roles granted.
      const membership = await usersService.invite(req, {
        email: email.toLowerCase(),
        fullName: `${staff.firstName} ${staff.lastName}`,
        roleIds: input.roleIds,
      });
      await run(req, (tx, ctx) => attach(tx, ctx, id, membership.id, 'invite'), inUse);
    }
    return get(req, id);
  }

  async function unlinkAccount(req, id) {
    await run(req, async (tx, ctx) => {
      const staff = await load(tx, ctx.schoolId, id, { archived: true });
      if (!staff.membershipId) throw ruleViolation('There is no linked account');
      await attach(tx, ctx, id, null, 'unlink');
    });
    return get(req, id);
  }

  // ── Photograph and documents ─────────────────────────────────────────────────────────────
  async function storeFile(req, id, body, { photo, category, name }) {
    return run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      const info = checkUpload(body, { photo });
      if (photo) {
        await tx.staffFile.updateMany({
          where: { schoolId: ctx.schoolId, staffId: id, kind: 'PHOTO', archivedAt: null },
          data: { archivedAt: new Date() },
        });
      }
      const row = await tx.staffFile.create({
        data: {
          schoolId: ctx.schoolId,
          staffId: id,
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
        photo ? 'staff.photo.set' : 'staff.document.add',
        'staff',
        { id },
        {
          metadata: { fileId: row.id, category: row.category, sizeBytes: row.sizeBytes },
        },
      );
      return presentFile(row);
    });
  }

  async function listFiles(req, id) {
    return req.tenant(async (tx) => {
      await load(tx, req.auth.schoolId, id, { archived: true });
      const rows = await tx.staffFile.findMany({
        where: { schoolId: req.auth.schoolId, staffId: id, kind: 'DOCUMENT', archivedAt: null },
        // The bytes are not needed to list.
        select: {
          id: true,
          staffId: true,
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

  async function readFile(req, id, { fileId, photo }) {
    return req.tenant(async (tx) => {
      const file = await tx.staffFile.findFirst({
        where: {
          schoolId: req.auth.schoolId,
          staffId: id,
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
      const { count } = await tx.staffFile.updateMany({
        where: {
          schoolId: ctx.schoolId,
          staffId: id,
          id: fileId,
          kind: 'DOCUMENT',
          archivedAt: null,
        },
        data: { archivedAt: new Date(), updatedById: ctx.audit.userId },
      });
      if (count !== 1) throw ApiError.notFound('File not found');
      await record(tx, ctx, 'staff.document.archive', 'staff', { id }, { metadata: { fileId } });
      return { archived: true };
    });
  }

  // ── Departments ──────────────────────────────────────────────────────────────────────────
  const departmentTaken = 'A department with that code or name already exists';

  async function listDepartments(req) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const [rows, counts] = await Promise.all([
        tx.department.findMany({ where: { schoolId }, orderBy: { name: 'asc' } }),
        tx.staffMember.groupBy({
          by: ['departmentId'],
          where: { schoolId, archivedAt: null },
          _count: { _all: true },
        }),
      ]);
      const count = new Map(counts.map((c) => [c.departmentId, c._count._all]));
      return rows.map((d) => presentDepartment(d, count.get(d.id) ?? 0));
    });
  }

  async function createDepartment(req, input) {
    return run(
      req,
      async (tx, ctx) => {
        const d = await tx.department.create({
          data: { schoolId: ctx.schoolId, updatedById: ctx.audit.userId, ...input },
        });
        await record(tx, ctx, 'department.create', 'department', d, { after: input });
        return presentDepartment(d, 0);
      },
      departmentTaken,
    );
  }

  async function updateDepartment(req, id, { version, ...input }) {
    return run(
      req,
      async (tx, ctx) => {
        const { count } = await tx.department.updateMany({
          where: { schoolId: ctx.schoolId, id, version },
          data: { ...input, updatedById: ctx.audit.userId },
        });
        if (count !== 1) throw versionConflict();
        const d = await tx.department.findFirst({ where: { schoolId: ctx.schoolId, id } });
        await record(tx, ctx, 'department.update', 'department', d, { after: input });
        return presentDepartment(d);
      },
      departmentTaken,
    );
  }

  async function archiveDepartment(req, id, archived) {
    return run(req, async (tx, ctx) => {
      const d = await tx.department.findFirst({ where: { schoolId: ctx.schoolId, id } });
      if (!d) throw ApiError.notFound('Department not found');
      if (archived) {
        const members = await tx.staffMember.count({
          where: { schoolId: ctx.schoolId, departmentId: id, archivedAt: null },
        });
        if (members) throw ruleViolation('Move its staff to another department first');
      }
      const after = await tx.department.update({
        where: { schoolId_id: { schoolId: ctx.schoolId, id } },
        data: { archivedAt: archived ? new Date() : null, updatedById: ctx.audit.userId },
      });
      await record(
        tx,
        ctx,
        archived ? 'department.archive' : 'department.restore',
        'department',
        after,
      );
      return presentDepartment(after);
    });
  }

  return {
    list,
    get,
    myTeaching,
    create,
    update,
    setStatus,
    setArchived,
    addQualification,
    updateQualification,
    archiveQualification,
    addEmployment,
    linkAccount,
    unlinkAccount,
    storeFile,
    listFiles,
    readFile,
    archiveFile,
    listDepartments,
    createDepartment,
    updateDepartment,
    archiveDepartment,
  };
}
