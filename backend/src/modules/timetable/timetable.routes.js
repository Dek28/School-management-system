import { Router } from 'express';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import {
  exportQuery,
  idParams,
  lessonSchema,
  lessonUpdateSchema,
  periodSchema,
  periodUpdateSchema,
  rangeQuery,
  settingsSchema,
  substitutionSchema,
  timetableQuery,
} from './timetable.validation.js';

/** /api/v1/timetable — working days, periods, lessons and substitutions. */
export function createTimetableRoutes({ timetableService: svc, authenticate }) {
  const router = Router();
  router.use(authenticate);
  const read = requirePermission('timetable.read');
  const manage = requirePermission('timetable.manage');

  const send = (method, path, guard, schemas, fn, status) =>
    router[method](
      path,
      guard,
      validate(schemas),
      handle(async (req, res) => sendOk(res, await fn(req), status && { status })),
    );
  const idOf = (req) => req.validated.params.id;

  send('get', '/', read, { query: timetableQuery }, (req) =>
    svc.timetable(req, req.validated.query),
  );
  router.get(
    '/export.pdf',
    read,
    validate({ query: exportQuery }),
    handle(async (req, res) => {
      const pdf = await svc.exportPdf(req, req.validated.query);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="timetable.pdf"',
        'Cache-Control': 'no-store',
      });
      res.send(pdf);
    }),
  );
  send('get', '/options', manage, {}, (req) => svc.options(req));

  send('get', '/settings', read, {}, (req) => svc.getSettings(req));
  send('put', '/settings', manage, { body: settingsSchema }, (req) =>
    svc.saveSettings(req, req.validated.body),
  );

  send('get', '/periods', read, {}, (req) => svc.listPeriods(req));
  send(
    'post',
    '/periods',
    manage,
    { body: periodSchema },
    (req) => svc.createPeriod(req, req.validated.body),
    201,
  );
  send('patch', '/periods/:id', manage, { params: idParams, body: periodUpdateSchema }, (req) =>
    svc.updatePeriod(req, idOf(req), req.validated.body),
  );
  send('delete', '/periods/:id', manage, { params: idParams }, (req) =>
    svc.removePeriod(req, idOf(req)),
  );

  send(
    'post',
    '/lessons',
    manage,
    { body: lessonSchema },
    (req) => svc.createLesson(req, req.validated.body),
    201,
  );
  send('patch', '/lessons/:id', manage, { params: idParams, body: lessonUpdateSchema }, (req) =>
    svc.updateLesson(req, idOf(req), req.validated.body),
  );
  send('delete', '/lessons/:id', manage, { params: idParams }, (req) =>
    svc.removeLesson(req, idOf(req)),
  );

  send('get', '/substitutions', read, { query: rangeQuery }, (req) =>
    svc.listSubstitutions(req, req.validated.query),
  );
  send(
    'post',
    '/substitutions',
    manage,
    { body: substitutionSchema },
    (req) => svc.createSubstitution(req, req.validated.body),
    201,
  );
  send('delete', '/substitutions/:id', manage, { params: idParams }, (req) =>
    svc.removeSubstitution(req, idOf(req)),
  );

  return router;
}
