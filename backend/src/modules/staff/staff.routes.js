import express, { Router } from 'express';
import { requirePermission, requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { MAX_DOCUMENT_BYTES, MAX_PHOTO_BYTES } from '../students/files.js';
import {
  accountSchema,
  createStaffSchema,
  departmentSchema,
  employmentSchema,
  fileQuery,
  idParams,
  listQuery,
  qualificationSchema,
  statusSchema,
  subParams,
  updateDepartmentSchema,
  updateQualificationSchema,
  updateStaffSchema,
  versionBody,
} from './staff.validation.js';

const READ = 'staff.read';
const UPDATE = 'staff.update';
const DOCS = 'staff.documents';
const ACCOUNTS = 'staff.accounts';

const rawBody = (limit) => express.raw({ type: () => true, limit });

function sendFile(res, file, inline) {
  res
    .status(200)
    .set({
      'Content-Type': file.contentType,
      'Content-Length': String(file.data.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(file.fileName)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    })
    .end(Buffer.from(file.data));
}

/** /api/v1/staff — teachers and staff, their records, accounts, files and departments. */
export function createStaffRoutes({ staffService: svc, authenticate }) {
  const router = Router();
  router.use(authenticate);

  const get = (path, perms, schemas, fn) =>
    router.get(path, requirePermission(...perms), validate(schemas), handle(fn));
  const send = (method, path, perms, schemas, fn, status = 200) =>
    router[method](
      path,
      requirePermission(...perms),
      validate(schemas),
      handle(async (req, res) => sendOk(res, await fn(req), { status })),
    );

  // ── Fixed paths first ────────────────────────────────────────────────────────────────────
  get('/', [READ], { query: listQuery }, async (req, res) => {
    const { items, meta } = await svc.list(req, req.validated.query);
    sendOk(res, items, { meta });
  });
  send(
    'post',
    '/',
    ['staff.create'],
    { body: createStaffSchema },
    (req) => svc.create(req, req.validated.body),
    201,
  );

  // Any member of the school may ask what they themselves teach.
  router.get(
    '/me/teaching',
    requireSchool,
    handle(async (req, res) => sendOk(res, await svc.myTeaching(req))),
  );

  send('get', '/departments', [READ], {}, (req) => svc.listDepartments(req));
  send(
    'post',
    '/departments',
    ['staff.create'],
    { body: departmentSchema },
    (req) => svc.createDepartment(req, req.validated.body),
    201,
  );
  send(
    'patch',
    '/departments/:id',
    [UPDATE],
    { params: idParams, body: updateDepartmentSchema },
    (req) => svc.updateDepartment(req, req.validated.params.id, req.validated.body),
  );
  for (const [action, archived] of [
    ['archive', true],
    ['restore', false],
  ]) {
    send('post', `/departments/:id/${action}`, [UPDATE], { params: idParams }, (req) =>
      svc.archiveDepartment(req, req.validated.params.id, archived),
    );
  }

  // ── One person ───────────────────────────────────────────────────────────────────────────
  send('get', '/:id', [READ], { params: idParams }, (req) => svc.get(req, req.validated.params.id));
  send('patch', '/:id', [UPDATE], { params: idParams, body: updateStaffSchema }, (req) =>
    svc.update(req, req.validated.params.id, req.validated.body),
  );
  send('post', '/:id/status', [UPDATE], { params: idParams, body: statusSchema }, (req) =>
    svc.setStatus(req, req.validated.params.id, req.validated.body),
  );
  for (const [action, archived] of [
    ['archive', true],
    ['restore', false],
  ]) {
    send(
      'post',
      `/:id/${action}`,
      ['staff.archive'],
      { params: idParams, body: versionBody },
      (req) => svc.setArchived(req, req.validated.params.id, archived, req.validated.body.version),
    );
  }

  send(
    'post',
    '/:id/qualifications',
    [UPDATE],
    { params: idParams, body: qualificationSchema },
    (req) => svc.addQualification(req, req.validated.params.id, req.validated.body),
    201,
  );
  send(
    'patch',
    '/:id/qualifications/:subId',
    [UPDATE],
    { params: subParams, body: updateQualificationSchema },
    (req) => {
      const { id, subId } = req.validated.params;
      return svc.updateQualification(req, id, subId, req.validated.body);
    },
  );
  send('post', '/:id/qualifications/:subId/archive', [UPDATE], { params: subParams }, (req) =>
    svc.archiveQualification(req, req.validated.params.id, req.validated.params.subId),
  );
  send(
    'post',
    '/:id/employments',
    [UPDATE],
    { params: idParams, body: employmentSchema },
    (req) => svc.addEmployment(req, req.validated.params.id, req.validated.body),
    201,
  );

  send('post', '/:id/account', [ACCOUNTS], { params: idParams, body: accountSchema }, (req) =>
    svc.linkAccount(req, req.validated.params.id, req.validated.body),
  );
  send('delete', '/:id/account', [ACCOUNTS], { params: idParams }, (req) =>
    svc.unlinkAccount(req, req.validated.params.id),
  );

  router.put(
    '/:id/photo',
    requirePermission(DOCS),
    validate({ params: idParams }),
    rawBody(MAX_PHOTO_BYTES),
    handle(async (req, res) =>
      sendOk(
        res,
        await svc.storeFile(req, req.validated.params.id, req.body, { photo: true, name: 'photo' }),
      ),
    ),
  );
  get('/:id/photo', [READ], { params: idParams }, async (req, res) =>
    sendFile(res, await svc.readFile(req, req.validated.params.id, { photo: true }), true),
  );
  send('get', '/:id/files', [DOCS], { params: idParams }, (req) =>
    svc.listFiles(req, req.validated.params.id),
  );
  router.post(
    '/:id/files',
    requirePermission(DOCS),
    validate({ params: idParams, query: fileQuery }),
    rawBody(MAX_DOCUMENT_BYTES),
    handle(async (req, res) =>
      sendOk(
        res,
        await svc.storeFile(req, req.validated.params.id, req.body, {
          photo: false,
          ...req.validated.query,
        }),
        { status: 201 },
      ),
    ),
  );
  get('/:id/files/:subId', [DOCS], { params: subParams }, async (req, res) =>
    sendFile(
      res,
      await svc.readFile(req, req.validated.params.id, { fileId: req.validated.params.subId }),
      false,
    ),
  );
  send('post', '/:id/files/:subId/archive', [DOCS], { params: subParams }, (req) =>
    svc.archiveFile(req, req.validated.params.id, req.validated.params.subId),
  );

  return router;
}
