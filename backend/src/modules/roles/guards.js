import { ERROR_CODES } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';

/**
 * Privilege-escalation guard: a user may only grant, remove or exercise power over permissions
 * they hold themselves. Without it, anyone with `users.manage` could hand themselves (or a friend)
 * the School Administrator role.
 */
export function assertHoldsAll(actorPermissions, codes, message) {
  const missing = [...codes].filter((c) => !actorPermissions.has(c));
  if (missing.length) {
    throw new ApiError(
      403,
      ERROR_CODES.FORBIDDEN,
      message ?? 'You cannot grant or change permissions you do not hold yourself',
      { missingPermissions: missing.sort() },
    );
  }
}

/** Loads non-archived roles of the current school by id; ids of other schools are invisible (RLS). */
export async function loadRoles(tx, schoolId, roleIds) {
  const unique = [...new Set(roleIds)];
  const roles = await tx.role.findMany({
    where: { schoolId, id: { in: unique }, archivedAt: null },
    select: { id: true, key: true, name: true, permissions: { select: { permissionCode: true } } },
  });
  if (roles.length !== unique.length) {
    throw new ApiError(422, ERROR_CODES.VALIDATION_ERROR, 'Validation failed', [
      { path: 'roleIds', message: 'One or more roles do not exist in this school' },
    ]);
  }
  return roles;
}

export const permissionsOf = (roles) =>
  new Set(roles.flatMap((r) => r.permissions.map((p) => p.permissionCode)));

/** Active memberships that hold the SCHOOL_ADMIN system role. */
export function countActiveAdmins(tx, schoolId) {
  return tx.schoolMembership.count({
    where: {
      schoolId,
      status: 'ACTIVE',
      userRoles: { some: { role: { key: 'SCHOOL_ADMIN', archivedAt: null } } },
    },
  });
}
