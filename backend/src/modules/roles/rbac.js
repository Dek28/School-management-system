import { PERMISSIONS, SYSTEM_ROLES } from '@sms/shared';
import { withTenant } from '../../database/tenant.js';

/**
 * Upserts the code-defined permission catalogue into `permissions`. Idempotent; runs at start-up,
 * in the seed and in test setup. Codes removed from the code base are left in place (a role may
 * still reference them) and simply never checked.
 */
export async function syncPermissionCatalog(db) {
  for (const [code, { description, scope }] of Object.entries(PERMISSIONS)) {
    await db.permission.upsert({
      where: { code },
      create: { code, description, scope },
      update: { description, scope },
    });
  }
}

/**
 * Creates any missing system roles for one school and re-applies their permission templates.
 * `tx` must be a withTenant() transaction for `schoolId`. Returns a map key → role id.
 */
export async function syncSystemRoles(tx, schoolId) {
  const ids = {};
  for (const [key, template] of Object.entries(SYSTEM_ROLES)) {
    const role = await tx.role.upsert({
      where: { schoolId_key: { schoolId, key } },
      create: { schoolId, key, name: template.name, isSystem: true },
      update: { name: template.name, isSystem: true, archivedAt: null },
      select: { id: true },
    });
    ids[key] = role.id;
    const wanted = new Set(template.permissions);
    const current = await tx.rolePermission.findMany({
      where: { schoolId, roleId: role.id },
      select: { permissionCode: true },
    });
    const have = new Set(current.map((r) => r.permissionCode));
    const remove = [...have].filter((c) => !wanted.has(c));
    const add = [...wanted].filter((c) => !have.has(c));
    if (remove.length) {
      await tx.rolePermission.deleteMany({
        where: { schoolId, roleId: role.id, permissionCode: { in: remove } },
      });
    }
    if (add.length) {
      await tx.rolePermission.createMany({
        data: add.map((permissionCode) => ({ schoolId, roleId: role.id, permissionCode })),
      });
    }
  }
  return ids;
}

/** Catalogue + system roles for every school. */
export async function syncRbac(prisma) {
  await syncPermissionCatalog(prisma);
  const schools = await prisma.school.findMany({ select: { id: true } });
  for (const { id } of schools) {
    await withTenant(prisma, id, (tx) => syncSystemRoles(tx, id));
  }
  return schools.length;
}

/** Effective permission codes of a membership (union of its non-archived roles). */
export async function loadMembershipPermissions(tx, schoolId, membershipId) {
  const rows = await tx.rolePermission.findMany({
    where: { schoolId, role: { archivedAt: null, userRoles: { some: { membershipId } } } },
    select: { permissionCode: true },
    distinct: ['permissionCode'],
  });
  return new Set(rows.map((r) => r.permissionCode));
}

/** Role keys of a membership, for display. */
export async function loadMembershipRoles(tx, schoolId, membershipId) {
  const rows = await tx.userRole.findMany({
    where: { schoolId, membershipId, role: { archivedAt: null } },
    select: { role: { select: { id: true, key: true, name: true, isSystem: true } } },
  });
  return rows.map((r) => r.role);
}
