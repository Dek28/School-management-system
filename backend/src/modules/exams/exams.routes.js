import express, { Router } from 'express';
import { requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { XLSX_TYPE } from '../students/xlsx.js';
import {
  classReportQuery,
  correctionDecisionSchema,
  correctionListQuery,
  correctionSchema,
  examListQuery,
  examSchema,
  examSummaryQuery,
  examUpdateSchema,
  gradingSchema,
  idParams,
  marksSchema,
  paperListQuery,
  paperUpdateSchema,
  papersSchema,
  resultScope,
  studentParams,
  transitionSchema,
} from './exams.validation.js';

const rawBody = (limit) => express.raw({ type: () => true, limit });

function sendBytes(res, { bytes, type, name }) {
  res
    .status(200)
    .set({
      'Content-Type': type,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    })
    .end(bytes);
}

/**
 * /api/v1/exams — grading rules, examinations, papers, marks, the approval workflow, correction
 * requests and results reports. Who may do what is decided per action and, for marks, per class
 * and subject (see the service).
 */
export function createExamsRoutes({ examsService: svc, authenticate }) {
  const router = Router();
  router.use(authenticate);
  const send = (method, path, guard, schemas, fn, status) =>
    router[method](
      path,
      guard,
      validate(schemas),
      handle(async (req, res) => sendOk(res, await fn(req), status && { status })),
    );
  const idOf = (req) => req.validated.params.id;

  const READ_RESULTS = requirePermission('results.read');
  const ANY_MARKS = requireAnyPermission('results.read', 'results.enter');
  const ANY_REPORT = requireAnyPermission('results.read', 'results.view.own');

  // Grading rules: anyone who works with results can read them; only the school's managers change them.
  send(
    'get',
    '/grading',
    requireAnyPermission('grading.manage', 'results.read', 'results.enter', 'results.view.own'),
    {},
    (req) => svc.getGrading(req),
  );
  send('put', '/grading', requirePermission('grading.manage'), { body: gradingSchema }, (req) =>
    svc.saveGrading(req, req.validated.body),
  );

  // Examinations
  send('get', '/', ANY_MARKS, { query: examListQuery }, (req) =>
    svc.listExams(req, req.validated.query),
  );
  send(
    'post',
    '/',
    requirePermission('examinations.create'),
    { body: examSchema },
    (req) => svc.createExam(req, req.validated.body),
    201,
  );

  // Reports (declared before '/:id' routes)
  send(
    'get',
    '/reports/student/:studentId',
    ANY_REPORT,
    { params: studentParams, query: resultScope },
    (req) => svc.reportCard(req, req.validated.params.studentId, req.validated.query),
  );
  send(
    'get',
    '/reports/progress/:studentId',
    ANY_REPORT,
    { params: studentParams, query: resultScope },
    (req) => svc.progressReport(req, req.validated.params.studentId, req.validated.query),
  );
  send('get', '/reports/transcript/:studentId', ANY_REPORT, { params: studentParams }, (req) =>
    svc.transcript(req, req.validated.params.studentId),
  );
  router.get(
    '/reports/class',
    READ_RESULTS,
    validate({ query: classReportQuery }),
    handle(async (req, res) => {
      const { format, ...q } = req.validated.query;
      const data = await svc.classReport(req, q);
      if (format === 'json') return sendOk(res, data);
      return sendBytes(res, {
        bytes: svc.classSheetWorkbook(data),
        type: XLSX_TYPE,
        name: 'class-results.xlsx',
      });
    }),
  );
  send('get', '/reports/subjects', READ_RESULTS, { query: classReportQuery }, (req) => {
    const { format, ...q } = req.validated.query;
    void format;
    return svc.subjectPerformance(req, q);
  });
  send('get', '/reports/exam', READ_RESULTS, { query: examSummaryQuery }, (req) =>
    svc.examSummary(req, req.validated.query.examId),
  );

  // Papers
  send('get', '/papers', ANY_MARKS, { query: paperListQuery }, (req) =>
    svc.listPapers(req, req.validated.query),
  );
  send(
    'patch',
    '/papers/:id',
    requirePermission('examinations.create'),
    { params: idParams, body: paperUpdateSchema },
    (req) => svc.updatePaper(req, idOf(req), req.validated.body),
  );
  send(
    'delete',
    '/papers/:id',
    requirePermission('examinations.create'),
    { params: idParams },
    (req) => svc.removePaper(req, idOf(req)),
  );
  send('get', '/papers/:id/marks', ANY_MARKS, { params: idParams }, (req) =>
    svc.marksSheet(req, idOf(req)),
  );
  send(
    'put',
    '/papers/:id/marks',
    requirePermission('results.enter'),
    { params: idParams, body: marksSchema },
    (req) => svc.saveMarks(req, idOf(req), req.validated.body),
  );
  router.get(
    '/papers/:id/marks/template',
    requirePermission('results.enter'),
    validate({ params: idParams }),
    handle(async (req, res) =>
      sendBytes(res, {
        bytes: await svc.marksTemplate(req, idOf(req)),
        type: XLSX_TYPE,
        name: 'marks-template.xlsx',
      }),
    ),
  );
  router.post(
    '/papers/:id/marks/import',
    requirePermission('results.enter'),
    rawBody('2mb'),
    validate({ params: idParams }),
    handle(async (req, res) => sendOk(res, await svc.importPreview(req, idOf(req), req.body))),
  );
  send(
    'post',
    '/papers/:id/transition',
    ANY_MARKS,
    { params: idParams, body: transitionSchema },
    (req) => svc.transition(req, idOf(req), req.validated.body),
  );

  // Corrections
  send('get', '/corrections', ANY_MARKS, { query: correctionListQuery }, (req) =>
    svc.listCorrections(req, req.validated.query),
  );
  send(
    'post',
    '/corrections',
    requirePermission('results.enter'),
    { body: correctionSchema },
    (req) => svc.requestCorrection(req, req.validated.body),
    201,
  );
  send(
    'post',
    '/corrections/:id/decision',
    requirePermission('results.approve'),
    { params: idParams, body: correctionDecisionSchema },
    (req) => svc.decideCorrection(req, idOf(req), req.validated.body),
  );

  // Examination by id
  send(
    'patch',
    '/:id',
    requirePermission('examinations.create'),
    { params: idParams, body: examUpdateSchema },
    (req) => svc.updateExam(req, idOf(req), req.validated.body),
  );
  send('delete', '/:id', requirePermission('examinations.create'), { params: idParams }, (req) =>
    svc.removeExam(req, idOf(req)),
  );
  send(
    'post',
    '/:id/papers',
    requirePermission('examinations.create'),
    { params: idParams, body: papersSchema },
    (req) => svc.createPapers(req, idOf(req), req.validated.body),
    201,
  );

  return router;
}
