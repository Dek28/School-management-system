import { Router } from 'express';
import { requirePermission, requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import {
  accountSchema,
  childParams,
  createGuardianSchema,
  idParams,
  linkChildSchema,
  listQuery,
  updateChildSchema,
  updateGuardianSchema,
} from './guardians.validation.js';

const READ = 'guardians.read';
const MANAGE = 'guardians.manage';
const VERIFY = 'guardians.verify';
const INVITE = 'guardians.invite';

/** /api/v1/guardians — parents and guardians, their children, verification and accounts. */
export function createGuardianRoutes({ guardiansService: svc, authenticate }) {
  const router = Router();
  router.use(authenticate);

  const send = (method, path, perm, schemas, fn, status = 200) =>
    router[method](
      path,
      requirePermission(perm),
      validate(schemas),
      handle(async (req, res) => sendOk(res, await fn(req), { status })),
    );

  router.get(
    '/',
    requirePermission(READ),
    validate({ query: listQuery }),
    handle(async (req, res) => {
      const { items, meta } = await svc.list(req, req.validated.query);
      sendOk(res, items, { meta });
    }),
  );
  send(
    'post',
    '/',
    MANAGE,
    { body: createGuardianSchema },
    (req) => svc.create(req, req.validated.body),
    201,
  );

  // A signed-in parent's own verified children. No permission: the query is bound to their login.
  router.get(
    '/me/children',
    requireSchool,
    handle(async (req, res) => sendOk(res, await svc.myChildren(req))),
  );

  send('get', '/:id', READ, { params: idParams }, (req) => svc.get(req, req.validated.params.id));
  send('patch', '/:id', MANAGE, { params: idParams, body: updateGuardianSchema }, (req) =>
    svc.update(req, req.validated.params.id, req.validated.body),
  );
  for (const [action, archived] of [
    ['archive', true],
    ['restore', false],
  ]) {
    send('post', `/:id/${action}`, MANAGE, { params: idParams }, (req) =>
      svc.setArchived(req, req.validated.params.id, archived),
    );
  }

  send(
    'post',
    '/:id/children',
    MANAGE,
    { params: idParams, body: linkChildSchema },
    (req) => svc.linkChild(req, req.validated.params.id, req.validated.body),
    201,
  );
  send(
    'patch',
    '/:id/children/:studentId',
    MANAGE,
    { params: childParams, body: updateChildSchema },
    (req) => {
      const { id, studentId } = req.validated.params;
      return svc.updateChild(req, id, studentId, req.validated.body);
    },
  );
  send('delete', '/:id/children/:studentId', MANAGE, { params: childParams }, (req) =>
    svc.unlinkChild(req, req.validated.params.id, req.validated.params.studentId),
  );
  for (const [action, verified] of [
    ['verify', true],
    ['unverify', false],
  ]) {
    send('post', `/:id/children/:studentId/${action}`, VERIFY, { params: childParams }, (req) =>
      svc.verifyChild(req, req.validated.params.id, req.validated.params.studentId, verified),
    );
  }

  send('post', '/:id/account', INVITE, { params: idParams, body: accountSchema }, (req) =>
    svc.linkAccount(req, req.validated.params.id, req.validated.body),
  );
  send('delete', '/:id/account', INVITE, { params: idParams }, (req) =>
    svc.unlinkAccount(req, req.validated.params.id),
  );

  return router;
}
