import { Router } from 'express';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import {
  inviteUserSchema,
  listUsersQuery,
  membershipParams,
  setRolesSchema,
  statusChangeSchema,
} from './users.validation.js';

/** /api/v1/users — users of the ACTIVE school (ids are membership ids). */
export function createUsersRoutes({ usersService, authenticate }) {
  const router = Router();
  router.use(authenticate);

  router.get(
    '/',
    requirePermission('users.read'),
    validate({ query: listUsersQuery }),
    handle(async (req, res) => {
      const { items, meta } = await usersService.list(req, req.validated.query);
      sendOk(res, items, { meta });
    }),
  );

  // Declared before '/:id' so "export.csv" is never parsed as an id.
  router.get(
    '/export.csv',
    requirePermission('users.read', 'reports.export'),
    validate({ query: listUsersQuery.omit({ page: true, pageSize: true }) }),
    handle(async (req, res) => {
      const csv = await usersService.exportCsv(req, req.validated.query);
      res
        .status(200)
        .type('text/csv; charset=utf-8')
        .set('Content-Disposition', 'attachment; filename="users.csv"')
        .set('Cache-Control', 'no-store')
        .send(csv);
    }),
  );

  router.post(
    '/invite',
    requirePermission('users.manage'),
    validate({ body: inviteUserSchema }),
    handle(async (req, res) => {
      sendOk(res, await usersService.invite(req, req.validated.body), { status: 201 });
    }),
  );

  router.get(
    '/:id',
    requirePermission('users.read'),
    validate({ params: membershipParams }),
    handle(async (req, res) => sendOk(res, await usersService.get(req, req.validated.params.id))),
  );

  router.put(
    '/:id/roles',
    requirePermission('users.manage'),
    validate({ params: membershipParams, body: setRolesSchema }),
    handle(async (req, res) => {
      sendOk(res, await usersService.setRoles(req, req.validated.params.id, req.validated.body));
    }),
  );

  for (const [path, method] of [
    ['suspend', 'suspend'],
    ['reactivate', 'reactivate'],
  ]) {
    router.post(
      `/:id/${path}`,
      requirePermission('users.manage'),
      validate({ params: membershipParams, body: statusChangeSchema }),
      handle(async (req, res) => {
        sendOk(res, await usersService[method](req, req.validated.params.id, req.validated.body));
      }),
    );
  }

  router.post(
    '/:id/invitation',
    requirePermission('users.manage'),
    validate({ params: membershipParams }),
    handle(async (req, res) => {
      sendOk(res, await usersService.resendInvitation(req, req.validated.params.id), {
        status: 202,
      });
    }),
  );

  return router;
}
