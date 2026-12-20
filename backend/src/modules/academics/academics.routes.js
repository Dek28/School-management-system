import { Router } from 'express';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import {
  createClassroomSchema,
  createClassSchema,
  createEducationLevelSchema,
  createGradeLevelSchema,
  createSectionSchema,
  createSubjectSchema,
  createTermSchema,
  createYearSchema,
  idParams,
  listQuery,
  rolloverSchema,
  setSubjectsSchema,
  setTeachersSchema,
  structureQuery,
  updateClassroomSchema,
  updateClassSchema,
  updateEducationLevelSchema,
  updateGradeLevelSchema,
  updateSectionSchema,
  updateSubjectSchema,
  updateTermSchema,
  updateYearSchema,
  versionBody,
} from './academics.validation.js';

const READ = 'academics.read';
const MANAGE = 'academics.manage';
const YEARS = 'academics.years.manage';

/**
 * /api/v1/academics — the school's academic structure.
 *   reads   academics.read           structure edits  academics.manage
 *   years   academics.years.manage (create, change, activate, close, roll over)
 * Records are archived, never deleted; a closed academic year is read-only.
 */
export function createAcademicsRoutes({ academicsService: svc, authenticate }) {
  const router = Router();
  router.use(authenticate);

  router.get(
    '/structure',
    requirePermission(READ),
    validate({ query: structureQuery }),
    handle(async (req, res) => sendOk(res, await svc.structure(req, req.validated.query))),
  );

  // ── Academic years ─────────────────────────────────────────────────────────────────────
  router.get(
    '/years',
    requirePermission(READ),
    handle(async (req, res) => sendOk(res, await svc.years.list(req))),
  );
  router.post(
    '/years',
    requirePermission(YEARS),
    validate({ body: createYearSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.years.create(req, req.validated.body), { status: 201 }),
    ),
  );
  router.get(
    '/years/:id',
    requirePermission(READ),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await svc.years.get(req, req.validated.params.id))),
  );
  router.patch(
    '/years/:id',
    requirePermission(YEARS),
    validate({ params: idParams, body: updateYearSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.years.update(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.post(
    '/years/:id/activate',
    requirePermission(YEARS),
    validate({ params: idParams, body: versionBody }),
    handle(async (req, res) =>
      sendOk(res, await svc.years.activate(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.post(
    '/years/:id/close',
    requirePermission(YEARS),
    validate({ params: idParams, body: versionBody }),
    handle(async (req, res) =>
      sendOk(res, await svc.years.close(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.post(
    '/years/:id/rollover',
    requirePermission(YEARS),
    validate({ params: idParams, body: rolloverSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.years.rollover(req, req.validated.params.id, req.validated.body), {
        status: 201,
      }),
    ),
  );
  router.get(
    '/years/:id/calendar',
    requirePermission(READ),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await svc.years.calendar(req, req.validated.params.id))),
  );

  // ── Archive-able resources: list, create, read, change, archive ────────────────────────
  const resource = (path, service, create, update) => {
    router.get(
      `/${path}`,
      requirePermission(READ),
      validate({ query: listQuery }),
      handle(async (req, res) => sendOk(res, await service.list(req, req.validated.query))),
    );
    router.post(
      `/${path}`,
      requirePermission(MANAGE),
      validate({ body: create }),
      handle(async (req, res) =>
        sendOk(res, await service.create(req, req.validated.body), { status: 201 }),
      ),
    );
    router.get(
      `/${path}/:id`,
      requirePermission(READ),
      validate({ params: idParams }),
      handle(async (req, res) => sendOk(res, await service.get(req, req.validated.params.id))),
    );
    router.patch(
      `/${path}/:id`,
      requirePermission(MANAGE),
      validate({ params: idParams, body: update }),
      handle(async (req, res) =>
        sendOk(res, await service.update(req, req.validated.params.id, req.validated.body)),
      ),
    );
    router.post(
      `/${path}/:id/archive`,
      requirePermission(MANAGE),
      validate({ params: idParams, body: versionBody }),
      handle(async (req, res) =>
        sendOk(res, await service.archive(req, req.validated.params.id, req.validated.body)),
      ),
    );
  };
  resource('terms', svc.terms, createTermSchema, updateTermSchema);
  resource(
    'education-levels',
    svc.educationLevels,
    createEducationLevelSchema,
    updateEducationLevelSchema,
  );
  resource('grade-levels', svc.gradeLevels, createGradeLevelSchema, updateGradeLevelSchema);
  resource('classrooms', svc.classrooms, createClassroomSchema, updateClassroomSchema);
  resource('subjects', svc.subjects, createSubjectSchema, updateSubjectSchema);
  resource('classes', svc.classes, createClassSchema, updateClassSchema);
  resource('sections', svc.sections, createSectionSchema, updateSectionSchema);

  // ── Curriculum, class subjects and teachers ────────────────────────────────────────────
  router.get(
    '/grade-levels/:id/subjects',
    requirePermission(READ),
    validate({ params: idParams }),
    handle(async (req, res) =>
      sendOk(res, await svc.curriculum.list(req, req.validated.params.id)),
    ),
  );
  router.put(
    '/grade-levels/:id/subjects',
    requirePermission(MANAGE),
    validate({ params: idParams, body: setSubjectsSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.curriculum.set(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.get(
    '/classes/:id/subjects',
    requirePermission(READ),
    validate({ params: idParams }),
    handle(async (req, res) =>
      sendOk(res, await svc.classSubjects.list(req, req.validated.params.id)),
    ),
  );
  router.put(
    '/classes/:id/subjects',
    requirePermission(MANAGE),
    validate({ params: idParams, body: setSubjectsSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.classSubjects.set(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.post(
    '/classes/:id/apply-curriculum',
    requirePermission(MANAGE),
    validate({ params: idParams }),
    handle(async (req, res) =>
      sendOk(res, await svc.classSubjects.applyCurriculum(req, req.validated.params.id)),
    ),
  );
  router.put(
    '/class-subjects/:id/teachers',
    requirePermission(MANAGE),
    validate({ params: idParams, body: setTeachersSchema }),
    handle(async (req, res) =>
      sendOk(
        res,
        await svc.classSubjects.setTeachers(req, req.validated.params.id, req.validated.body),
      ),
    ),
  );

  return router;
}
