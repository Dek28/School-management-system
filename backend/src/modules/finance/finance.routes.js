import { ERROR_CODES } from '@sms/shared';
import express, { Router } from 'express';
import { requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { MAX_DOCUMENT_BYTES } from '../students/files.js';
import { XLSX_TYPE } from '../students/xlsx.js';
import * as v from './finance.validation.js';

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
 * /api/v1/finance — fees, invoices, payments, cash sessions, expenses and financial reports.
 * Confirmed money is never edited or deleted: the only corrections are releases, refunds,
 * reversals and added invoice lines.
 */
export function createFinanceRoutes({ financeService: svc, reports, authenticate }) {
  const router = Router();
  router.use(authenticate);
  const send = (method, path, guard, schemas, fn, status) =>
    router[method](
      path,
      guard,
      validate(schemas),
      handle(async (req, res) => sendOk(res, await fn(req), status && { status })),
    );
  const id = (req) => req.validated.params.id;
  const q = (req) => req.validated.query;
  const b = (req) => req.validated.body;
  const ID = v.idParams;

  const READ = requirePermission('finance.read');
  const MANAGE = requirePermission('finance.manage');
  const PAY = requirePermission('payments.create');
  const REVERSE = requirePermission('payments.reverse');
  const RECORD = requirePermission('expenses.record');
  const APPROVE = requirePermission('expenses.approve');
  const SPENDING = requireAnyPermission('expenses.record', 'expenses.approve');
  const REPORTS = requirePermission('finance.reports.read');

  // Setup
  send(
    'get',
    '/setup',
    requireAnyPermission('finance.read', 'payments.create', 'expenses.record', 'expenses.approve'),
    {},
    (req) => svc.setup(req),
  );
  send('put', '/settings', MANAGE, { body: v.settingsSchema }, (req) =>
    svc.saveSettings(req, b(req)),
  );
  send(
    'post',
    '/methods',
    MANAGE,
    { body: v.methodSchema },
    (req) => svc.createMethod(req, b(req)),
    201,
  );
  send('patch', '/methods/:id', MANAGE, { params: ID, body: v.methodUpdateSchema }, (req) =>
    svc.updateMethod(req, id(req), b(req)),
  );
  send(
    'post',
    '/categories',
    MANAGE,
    { body: v.categorySchema },
    (req) => svc.createCategory(req, b(req)),
    201,
  );
  send('patch', '/categories/:id', MANAGE, { params: ID, body: v.categoryUpdateSchema }, (req) =>
    svc.updateCategory(req, id(req), b(req)),
  );

  // Fees
  send('get', '/structures', READ, { query: v.structureListQuery }, (req) =>
    svc.listStructures(req, q(req)),
  );
  send(
    'post',
    '/structures',
    MANAGE,
    { body: v.structureSchema },
    (req) => svc.createStructure(req, b(req)),
    201,
  );
  send('patch', '/structures/:id', MANAGE, { params: ID, body: v.structureUpdateSchema }, (req) =>
    svc.updateStructure(req, id(req), b(req)),
  );
  send('get', '/adjustments', READ, { query: v.adjustmentListQuery }, (req) =>
    svc.listAdjustments(req, q(req)),
  );
  send(
    'post',
    '/adjustments',
    MANAGE,
    { body: v.adjustmentSchema },
    (req) => svc.createAdjustment(req, b(req)),
    201,
  );
  send(
    'post',
    '/adjustments/:id/end',
    MANAGE,
    { params: ID, body: v.categoryUpdateSchema.pick({ version: true }) },
    (req) => svc.endAdjustment(req, id(req), b(req)),
  );

  // Invoices
  send('get', '/invoices', READ, { query: v.invoiceListQuery }, (req) =>
    svc.listInvoices(req, q(req)),
  );
  send(
    'post',
    '/invoices',
    MANAGE,
    { body: v.invoiceSchema },
    (req) => svc.createOneInvoice(req, b(req)),
    201,
  );
  send('post', '/invoices/generate', MANAGE, { body: v.generateSchema }, (req) =>
    svc.generateInvoices(req, b(req)),
  );
  send('get', '/invoices/:id', READ, { params: ID }, (req) => svc.getInvoice(req, id(req)));
  send(
    'post',
    '/invoices/:id/lines',
    MANAGE,
    { params: ID, body: v.lineSchema },
    (req) => svc.addLine(req, id(req), b(req)),
    201,
  );
  send('post', '/invoices/:id/cancel', MANAGE, { params: ID, body: v.cancelSchema }, (req) =>
    svc.cancelInvoice(req, id(req), b(req)),
  );

  // Payments
  send('get', '/payments', READ, { query: v.paymentListQuery }, (req) =>
    svc.listPayments(req, q(req)),
  );
  router.post(
    '/payments',
    PAY,
    validate({ body: v.paymentSchema }),
    handle(async (req, res) => {
      const key = v.idempotencyKey.parse(req.get('Idempotency-Key'));
      const { payment, replayed } = await svc.createPayment(req, b(req), key);
      sendOk(res, payment, { status: replayed ? 200 : 201 });
    }),
  );
  send(
    'get',
    '/payments/:id',
    requireAnyPermission('finance.read', 'payments.create'),
    { params: ID },
    (req) => svc.getPayment(req, id(req)),
  );
  send('post', '/payments/:id/allocate', PAY, { params: ID, body: v.allocateSchema }, (req) =>
    svc.allocatePayment(req, id(req), b(req)),
  );
  send('post', '/payments/:id/release', MANAGE, { params: ID, body: v.releaseSchema }, (req) =>
    svc.releaseAllocation(req, id(req), b(req)),
  );
  send('post', '/payments/:id/confirm', MANAGE, { params: ID, body: v.confirmSchema }, (req) =>
    svc.confirm(req, id(req), b(req)),
  );
  send('post', '/payments/:id/reject', MANAGE, { params: ID, body: v.rejectSchema }, (req) =>
    svc.reject(req, id(req), b(req)),
  );
  send('post', '/payments/:id/reverse', REVERSE, { params: ID, body: v.reverseSchema }, (req) =>
    svc.reversePayment(req, id(req), b(req)),
  );
  send(
    'post',
    '/payments/:id/refund',
    REVERSE,
    { params: ID, body: v.refundSchema },
    (req) => svc.refundPayment(req, id(req), b(req)),
    201,
  );

  // Statements: staff any student; parents only their own verified children.
  send(
    'get',
    '/students/:studentId/statement',
    requireAnyPermission('finance.read', 'finance.view.own'),
    { params: v.studentParams },
    (req) => svc.statement(req, req.validated.params.studentId),
  );
  send('get', '/mine', requirePermission('finance.view.own'), {}, (req) => svc.myStatements(req));

  // Cash sessions
  send('get', '/cash-sessions', PAY, {}, (req) => svc.listSessions(req));
  send(
    'post',
    '/cash-sessions',
    PAY,
    { body: v.openSessionSchema },
    (req) => svc.openSession(req, b(req)),
    201,
  );
  send('post', '/cash-sessions/:id/close', PAY, { params: ID, body: v.closeSessionSchema }, (req) =>
    svc.closeSession(req, id(req), b(req)),
  );

  // Expenses
  send(
    'post',
    '/expense-categories',
    RECORD,
    { body: v.expenseCategorySchema },
    (req) => svc.createExpenseCategory(req, b(req)),
    201,
  );
  send('get', '/expenses', SPENDING, { query: v.expenseListQuery }, (req) =>
    svc.listExpenses(req, q(req)),
  );
  send(
    'post',
    '/expenses',
    RECORD,
    { body: v.expenseSchema },
    (req) => svc.createExpense(req, b(req)),
    201,
  );
  send('post', '/expenses/:id/decision', APPROVE, { params: ID, body: v.decisionSchema }, (req) =>
    svc.decideExpense(req, id(req), b(req)),
  );
  router.put(
    '/expenses/:id/file',
    RECORD,
    validate({ params: ID, query: v.fileQuery }),
    express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES + 1024 }),
    handle(async (req, res) =>
      sendOk(res, await svc.attachFile(req, id(req), req.body, q(req).name)),
    ),
  );
  router.get(
    '/expenses/files/:id',
    SPENDING,
    validate({ params: ID }),
    handle(async (req, res) => sendBytes(res, await svc.downloadFile(req, id(req)))),
  );

  // Reports
  router.get(
    '/reports/:name',
    REPORTS,
    validate({ params: v.reportParams, query: v.reportQuery }),
    handle(async (req, res) => {
      const { name } = req.validated.params;
      const data = await reports.report(req, name, q(req));
      if (q(req).format !== 'xlsx') return sendOk(res, data);
      if (!req.auth.permissions.has('reports.export')) {
        throw new ApiError(403, ERROR_CODES.FORBIDDEN, 'You may not export reports');
      }
      return sendBytes(res, {
        bytes: await reports.toWorkbook(data),
        type: XLSX_TYPE,
        name: `${name}.xlsx`,
      });
    }),
  );
  return router;
}
