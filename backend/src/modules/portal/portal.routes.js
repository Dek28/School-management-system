import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';

const idParams = z.object({ studentId: z.string().uuid() }).strict();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const range = z
  .object({ from: day, to: day })
  .strict()
  .refine((q) => q.from <= q.to, 'The start date must not be after the end date')
  .refine(
    (q) => Date.parse(q.to) - Date.parse(q.from) <= 400 * 86_400_000,
    'Choose at most 13 months',
  );

/** /api/v1/portal — a student's own record and a parent's verified children. Never cached. */
export function createPortalRoutes({ portalService: svc, authenticate }) {
  const router = Router();
  router.use(authenticate, requirePermission('portal.view'));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const send = (path, schemas, fn) =>
    router.get(
      path,
      validate(schemas),
      handle(async (req, res) => sendOk(res, await fn(req))),
    );
  const sid = (req) => req.validated.params.studentId;

  send('/people', {}, (req) => svc.people(req));
  send('/students/:studentId/profile', { params: idParams }, (req) => svc.profile(req, sid(req)));
  send('/students/:studentId/overview', { params: idParams }, (req) => svc.overview(req, sid(req)));
  send('/students/:studentId/attendance', { params: idParams, query: range }, (req) =>
    svc.attendance(req, sid(req), req.validated.query),
  );
  return router;
}
