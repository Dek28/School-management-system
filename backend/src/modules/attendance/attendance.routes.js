import { Router } from 'express';
import { ERROR_CODES } from '@sms/shared';
import { requirePermission, requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { XLSX_TYPE } from '../students/xlsx.js';
import {
  approveSchema,
  classParams,
  idParams,
  markSchema,
  notifySchema,
  rangeQuery,
  registerQuery,
  settingsSchema,
  staffDayQuery,
  staffMarkSchema,
  studentParams,
  summaryQuery,
} from './attendance.validation.js';

/** Requires at least one of the listed permissions in the active school. */
const anyOf =
  (...codes) =>
  (req, res, next) =>
    requireSchool(req, res, (err) => {
      if (err) return next(err);
      if (codes.some((c) => req.auth.permissions.has(c))) return next();
      return next(new ApiError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission'));
    });

const CLASS_READ = anyOf('attendance.mark', 'attendance.review', 'attendance.correct');
const CLASS_WRITE = anyOf('attendance.mark', 'attendance.correct');

/** /api/v1/attendance — student registers, reports, parent notices and staff attendance. */
export function createAttendanceRoutes({ attendanceService: svc, authenticate }) {
  const router = Router();
  router.use(authenticate);

  const send = (method, path, guard, schemas, fn) =>
    router[method](
      path,
      guard,
      validate(schemas),
      handle(async (req, res) => sendOk(res, await fn(req))),
    );

  send('get', '/settings', requirePermission('school.read'), {}, (req) => svc.getSettings(req));
  send('put', '/settings', requirePermission('academics.manage'), { body: settingsSchema }, (req) =>
    svc.saveSettings(req, req.validated.body),
  );

  send(
    'get',
    '/classes/:classId',
    CLASS_READ,
    { params: classParams, query: registerQuery },
    (req) => svc.register(req, req.validated.params.classId, req.validated.query),
  );
  send('post', '/classes/:classId', CLASS_WRITE, { params: classParams, body: markSchema }, (req) =>
    svc.mark(req, req.validated.params.classId, req.validated.body),
  );
  send(
    'post',
    '/classes/:classId/approve',
    requirePermission('attendance.review'),
    { params: classParams, body: approveSchema },
    (req) => svc.approve(req, req.validated.params.classId, req.validated.body),
  );
  send('get', '/records/:id/history', CLASS_READ, { params: idParams }, (req) =>
    svc.history(req, req.validated.params.id),
  );

  // Anyone who may see the student (teacher of the class, verified parent, office staff).
  send(
    'get',
    '/students/:studentId',
    requirePermission('students.read'),
    { params: studentParams, query: rangeQuery },
    (req) => svc.studentHistory(req, req.validated.params.studentId, req.validated.query),
  );

  router.get(
    '/reports/summary',
    CLASS_READ,
    validate({ query: summaryQuery }),
    handle(async (req, res) => {
      const { format, ...q } = req.validated.query;
      if (format === 'json') return sendOk(res, await svc.summary(req, q));
      if (!req.auth.permissions.has('reports.export')) {
        throw new ApiError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to export');
      }
      res.set({
        'Content-Type': XLSX_TYPE,
        'Content-Disposition': `attachment; filename="attendance-${q.from}-to-${q.to}.xlsx"`,
        'Cache-Control': 'no-store',
      });
      return res.send(await svc.summaryWorkbook(req, q));
    }),
  );

  send(
    'post',
    '/notifications',
    requirePermission('attendance.review'),
    { body: notifySchema },
    (req) => svc.notify(req, req.validated.body),
  );

  // A staff member's own check-in and check-out. No permission: bound to their login.
  send('get', '/staff/me', requireSchool, {}, (req) => svc.myToday(req));
  send('post', '/staff/me/check-in', requireSchool, {}, (req) => svc.clock(req, 'in'));
  send('post', '/staff/me/check-out', requireSchool, {}, (req) => svc.clock(req, 'out'));
  send(
    'get',
    '/staff/summary',
    requirePermission('attendance.staff.read'),
    { query: rangeQuery },
    (req) => svc.staffSummary(req, req.validated.query),
  );
  send(
    'get',
    '/staff',
    requirePermission('attendance.staff.read'),
    { query: staffDayQuery },
    (req) => svc.staffDay(req, req.validated.query),
  );
  send(
    'post',
    '/staff',
    requirePermission('attendance.staff.manage'),
    { body: staffMarkSchema },
    (req) => svc.markStaff(req, req.validated.body),
  );

  return router;
}
