import { Router } from 'express';
import { z } from 'zod';
import { SCHOOL_PERMISSIONS } from '@sms/shared';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';

// Only SCHOOL permissions can ever be put in a school role; platform codes are rejected here.
const permissionList = z
  .array(z.enum(SCHOOL_PERMISSIONS))
  .max(SCHOOL_PERMISSIONS.length)
  .transform((codes) => [...new Set(codes)]);

const createRoleSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional(),
    permissions: permissionList,
  })
  .strict();

const updateRoleSchema = z
  .object({
    version: z.number().int().min(1),
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: permissionList.optional(),
  })
  .strict();

const idParams = z.object({ id: z.string().uuid() });

/** /api/v1/roles and /api/v1/permissions */
export function createRolesRoutes({ rolesService, authenticate }) {
  const roles = Router();
  roles.use(authenticate);

  roles.get(
    '/',
    requirePermission('roles.read'),
    handle(async (req, res) => sendOk(res, await rolesService.list(req))),
  );
  roles.get(
    '/:id',
    requirePermission('roles.read'),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await rolesService.get(req, req.validated.params.id))),
  );
  roles.post(
    '/',
    requirePermission('roles.manage'),
    validate({ body: createRoleSchema }),
    handle(async (req, res) => {
      sendOk(res, await rolesService.create(req, req.validated.body), { status: 201 });
    }),
  );
  roles.patch(
    '/:id',
    requirePermission('roles.manage'),
    validate({ params: idParams, body: updateRoleSchema }),
    handle(async (req, res) => {
      sendOk(res, await rolesService.update(req, req.validated.params.id, req.validated.body));
    }),
  );
  roles.delete(
    '/:id',
    requirePermission('roles.manage'),
    validate({ params: idParams }),
    handle(async (req, res) =>
      sendOk(res, await rolesService.remove(req, req.validated.params.id)),
    ),
  );

  const permissions = Router();
  permissions.use(authenticate);
  permissions.get('/', requirePermission('roles.read'), (_req, res) =>
    sendOk(res, rolesService.listPermissions()),
  );

  return { roles, permissions };
}
