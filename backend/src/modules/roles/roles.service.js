import { ERROR_CODES, PERMISSIONS, SCHOOL_PERMISSIONS } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { auditSchool } from '../audit/audit.service.js';
import { assertHoldsAll } from './guards.js';

const roleSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  isSystem: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  permissions: { select: { permissionCode: true } },
  _count: { select: { userRoles: true } },
};

const present = (r) => ({
  id: r.id,
  key: r.key,
  name: r.name,
  description: r.description,
  isSystem: r.isSystem,
  permissions: r.permissions.map((p) => p.permissionCode).sort(),
  memberCount: r._count.userRoles,
  version: r.version,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const conflict = (message, code = ERROR_CODES.CONFLICT) => new ApiError(409, code, message);

function keyFromName(name) {
  const slug = name
    .normalize('NFKD')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  return `CUSTOM_${slug || 'ROLE'}`;
}

/** Roles of the ACTIVE school. System roles are read-only; schools create custom roles instead. */
export function createRolesService() {
  async function loadRole(tx, schoolId, id) {
    const role = await tx.role.findFirst({
      where: { schoolId, id, archivedAt: null },
      select: roleSelect,
    });
    if (!role) throw ApiError.notFound('Role not found');
    return role;
  }

  async function uniqueKey(tx, schoolId, name) {
    const base = keyFromName(name);
    for (let i = 0; i < 50; i += 1) {
      const key = i === 0 ? base : `${base.slice(0, 36)}_${i + 1}`;
      const taken = await tx.role.findUnique({
        where: { schoolId_key: { schoolId, key } },
        select: { id: true },
      });
      if (!taken) return key;
    }
    throw conflict('Could not generate a unique role key; choose a different name');
  }

  const nameConflict = (err) => {
    if (err?.code === 'P2002') throw conflict('A role with this name already exists');
    throw err;
  };

  return {
    listPermissions() {
      return SCHOOL_PERMISSIONS.map((code) => ({
        code,
        description: PERMISSIONS[code].description,
      }));
    },

    async list(req) {
      const { schoolId } = req.auth;
      return req.tenant(async (tx) => {
        const rows = await tx.role.findMany({
          where: { schoolId, archivedAt: null },
          select: roleSelect,
          orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
        });
        return rows.map(present);
      });
    },

    async get(req, id) {
      return req.tenant(async (tx) => present(await loadRole(tx, req.auth.schoolId, id)));
    },

    async create(req, { name, description, permissions }) {
      const { schoolId, userId } = req.auth;
      assertHoldsAll(req.auth.permissions, permissions);
      return req
        .tenant(async (tx) => {
          const role = await tx.role.create({
            data: {
              schoolId,
              key: await uniqueKey(tx, schoolId, name),
              name,
              description: description ?? null,
              isSystem: false,
              updatedById: userId,
            },
            select: { id: true },
          });
          if (permissions.length) {
            await tx.rolePermission.createMany({
              data: permissions.map((permissionCode) => ({
                schoolId,
                roleId: role.id,
                permissionCode,
              })),
            });
          }
          const created = await loadRole(tx, schoolId, role.id);
          await auditSchool(tx, schoolId, {
            action: 'role.created',
            entityType: 'role',
            entityId: role.id,
            after: present(created),
            ...req.audit,
          });
          return present(created);
        })
        .catch(nameConflict);
    },

    async update(req, id, { version, permissions, ...changes }) {
      const { schoolId, userId } = req.auth;
      return req
        .tenant(async (tx) => {
          const before = await loadRole(tx, schoolId, id);
          if (before.isSystem) {
            throw new ApiError(
              403,
              ERROR_CODES.FORBIDDEN,
              'System roles cannot be changed; create a custom role',
            );
          }
          const current = before.permissions.map((p) => p.permissionCode);
          // Must hold everything the role has now AND everything it will have.
          assertHoldsAll(req.auth.permissions, [...current, ...(permissions ?? [])]);
          const { count } = await tx.role.updateMany({
            where: { schoolId, id, version },
            data: { ...changes, updatedById: userId },
          });
          if (count !== 1)
            throw conflict('Role was changed by someone else', ERROR_CODES.VERSION_CONFLICT);
          if (permissions) {
            await tx.rolePermission.deleteMany({ where: { schoolId, roleId: id } });
            if (permissions.length) {
              await tx.rolePermission.createMany({
                data: permissions.map((permissionCode) => ({
                  schoolId,
                  roleId: id,
                  permissionCode,
                })),
              });
            }
          }
          const after = await loadRole(tx, schoolId, id);
          await auditSchool(tx, schoolId, {
            action: 'role.updated',
            entityType: 'role',
            entityId: id,
            before: present(before),
            after: present(after),
            ...req.audit,
          });
          return present(after);
        })
        .catch(nameConflict);
    },

    async remove(req, id) {
      const { schoolId } = req.auth;
      return req.tenant(async (tx) => {
        const role = await loadRole(tx, schoolId, id);
        if (role.isSystem)
          throw new ApiError(403, ERROR_CODES.FORBIDDEN, 'System roles cannot be deleted');
        assertHoldsAll(
          req.auth.permissions,
          role.permissions.map((p) => p.permissionCode),
        );
        if (role._count.userRoles > 0)
          throw conflict('Remove this role from all users before deleting it');
        await tx.role.delete({ where: { id } }); // role_permissions cascade
        await auditSchool(tx, schoolId, {
          action: 'role.deleted',
          entityType: 'role',
          entityId: id,
          before: present(role),
          ...req.audit,
        });
        return { deleted: true };
      });
    },
  };
}
