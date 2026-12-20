import express, { Router } from 'express';
import { requirePermission, requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { XLSX_TYPE } from './xlsx.js';
import {
  addGuardianSchema,
  bulkMoveSchema,
  classListQuery,
  createStudentSchema,
  enrolSchema,
  enrollmentReportQuery,
  exportQuery,
  fileParams,
  fileQuery,
  guardianSearchQuery,
  idParams,
  importCommitSchema,
  importPreviewQuery,
  listQuery,
  moveSchema,
  resolveDuplicateSchema,
  sectionSchema,
  statusSchema,
  studentGuardianParams,
  updateGuardianSchema,
  updateStudentSchema,
  versionBody,
} from './students.validation.js';

const READ = 'students.read';
const CONTACTS = 'students.contacts.read';
const ENROLL = 'students.enroll';
const DOCS = 'students.documents';

const rawBody = (limit) => express.raw({ type: () => true, limit });

function sendBytes(res, { bytes, type, name, inline }) {
  res
    .status(200)
    .set({
      'Content-Type': type,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    })
    .end(bytes);
}

/**
 * /api/v1/students — admission, profile, enrollment, guardians, documents, class lists, reports,
 * Excel import and export. Contact details, guardians and documents have their own permissions.
 */
export function createStudentRoutes({ studentsService: svc, importService: imp, authenticate }) {
  const router = Router();
  router.use(authenticate);

  // Resource-level access: every /:id route first checks that the student is within the caller's
  // scope (their classes or verified children, unless they hold students.read.all).
  router.param('id', (req, res, next, value) => {
    if (!/^[0-9a-f-]{36}$/i.test(value)) return next();
    return requireSchool(req, res, (err) => {
      if (err) return next(err);
      return svc
        .assertVisible(req, value)
        .then(() => next())
        .catch(next);
    });
  });

  // ── Fixed paths first ────────────────────────────────────────────────────────────────────
  router.get(
    '/',
    requirePermission(READ),
    validate({ query: listQuery }),
    handle(async (req, res) => {
      const { items, meta } = await svc.list(req, req.validated.query);
      sendOk(res, items, { meta });
    }),
  );
  router.post(
    '/',
    requirePermission('students.create'),
    validate({ body: createStudentSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.create(req, req.validated.body), { status: 201 }),
    ),
  );

  router.get(
    '/export',
    requirePermission('students.export'),
    validate({ query: exportQuery }),
    handle(async (req, res) =>
      sendBytes(res, {
        bytes: await svc.exportWorkbook(req, req.validated.query),
        type: XLSX_TYPE,
        name: 'students.xlsx',
      }),
    ),
  );
  router.get(
    '/class-list',
    requirePermission(READ),
    validate({ query: classListQuery }),
    handle(async (req, res) => {
      const { format, ...q } = req.validated.query;
      const data = await svc.classList(req, q);
      if (format === 'json') return sendOk(res, data);
      if (!req.auth.permissions.has('students.export')) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'You do not have permission to do this' },
        });
      }
      return sendBytes(res, {
        bytes: svc.classListWorkbook(data),
        type: XLSX_TYPE,
        name: 'class-list.xlsx',
      });
    }),
  );
  router.get(
    '/reports/enrollment',
    requirePermission(READ, 'students.read.all'),
    validate({ query: enrollmentReportQuery }),
    handle(async (req, res) => sendOk(res, await svc.enrollmentReport(req, req.validated.query))),
  );
  router.get(
    '/guardians/search',
    requirePermission(CONTACTS),
    validate({ query: guardianSearchQuery }),
    handle(async (req, res) => sendOk(res, await svc.searchGuardians(req, req.validated.query))),
  );

  router.get(
    '/import/template',
    requirePermission('students.import'),
    handle(async (req, res) =>
      sendBytes(res, {
        bytes: imp.template(),
        type: XLSX_TYPE,
        name: 'student-import-template.xlsx',
      }),
    ),
  );
  router.post(
    '/import/preview',
    requirePermission('students.import'),
    rawBody('2mb'),
    validate({ query: importPreviewQuery }),
    handle(async (req, res) => sendOk(res, await imp.preview(req, req.body, req.validated.query))),
  );
  router.post(
    '/import/commit',
    requirePermission('students.import', 'students.create'),
    validate({ body: importCommitSchema }),
    handle(async (req, res) =>
      sendOk(res, await imp.commit(req, req.validated.body), { status: 201 }),
    ),
  );
  router.post(
    '/bulk-enrollment',
    requirePermission(ENROLL),
    validate({ body: bulkMoveSchema }),
    handle(async (req, res) => sendOk(res, await svc.bulkMove(req, req.validated.body))),
  );

  // ── One student ──────────────────────────────────────────────────────────────────────────
  router.get(
    '/:id',
    requirePermission(READ),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await svc.get(req, req.validated.params.id))),
  );
  router.patch(
    '/:id',
    requirePermission('students.update'),
    validate({ params: idParams, body: updateStudentSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.update(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.post(
    '/:id/archive',
    requirePermission('students.archive'),
    validate({ params: idParams, body: versionBody }),
    handle(async (req, res) =>
      sendOk(
        res,
        await svc.setArchived(req, req.validated.params.id, true, req.validated.body.version),
      ),
    ),
  );
  router.post(
    '/:id/restore',
    requirePermission('students.archive'),
    validate({ params: idParams, body: versionBody }),
    handle(async (req, res) =>
      sendOk(
        res,
        await svc.setArchived(req, req.validated.params.id, false, req.validated.body.version),
      ),
    ),
  );
  router.post(
    '/:id/status',
    requirePermission(ENROLL),
    validate({ params: idParams, body: statusSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.status(req, req.validated.params.id, req.validated.body)),
    ),
  );
  router.post(
    '/:id/resolve-duplicate',
    requirePermission('students.update'),
    validate({ params: idParams, body: resolveDuplicateSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.resolveDuplicate(req, req.validated.params.id, req.validated.body)),
    ),
  );

  // ── Guardians ────────────────────────────────────────────────────────────────────────────
  router.get(
    '/:id/guardians',
    requirePermission(CONTACTS),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await svc.listGuardians(req, req.validated.params.id))),
  );
  router.post(
    '/:id/guardians',
    requirePermission('students.update', CONTACTS),
    validate({ params: idParams, body: addGuardianSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.addStudentGuardian(req, req.validated.params.id, req.validated.body), {
        status: 201,
      }),
    ),
  );
  router.patch(
    '/:id/guardians/:guardianId',
    requirePermission('students.update', CONTACTS),
    validate({ params: studentGuardianParams, body: updateGuardianSchema }),
    handle(async (req, res) => {
      const { id, guardianId } = req.validated.params;
      sendOk(res, await svc.updateStudentGuardian(req, id, guardianId, req.validated.body));
    }),
  );
  router.delete(
    '/:id/guardians/:guardianId',
    requirePermission('students.update', CONTACTS),
    validate({ params: studentGuardianParams }),
    handle(async (req, res) => {
      const { id, guardianId } = req.validated.params;
      sendOk(res, await svc.removeStudentGuardian(req, id, guardianId));
    }),
  );

  // ── Photograph and documents ─────────────────────────────────────────────────────────────
  router.get(
    '/:id/photo',
    requirePermission(READ),
    validate({ params: idParams }),
    handle(async (req, res) => {
      const f = await svc.readFile(req, req.validated.params.id, { photo: true });
      sendBytes(res, { bytes: f.data, type: f.contentType, name: f.fileName, inline: true });
    }),
  );
  router.put(
    '/:id/photo',
    requirePermission('students.update'),
    rawBody('2mb'),
    validate({ params: idParams }),
    handle(async (req, res) =>
      sendOk(res, await svc.putPhoto(req, req.validated.params.id, req.body)),
    ),
  );
  router.get(
    '/:id/files',
    requirePermission(DOCS),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await svc.listFiles(req, req.validated.params.id))),
  );
  router.post(
    '/:id/files',
    requirePermission(DOCS),
    rawBody('5mb'),
    validate({ params: idParams, query: fileQuery }),
    handle(async (req, res) =>
      sendOk(
        res,
        await svc.addDocument(req, req.validated.params.id, req.body, req.validated.query),
        {
          status: 201,
        },
      ),
    ),
  );
  router.get(
    '/:id/files/:fileId',
    requirePermission(DOCS),
    validate({ params: fileParams }),
    handle(async (req, res) => {
      const { id, fileId } = req.validated.params;
      const f = await svc.readFile(req, id, { fileId });
      sendBytes(res, { bytes: f.data, type: f.contentType, name: f.fileName, inline: false });
    }),
  );
  router.post(
    '/:id/files/:fileId/archive',
    requirePermission(DOCS),
    validate({ params: fileParams }),
    handle(async (req, res) => {
      const { id, fileId } = req.validated.params;
      sendOk(res, await svc.archiveFile(req, id, fileId));
    }),
  );

  // ── Enrollment ───────────────────────────────────────────────────────────────────────────
  router.get(
    '/:id/enrollments',
    requirePermission(READ),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await svc.history(req, req.validated.params.id))),
  );
  router.post(
    '/:id/enrollments',
    requirePermission(ENROLL),
    validate({ params: idParams, body: enrolSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.enrolStudent(req, req.validated.params.id, req.validated.body), {
        status: 201,
      }),
    ),
  );
  router.post(
    '/:id/enrollments/move',
    requirePermission(ENROLL),
    validate({ params: idParams, body: moveSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.moveStudent(req, req.validated.params.id, req.validated.body), {
        status: 201,
      }),
    ),
  );
  router.put(
    '/:id/enrollments/current/section',
    requirePermission(ENROLL),
    validate({ params: idParams, body: sectionSchema }),
    handle(async (req, res) =>
      sendOk(res, await svc.changeSection(req, req.validated.params.id, req.validated.body)),
    ),
  );

  return router;
}
