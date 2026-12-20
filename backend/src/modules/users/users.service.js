import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { toCsv } from '../../utils/csv.js';
import { auditSchool } from '../audit/audit.service.js';
import { createInvitation } from '../auth/auth.service.js';
import { assertHoldsAll, countActiveAdmins, loadRoles, permissionsOf } from '../roles/guards.js';

const membershipSelect = {
  id: true,
  status: true,
  version: true,
  createdAt: true,
  branchId: true,
  user: { select: { id: true, email: true, fullName: true, status: true } },
  userRoles: {
    where: { role: { archivedAt: null } },
    select: {
      role: {
        select: {
          id: true,
          key: true,
          name: true,
          permissions: { select: { permissionCode: true } },
        },
      },
    },
  },
};

function present(m) {
  return {
    id: m.id,
    userId: m.user.id,
    email: m.user.email,
    fullName: m.user.fullName,
    status: m.status,
    branchId: m.branchId,
    roles: m.userRoles.map(({ role }) => ({ id: role.id, key: role.key, name: role.name })),
    createdAt: m.createdAt,
    version: m.version,
  };
}

const isAdmin = (m) =>
  m.status === 'ACTIVE' && m.userRoles.some((ur) => ur.role.key === 'SCHOOL_ADMIN');

const conflict = (message, code = ERROR_CODES.CONFLICT) => new ApiError(409, code, message);

/**
 * School user management. Every method receives `req` and works only through `req.tenant()`,
 * so all reads and writes are confined to the session's active school by RLS.
 */
export function createUsersService({ authService }) {
  async function loadMembership(tx, schoolId, id) {
    const m = await tx.schoolMembership.findFirst({
      where: { schoolId, id },
      select: membershipSelect,
    });
    if (!m) throw ApiError.notFound('User not found');
    return m;
  }

  /** The actor must hold every permission the target currently has (no power over superiors). */
  function assertPowerOver(req, target) {
    assertHoldsAll(
      req.auth.permissions,
      permissionsOf(target.userRoles.map((ur) => ur.role)),
      'You cannot change a user who has permissions you do not hold',
    );
  }

  function whereFor(schoolId, { status, q }) {
    return {
      schoolId,
      ...(status && { status }),
      ...(q && {
        user: {
          OR: [
            { email: { contains: q, mode: 'insensitive' } },
            { fullName: { contains: q, mode: 'insensitive' } },
          ],
        },
      }),
    };
  }

  async function changeStatus(req, id, { version, reason }, to) {
    const { schoolId, userId } = req.auth;
    return req.tenant(async (tx) => {
      const target = await loadMembership(tx, schoolId, id);
      if (target.user.id === userId) throw conflict('You cannot change your own account status');
      assertPowerOver(req, target);
      if (to === 'SUSPENDED' && target.status === 'SUSPENDED')
        throw conflict('User is already suspended');
      if (to === 'ACTIVE' && target.status !== 'SUSPENDED')
        throw conflict('Only suspended users can be reactivated');
      const { count } = await tx.schoolMembership.updateMany({
        where: { schoolId, id, version },
        data: { status: to, updatedById: userId },
      });
      if (count !== 1)
        throw conflict('User was changed by someone else', ERROR_CODES.VERSION_CONFLICT);
      if (to === 'SUSPENDED' && isAdmin(target) && (await countActiveAdmins(tx, schoolId)) === 0) {
        throw conflict('The school must keep at least one active School Administrator');
      }
      const after = await loadMembership(tx, schoolId, id);
      await auditSchool(tx, schoolId, {
        action: to === 'SUSPENDED' ? 'user.suspended' : 'user.reactivated',
        entityType: 'membership',
        entityId: id,
        before: { status: target.status },
        after: { status: to },
        metadata: reason ? { reason } : undefined,
        ...req.audit,
      });
      return present(after);
    });
  }

  return {
    async list(req, { status, q, page, pageSize }) {
      const { schoolId } = req.auth;
      return req.tenant(async (tx) => {
        const where = whereFor(schoolId, { status, q });
        const [total, rows] = await Promise.all([
          tx.schoolMembership.count({ where }),
          tx.schoolMembership.findMany({
            where,
            select: membershipSelect,
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        ]);
        return { items: rows.map(present), meta: { page, pageSize, total } };
      });
    },

    async get(req, id) {
      return req.tenant(async (tx) => present(await loadMembership(tx, req.auth.schoolId, id)));
    },

    async invite(req, { email, fullName, roleIds }) {
      const { schoolId, userId } = req.auth;
      const { membership, token } = await req.tenant(async (tx) => {
        const roles = await loadRoles(tx, schoolId, roleIds);
        assertHoldsAll(req.auth.permissions, permissionsOf(roles));
        const user = await tx.user.upsert({
          where: { email },
          create: { email, fullName },
          update: {},
          select: { id: true },
        });
        const existing = await tx.schoolMembership.findUnique({
          where: { schoolId_userId: { schoolId, userId: user.id } },
          select: { id: true },
        });
        if (existing) throw conflict('This person is already a user of this school');
        const main = await tx.schoolBranch.findFirst({
          where: { schoolId, isMain: true, archivedAt: null },
          select: { id: true },
        });
        const created = await tx.schoolMembership.create({
          data: {
            schoolId,
            userId: user.id,
            branchId: main?.id ?? null,
            status: 'INVITED',
            createdById: userId,
            updatedById: userId,
          },
          select: { id: true },
        });
        await tx.userRole.createMany({
          data: roles.map((r) => ({
            schoolId,
            membershipId: created.id,
            roleId: r.id,
            createdById: userId,
          })),
        });
        const invitationToken = await createInvitation(tx, {
          schoolId,
          membershipId: created.id,
          actorUserId: userId,
        });
        const full = await loadMembership(tx, schoolId, created.id);
        await auditSchool(tx, schoolId, {
          action: 'user.invited',
          entityType: 'membership',
          entityId: created.id,
          after: { email, fullName, roles: roles.map((r) => r.key) },
          ...req.audit,
        });
        return { membership: full, token: invitationToken };
      });
      // E-mail only after the transaction committed; the token never appears in the response.
      await authService.sendInvitationEmail({
        to: email,
        fullName: membership.user.fullName,
        schoolName: req.auth.school.name,
        token,
      });
      return present(membership);
    },

    async resendInvitation(req, id) {
      const { schoolId, userId } = req.auth;
      const { membership, token } = await req.tenant(async (tx) => {
        const target = await loadMembership(tx, schoolId, id);
        if (target.status !== 'INVITED')
          throw conflict('This user has already accepted the invitation');
        assertPowerOver(req, target);
        const t = await createInvitation(tx, { schoolId, membershipId: id, actorUserId: userId });
        await auditSchool(tx, schoolId, {
          action: 'user.invitation.resent',
          entityType: 'membership',
          entityId: id,
          ...req.audit,
        });
        return { membership: target, token: t };
      });
      await authService.sendInvitationEmail({
        to: membership.user.email,
        fullName: membership.user.fullName,
        schoolName: req.auth.school.name,
        token,
      });
      return { sent: true };
    },

    async setRoles(req, id, { roleIds, version }) {
      const { schoolId, userId } = req.auth;
      return req.tenant(async (tx) => {
        const target = await loadMembership(tx, schoolId, id);
        if (target.user.id === userId) throw conflict('You cannot change your own roles');
        assertPowerOver(req, target);
        const roles = await loadRoles(tx, schoolId, roleIds);
        assertHoldsAll(req.auth.permissions, permissionsOf(roles));
        // Bump the membership version first: concurrent role edits conflict instead of interleaving.
        const { count } = await tx.schoolMembership.updateMany({
          where: { schoolId, id, version },
          data: { updatedById: userId },
        });
        if (count !== 1)
          throw conflict('User was changed by someone else', ERROR_CODES.VERSION_CONFLICT);
        await tx.userRole.deleteMany({ where: { schoolId, membershipId: id } });
        if (roles.length) {
          await tx.userRole.createMany({
            data: roles.map((r) => ({
              schoolId,
              membershipId: id,
              roleId: r.id,
              createdById: userId,
            })),
          });
        }
        if (isAdmin(target) && (await countActiveAdmins(tx, schoolId)) === 0) {
          throw conflict('The school must keep at least one active School Administrator');
        }
        const after = await loadMembership(tx, schoolId, id);
        await auditSchool(tx, schoolId, {
          action: 'user.roles.changed',
          entityType: 'membership',
          entityId: id,
          before: { roles: target.userRoles.map((ur) => ur.role.key) },
          after: { roles: roles.map((r) => r.key) },
          ...req.audit,
        });
        return present(after);
      });
    },

    suspend: (req, id, input) => changeStatus(req, id, input, 'SUSPENDED'),
    reactivate: (req, id, input) => changeStatus(req, id, input, 'ACTIVE'),

    async exportCsv(req, { status, q }) {
      const { schoolId } = req.auth;
      return req.tenant(async (tx) => {
        const rows = await tx.schoolMembership.findMany({
          where: whereFor(schoolId, { status, q }),
          select: membershipSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 10_000,
        });
        await auditSchool(tx, schoolId, {
          action: 'users.exported',
          entityType: 'membership',
          metadata: { count: rows.length, filters: { status, q } },
          ...req.audit,
        });
        return toCsv(
          ['Full name', 'E-mail', 'Status', 'Roles', 'Added'],
          rows
            .map(present)
            .map((u) => [
              u.fullName,
              u.email,
              u.status,
              u.roles.map((r) => r.name).join('; '),
              u.createdAt,
            ]),
        );
      });
    },
  };
}
