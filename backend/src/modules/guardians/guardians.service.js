import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { mapDbError } from '../academics/academics.service.js';
import { addGuardian, record, ruleViolation } from '../students/core.js';
import { fullName, presentGuardian } from '../students/present.js';

const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload and try again.',
  );

const studentInclude = {
  student: {
    include: {
      enrollments: {
        where: { endDate: null },
        include: { class: { include: { gradeLevel: true } }, academicYear: true },
      },
    },
  },
};

const presentChild = (link) => {
  const s = link.student;
  const e = s.enrollments[0];
  return {
    studentId: s.id,
    admissionNo: s.admissionNo,
    fullName: fullName(s),
    status: s.status,
    className: e ? `${e.class.gradeLevel.name} – ${e.class.name}` : null,
    academicYear: e?.academicYear.name ?? null,
    relationship: link.relationship,
    isPrimary: link.isPrimary,
    isEmergencyContact: link.isEmergencyContact,
    verified: Boolean(link.verifiedAt),
    verifiedAt: link.verifiedAt?.toISOString() ?? null,
  };
};

/**
 * Parents and guardians of the ACTIVE school. A guardian may have many children and a child many
 * guardians. A guardian's login sees a child only after the school has verified that link.
 */
export function createGuardiansService({ usersService }) {
  const run = (req, fn, duplicateMessage) =>
    req
      .tenant((tx) => fn(tx, { schoolId: req.auth.schoolId, audit: req.audit }))
      .catch((e) => {
        throw mapDbError(e, duplicateMessage);
      });

  async function load(tx, schoolId, id, { archived = false } = {}) {
    const g = await tx.guardian.findFirst({ where: { schoolId, id } });
    if (!g) throw ApiError.notFound('Guardian not found');
    if (g.archivedAt && !archived) throw ruleViolation('This guardian is archived');
    return g;
  }

  async function loadLink(tx, schoolId, guardianId, studentId) {
    const link = await tx.studentGuardian.findFirst({
      where: { schoolId, guardianId, studentId },
    });
    if (!link) throw ApiError.notFound('That student is not linked to this guardian');
    return link;
  }

  async function list(req, q) {
    const { schoolId } = req.auth;
    const where = {
      schoolId,
      archivedAt: q.archived === 'only' ? { not: null } : null,
      ...(q.unverified === 'true' && { students: { some: { verifiedAt: null } } }),
      ...(q.q && {
        OR: ['fullName', 'phone', 'email'].map((k) => ({
          [k]: { contains: q.q, mode: 'insensitive' },
        })),
      }),
    };
    return req.tenant(async (tx) => {
      const [total, rows] = await Promise.all([
        tx.guardian.count({ where }),
        tx.guardian.findMany({
          where,
          include: { students: { select: { verifiedAt: true } } },
          orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]);
      return {
        items: rows.map((g) => ({
          ...presentGuardian(g),
          children: g.students.length,
          unverified: g.students.filter((s) => !s.verifiedAt).length,
        })),
        meta: { page: q.page, pageSize: q.pageSize, total },
      };
    });
  }

  async function get(req, id) {
    return req.tenant(async (tx) => {
      const { schoolId } = req.auth;
      const g = await load(tx, schoolId, id, { archived: true });
      const [links, account] = await Promise.all([
        tx.studentGuardian.findMany({
          where: { schoolId, guardianId: id },
          include: studentInclude,
          orderBy: { createdAt: 'asc' },
        }),
        g.membershipId
          ? tx.schoolMembership.findFirst({
              where: { schoolId, id: g.membershipId },
              select: { id: true, status: true, user: { select: { email: true } } },
            })
          : null,
      ]);
      return {
        ...presentGuardian(g),
        archivedAt: g.archivedAt?.toISOString() ?? null,
        children: links.map(presentChild),
        account: account
          ? { membershipId: account.id, status: account.status, email: account.user.email }
          : null,
      };
    });
  }

  /** The signed-in parent's own children: verified links only. */
  async function myChildren(req) {
    const { schoolId, membershipId } = req.auth;
    return req.tenant(async (tx) => {
      const links = await tx.studentGuardian.findMany({
        where: {
          schoolId,
          verifiedAt: { not: null },
          guardian: { membershipId, archivedAt: null },
        },
        include: studentInclude,
        orderBy: { createdAt: 'asc' },
      });
      return links.map(presentChild);
    });
  }

  async function create(req, input) {
    return run(req, async (tx, ctx) => {
      const g = await tx.guardian.create({
        data: { ...input, schoolId: ctx.schoolId, updatedById: ctx.audit.userId },
      });
      await record(tx, ctx, 'guardian.create', 'guardian', g, {
        after: { fullName: g.fullName },
      });
      return presentGuardian(g);
    });
  }

  async function update(req, id, { version, ...input }) {
    return run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      const { count } = await tx.guardian.updateMany({
        where: { schoolId: ctx.schoolId, id, version },
        data: { ...input, updatedById: ctx.audit.userId },
      });
      if (count !== 1) throw versionConflict();
      const g = await load(tx, ctx.schoolId, id);
      await record(tx, ctx, 'guardian.update', 'guardian', g, {
        metadata: { changed: Object.keys(input) },
      });
      return presentGuardian(g);
    });
  }

  /** Archiving a guardian also ends their account's access to the children. */
  async function setArchived(req, id, archived) {
    return run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id, { archived: true });
      const g = await tx.guardian.update({
        where: { schoolId_id: { schoolId: ctx.schoolId, id } },
        data: { archivedAt: archived ? new Date() : null, updatedById: ctx.audit.userId },
      });
      await record(tx, ctx, archived ? 'guardian.archive' : 'guardian.restore', 'guardian', g);
      return presentGuardian(g);
    });
  }

  // ── Children ─────────────────────────────────────────────────────────────────────────────
  async function linkChild(req, id, { studentId, isEmergencyContact, ...input }) {
    await run(
      req,
      async (tx, ctx) => {
        await load(tx, ctx.schoolId, id);
        const student = await tx.student.findFirst({
          where: { schoolId: ctx.schoolId, id: studentId, archivedAt: null },
        });
        if (!student) throw ruleViolation('That student does not exist');
        const link = await addGuardian(tx, ctx, studentId, { ...input, guardianId: id });
        if (isEmergencyContact) {
          await tx.studentGuardian.update({
            where: { schoolId_id: { schoolId: ctx.schoolId, id: link.id } },
            data: { isEmergencyContact: true },
          });
        }
      },
      'This guardian is already linked to that student',
    );
    return get(req, id);
  }

  async function updateChild(req, id, studentId, input) {
    await run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      const link = await loadLink(tx, ctx.schoolId, id, studentId);
      // A different relationship is a different claim: it has to be verified again.
      const reset = input.relationship && input.relationship !== link.relationship;
      await tx.studentGuardian.update({
        where: { schoolId_id: { schoolId: ctx.schoolId, id: link.id } },
        data: {
          ...input,
          ...(reset && { verifiedAt: null, verifiedById: null }),
          updatedById: ctx.audit.userId,
        },
      });
      await record(
        tx,
        ctx,
        'guardian.child.update',
        'guardian',
        { id },
        {
          metadata: { studentId, ...input, verificationReset: Boolean(reset) },
        },
      );
    });
    return get(req, id);
  }

  async function unlinkChild(req, id, studentId) {
    await run(req, async (tx, ctx) => {
      const link = await loadLink(tx, ctx.schoolId, id, studentId);
      await tx.studentGuardian.delete({
        where: { schoolId_id: { schoolId: ctx.schoolId, id: link.id } },
      });
      await record(
        tx,
        ctx,
        'guardian.child.remove',
        'guardian',
        { id },
        {
          metadata: { studentId },
        },
      );
    });
    return get(req, id);
  }

  async function verifyChild(req, id, studentId, verified) {
    await run(req, async (tx, ctx) => {
      await load(tx, ctx.schoolId, id);
      const link = await loadLink(tx, ctx.schoolId, id, studentId);
      await tx.studentGuardian.update({
        where: { schoolId_id: { schoolId: ctx.schoolId, id: link.id } },
        data: {
          verifiedAt: verified ? new Date() : null,
          verifiedById: verified ? ctx.audit.userId : null,
          updatedById: ctx.audit.userId,
        },
      });
      await record(
        tx,
        ctx,
        verified ? 'guardian.child.verify' : 'guardian.child.unverify',
        'guardian',
        { id },
        { metadata: { studentId } },
      );
    });
    return get(req, id);
  }

  // ── Account ──────────────────────────────────────────────────────────────────────────────
  async function attach(tx, ctx, id, membershipId, how) {
    await tx.guardian.update({
      where: { schoolId_id: { schoolId: ctx.schoolId, id } },
      data: { membershipId, updatedById: ctx.audit.userId },
    });
    await record(
      tx,
      ctx,
      `guardian.account.${how}`,
      'guardian',
      { id },
      {
        metadata: { membershipId },
      },
    );
  }

  async function linkAccount(req, id, input) {
    const inUse = 'That account is already linked to another guardian';
    const assertFree = (g) => {
      if (g.membershipId) throw ruleViolation('This guardian already has an account');
    };
    if (input.mode === 'link') {
      await run(
        req,
        async (tx, ctx) => {
          assertFree(await load(tx, ctx.schoolId, id));
          const m = await tx.schoolMembership.findFirst({
            where: { schoolId: ctx.schoolId, id: input.membershipId },
            include: { guardian: true },
          });
          if (!m) throw ruleViolation('That user is not a member of this school');
          if (m.guardian) throw ruleViolation(inUse);
          await attach(tx, ctx, id, m.id, 'link');
        },
        inUse,
      );
    } else {
      const { guardian, parentRoleId } = await req.tenant(async (tx) => {
        const g = await load(tx, req.auth.schoolId, id);
        assertFree(g);
        const role = await tx.role.findFirst({
          where: { schoolId: req.auth.schoolId, key: 'PARENT' },
          select: { id: true },
        });
        return { guardian: g, parentRoleId: role?.id };
      });
      const email = input.email ?? guardian.email;
      if (!email) throw ruleViolation('Enter an e-mail address for the invitation');
      const membership = await usersService.invite(req, {
        email: email.toLowerCase(),
        fullName: guardian.fullName,
        roleIds: [parentRoleId],
      });
      await run(req, (tx, ctx) => attach(tx, ctx, id, membership.id, 'invite'), inUse);
    }
    return get(req, id);
  }

  async function unlinkAccount(req, id) {
    await run(req, async (tx, ctx) => {
      const g = await load(tx, ctx.schoolId, id, { archived: true });
      if (!g.membershipId) throw ruleViolation('There is no linked account');
      await attach(tx, ctx, id, null, 'unlink');
    });
    return get(req, id);
  }

  return {
    list,
    get,
    myChildren,
    create,
    update,
    setArchived,
    linkChild,
    updateChild,
    unlinkChild,
    verifyChild,
    linkAccount,
    unlinkAccount,
  };
}
