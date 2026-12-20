import { portalStudents } from '../access/studentScope.js';
import { fromCents, minCents, percentOf, sumCents, toCents } from '@sms/shared';
import { mapDbError } from '../academics/academics.service.js';
import { cleanFileName, checkUpload } from '../students/files.js';
import { record, ruleViolation, today, toDate } from '../students/core.js';
import {
  PAYMENT_INCLUDE,
  STUDENT_SELECT,
  allocate,
  balanceCents,
  confirmPayment,
  conflict,
  createInvoice,
  creditCents,
  currencyOf,
  dayString,
  ensureMethods,
  iso,
  loadPayment,
  money,
  notFound,
  openSessionId,
  presentInvoice,
  presentMethod,
  presentPayment,
  presentSettings,
  presentStudentRef,
  recordPayment,
  rejectPayment,
  replayOf,
  versionConflict,
} from './core.js';

const LINE_INCLUDE = {
  student: STUDENT_SELECT,
  invoiceLines: { include: { feeCategory: true }, orderBy: { createdAt: 'asc' } },
};
const REDUCTION_ORDER = ['WAIVER', 'SCHOLARSHIP', 'DISCOUNT'];
const REDUCTION_WORDS = { WAIVER: 'Fee waiver', SCHOLARSHIP: 'Scholarship', DISCOUNT: 'Discount' };

const presentCategory = (c) => ({
  id: c.id,
  name: c.name,
  kind: c.kind,
  archived: Boolean(c.archivedAt),
  version: c.version,
});
const presentStructure = (s) => ({
  id: s.id,
  academicYearId: s.academicYearId,
  termId: s.termId,
  term: s.term?.name ?? null,
  gradeLevelId: s.gradeLevelId,
  classId: s.classId,
  target: s.schoolClass
    ? `${s.schoolClass.gradeLevel.name} – ${s.schoolClass.name}`
    : (s.gradeLevel?.name ?? 'All students'),
  feeCategoryId: s.feeCategoryId,
  category: s.feeCategory.name,
  amount: money(s.amount),
  archived: Boolean(s.archivedAt),
  version: s.version,
});
const STRUCTURE_INCLUDE = {
  term: true,
  gradeLevel: true,
  schoolClass: { include: { gradeLevel: true } },
  feeCategory: true,
};
const presentAdjustment = (a) => ({
  id: a.id,
  studentId: a.studentId,
  student: presentStudentRef(a.student),
  academicYearId: a.academicYearId,
  feeCategoryId: a.feeCategoryId,
  category: a.feeCategory?.name ?? null,
  kind: a.kind,
  method: a.method,
  value: money(a.value),
  reason: a.reason,
  ended: Boolean(a.endedAt),
  version: a.version,
});
const ADJUSTMENT_INCLUDE = { student: STUDENT_SELECT, feeCategory: true };
const presentSession = (s) => ({
  id: s.id,
  userId: s.userId,
  openedAt: iso(s.openedAt),
  closedAt: iso(s.closedAt),
  openingFloat: money(s.openingFloat),
  expected: money(s.expectedAmount),
  counted: money(s.countedAmount),
  difference: s.closedAt ? fromCents(toCents(s.countedAmount) - toCents(s.expectedAmount)) : null,
  note: s.note,
  version: s.version,
});
const presentExpense = (e) => ({
  id: e.id,
  categoryId: e.categoryId,
  category: e.category.name,
  methodId: e.methodId,
  method: e.method.name,
  amount: money(e.amount),
  currency: e.currency,
  spentOn: dayString(e.spentOn),
  payee: e.payee,
  description: e.description,
  reference: e.reference,
  status: e.status,
  createdById: e.createdById,
  decisionNote: e.decisionNote,
  files: e.expenseFiles.map((f) => ({ id: f.id, name: f.fileName })),
  version: e.version,
});
const EXPENSE_INCLUDE = {
  category: true,
  method: true,
  expenseFiles: { where: { archivedAt: null }, select: { id: true, fileName: true } },
};

const dateRange = (from, to) =>
  from || to ? { ...(from && { gte: toDate(from) }), ...(to && { lte: toDate(to) }) } : undefined;

/**
 * What one student is charged for a set of fee structures: the most specific price per category
 * (class, then grade level, then everyone), extra charges, and the reductions that apply.
 */
export function buildLines(structures, adjustments, placement, categoryNames) {
  const rank = (s) => (s.classId ? 2 : s.gradeLevelId ? 1 : 0);
  const price = new Map();
  for (const s of structures) {
    if (s.classId && s.classId !== placement.classId) continue;
    if (s.gradeLevelId && s.gradeLevelId !== placement.gradeLevelId) continue;
    const key = `${s.feeCategoryId}:${s.termId}`;
    if (!price.has(key) || rank(price.get(key)) < rank(s)) price.set(key, s);
  }
  const fees = [
    ...[...price.values()].map((s) => ({
      lineType: 'FEE',
      feeCategoryId: s.feeCategoryId,
      feeStructureId: s.id,
      description: categoryNames.get(s.feeCategoryId),
      cents: toCents(s.amount),
    })),
    ...adjustments
      .filter((a) => a.kind === 'CHARGE')
      .map((a) => ({
        lineType: 'FEE',
        feeCategoryId: a.feeCategoryId,
        adjustmentId: a.id,
        description: a.reason.slice(0, 150),
        cents: toCents(a.value),
      })),
  ];
  const left = fees.map((f) => f.cents);
  const reductions = [];
  for (const kind of REDUCTION_ORDER) {
    for (const a of adjustments.filter((x) => x.kind === kind)) {
      // A fixed amount is spread over the matching fees until it is used up.
      let budget = a.method === 'AMOUNT' ? toCents(a.value) : null;
      fees.forEach((fee, i) => {
        if (a.feeCategoryId && a.feeCategoryId !== fee.feeCategoryId) return;
        const wanted = budget ?? percentOf(fee.cents, a.value);
        const cents = minCents(wanted, left[i]);
        if (cents <= 0n) return;
        left[i] -= cents;
        if (budget !== null) budget -= cents;
        reductions.push({
          lineType: kind,
          feeCategoryId: fee.feeCategoryId,
          adjustmentId: a.id,
          description: `${REDUCTION_WORDS[kind]}: ${a.reason}`.slice(0, 150),
          cents,
        });
      });
    }
  }
  return [...fees, ...reductions].map(({ cents, ...line }) => ({
    ...line,
    amount: fromCents(cents),
  }));
}

export function createFinanceService() {
  const run = (req, fn) =>
    req.tenant(fn).catch((err) => {
      throw mapDbError(err, 'That already exists');
    });
  const ctxOf = (req) => ({ schoolId: req.auth.schoolId, audit: req.audit });
  const can = (req, p) => req.auth.permissions.has(p);
  const touched = (req) => ({ updatedById: req.auth.userId });

  async function versioned(tx, model, req, id, version, data) {
    const { count } = await tx[model].updateMany({
      where: { schoolId: req.auth.schoolId, id, version },
      data: { ...data, ...touched(req) },
    });
    if (count === 1) return;
    const exists = await tx[model].findFirst({ where: { schoolId: req.auth.schoolId, id } });
    throw exists ? versionConflict() : notFound('Record');
  }

  // ── Setup ──────────────────────────────────────────────────────────────────────────────────
  const setup = (req) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      await ensureMethods(tx, schoolId);
      const [settings, methods, categories, expenseCategories, currency] = await Promise.all([
        tx.financeSettings.findUnique({ where: { schoolId } }),
        tx.paymentMethod.findMany({ where: { schoolId }, orderBy: { name: 'asc' } }),
        tx.feeCategory.findMany({ where: { schoolId }, orderBy: { name: 'asc' } }),
        tx.expenseCategory.findMany({ where: { schoolId }, orderBy: { name: 'asc' } }),
        currencyOf(tx, schoolId),
      ]);
      return {
        currency,
        settings: presentSettings(settings),
        methods: methods.map(presentMethod),
        categories: categories.map(presentCategory),
        expenseCategories: expenseCategories.map((c) => ({ id: c.id, name: c.name })),
      };
    });

  const saveSettings = (req, { version, ...data }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const before = await tx.financeSettings.findUnique({ where: { schoolId } });
      if ((before?.version ?? 0) !== version) throw versionConflict();
      if (before) await versioned(tx, 'financeSettings', req, before.id, version, data);
      else await tx.financeSettings.create({ data: { schoolId, ...data, ...touched(req) } });
      const saved = await tx.financeSettings.findUnique({ where: { schoolId } });
      await record(tx, ctxOf(req), 'finance.settings.updated', 'finance_settings', saved, {
        before: before && presentSettings(before),
        after: presentSettings(saved),
      });
      return presentSettings(saved);
    });

  /** Create or change a small setup record, with its audit entry. */
  const createSimple = (req, model, entity, data, present, include) =>
    run(req, async (tx) => {
      const row = await tx[model].create({
        data: { schoolId: req.auth.schoolId, ...data },
        ...(include && { include }),
      });
      await record(tx, ctxOf(req), `${entity}.created`, entity, row, { after: data });
      return present(row);
    });
  const updateSimple = (req, model, entity, id, { version, archived, ...data }, present, include) =>
    run(req, async (tx) => {
      await versioned(tx, model, req, id, version, {
        ...data,
        ...(archived !== undefined && { archivedAt: archived ? new Date() : null }),
      });
      const row = await tx[model].findFirst({
        where: { schoolId: req.auth.schoolId, id },
        ...(include && { include }),
      });
      await record(tx, ctxOf(req), `${entity}.updated`, entity, row, {
        after: { ...data, archived },
      });
      return present(row);
    });

  const createMethod = (req, body) =>
    createSimple(req, 'paymentMethod', 'payment_method', body, presentMethod);
  const updateMethod = (req, id, body) =>
    updateSimple(req, 'paymentMethod', 'payment_method', id, body, presentMethod);
  const createCategory = (req, body) =>
    createSimple(req, 'feeCategory', 'fee_category', body, presentCategory);
  const updateCategory = (req, id, body) =>
    updateSimple(req, 'feeCategory', 'fee_category', id, body, presentCategory);
  const createExpenseCategory = (req, body) =>
    createSimple(req, 'expenseCategory', 'expense_category', body, (c) => ({
      id: c.id,
      name: c.name,
    }));

  // ── Fee structures and adjustments ─────────────────────────────────────────────────────────
  const listStructures = (req, { academicYearId }) =>
    run(req, async (tx) => {
      const rows = await tx.feeStructure.findMany({
        where: { schoolId: req.auth.schoolId, ...(academicYearId && { academicYearId }) },
        include: STRUCTURE_INCLUDE,
        orderBy: { createdAt: 'asc' },
      });
      return rows.map(presentStructure);
    });

  const createStructure = (req, body) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const { academicYearId, termId, classId } = body;
      if (
        termId &&
        !(await tx.term.findFirst({ where: { schoolId, id: termId, academicYearId } }))
      ) {
        throw ruleViolation('The term does not belong to that academic year');
      }
      if (
        classId &&
        !(await tx.schoolClass.findFirst({ where: { schoolId, id: classId, academicYearId } }))
      ) {
        throw ruleViolation('The class does not belong to that academic year');
      }
      const row = await tx.feeStructure.create({
        data: { schoolId, ...body },
        include: STRUCTURE_INCLUDE,
      });
      await record(tx, ctxOf(req), 'fee_structure.created', 'fee_structure', row, { after: body });
      return presentStructure(row);
    });
  const updateStructure = (req, id, body) =>
    updateSimple(
      req,
      'feeStructure',
      'fee_structure',
      id,
      body,
      presentStructure,
      STRUCTURE_INCLUDE,
    );

  const listAdjustments = (req, { studentId }) =>
    run(req, async (tx) => {
      const rows = await tx.studentAdjustment.findMany({
        where: { schoolId: req.auth.schoolId, ...(studentId && { studentId }) },
        include: ADJUSTMENT_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return rows.map(presentAdjustment);
    });
  const createAdjustment = (req, body) =>
    createSimple(
      req,
      'studentAdjustment',
      'student_adjustment',
      body,
      presentAdjustment,
      ADJUSTMENT_INCLUDE,
    );
  const endAdjustment = (req, id, { version }) =>
    run(req, async (tx) => {
      await versioned(tx, 'studentAdjustment', req, id, version, { endedAt: new Date() });
      const row = await tx.studentAdjustment.findFirst({
        where: { schoolId: req.auth.schoolId, id },
        include: ADJUSTMENT_INCLUDE,
      });
      await record(tx, ctxOf(req), 'student_adjustment.ended', 'student_adjustment', row);
      return presentAdjustment(row);
    });

  // ── Invoices ───────────────────────────────────────────────────────────────────────────────
  const generateInvoices = (req, body) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const { academicYearId, termId, classId, gradeLevelId, studentId, dueDate, preview } = body;
      if (dueDate < today()) throw ruleViolation('The payment deadline is in the past');
      // One bulk run at a time per school, so that two clicks cannot bill a student twice.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoices:${schoolId}`})) IS NULL`;
      const structures = await tx.feeStructure.findMany({
        where: {
          schoolId,
          academicYearId,
          termId,
          archivedAt: null,
          feeCategory: { archivedAt: null },
        },
      });
      const categories = await tx.feeCategory.findMany({ where: { schoolId } });
      const names = new Map(categories.map((c) => [c.id, c.name]));
      const enrollments = await tx.enrollment.findMany({
        where: {
          schoolId,
          academicYearId,
          endDate: null,
          student: { archivedAt: null, status: 'ACTIVE' },
          ...(classId && { classId }),
          ...(studentId && { studentId }),
          ...(gradeLevelId && { class: { gradeLevelId } }),
        },
        include: { class: { select: { gradeLevelId: true } } },
      });
      const ids = enrollments.map((e) => e.studentId);
      const [adjustments, billed] = await Promise.all([
        tx.studentAdjustment.findMany({
          where: { schoolId, academicYearId, endedAt: null, studentId: { in: ids } },
        }),
        tx.invoiceLine.findMany({
          where: {
            schoolId,
            lineType: 'FEE',
            invoice: { studentId: { in: ids }, academicYearId, termId, status: 'ISSUED' },
          },
          include: { invoice: { select: { studentId: true } } },
        }),
      ]);
      const done = new Set(
        billed.map((l) => `${l.invoice.studentId}:${l.feeCategoryId}:${l.adjustmentId ?? ''}`),
      );
      const currency = await currencyOf(tx, schoolId);
      let created = 0;
      let skipped = 0;
      let total = 0n;
      for (const e of enrollments) {
        const mine = adjustments.filter((a) => a.studentId === e.studentId);
        const isDone = (categoryId, adjustmentId) =>
          done.has(`${e.studentId}:${categoryId}:${adjustmentId ?? ''}`);
        const lines = buildLines(
          structures.filter((s) => !isDone(s.feeCategoryId)),
          mine.filter((a) => a.kind !== 'CHARGE' || !isDone(a.feeCategoryId, a.id)),
          { classId: e.classId, gradeLevelId: e.class.gradeLevelId },
          names,
        );
        if (!lines.length) {
          skipped += 1;
          continue;
        }
        total += lines.reduce(
          (t, l) => t + (l.lineType === 'FEE' ? toCents(l.amount) : -toCents(l.amount)),
          0n,
        );
        created += 1;
        if (preview) continue;
        await createInvoice(
          tx,
          ctxOf(req),
          {
            studentId: e.studentId,
            academicYearId,
            termId,
            currency,
            dueDate: toDate(dueDate),
          },
          lines,
        );
      }
      return { preview, created, skipped, total: fromCents(total), currency };
    });

  const createOneInvoice = (req, { lines, dueDate, ...body }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      if (dueDate < today()) throw ruleViolation('The payment deadline is in the past');
      const categories = await tx.feeCategory.findMany({ where: { schoolId, archivedAt: null } });
      const names = new Map(categories.map((c) => [c.id, c.name]));
      if (lines.some((l) => !names.has(l.feeCategoryId)))
        throw ruleViolation('Unknown fee category');
      const invoice = await createInvoice(
        tx,
        ctxOf(req),
        { ...body, currency: await currencyOf(tx, schoolId), dueDate: toDate(dueDate) },
        lines.map((l) => ({
          ...l,
          lineType: 'FEE',
          description: l.description ?? names.get(l.feeCategoryId),
        })),
      );
      return loadInvoice(tx, schoolId, invoice.id);
    });

  async function loadInvoice(tx, schoolId, id) {
    const row = await tx.invoice.findFirst({ where: { schoolId, id }, include: LINE_INCLUDE });
    if (!row) throw notFound('Invoice');
    return presentInvoice(row);
  }

  const listInvoices = (req, { studentId, classId, state }) =>
    run(req, async (tx) => {
      const rows = await tx.invoice.findMany({
        where: {
          schoolId: req.auth.schoolId,
          ...(studentId && { studentId }),
          ...(classId && { student: { enrollments: { some: { classId, endDate: null } } } }),
          ...(state && { status: state === 'CANCELLED' ? 'CANCELLED' : 'ISSUED' }),
        },
        include: { student: STUDENT_SELECT },
        orderBy: { number: 'desc' },
        take: 1000,
      });
      const items = rows.map(presentInvoice);
      if (!state || state === 'CANCELLED') return items;
      return items.filter((i) => (state === 'OPEN' ? i.balance !== '0.00' : i.state === state));
    });
  const getInvoice = (req, id) => run(req, (tx) => loadInvoice(tx, req.auth.schoolId, id));

  /** A later charge or reduction is a new line; existing lines are never edited. */
  const addLine = (req, id, body) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const invoice = await tx.invoice.findFirst({ where: { schoolId, id } });
      if (!invoice) throw notFound('Invoice');
      if (body.lineType !== 'FEE' && toCents(body.amount) > balanceCents(invoice)) {
        throw ruleViolation(
          'The reduction is more than what is still to pay. Release or refund the payment first.',
        );
      }
      const line = await tx.invoiceLine.create({
        data: { schoolId, invoiceId: id, ...body, createdById: req.auth.userId },
      });
      await record(tx, ctxOf(req), 'invoice.adjusted', 'invoice', invoice, {
        after: { lineType: line.lineType, amount: body.amount, reason: body.description },
      });
      return loadInvoice(tx, schoolId, id);
    });

  const cancelInvoice = (req, id, { version, reason }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const invoice = await tx.invoice.findFirst({ where: { schoolId, id } });
      if (!invoice) throw notFound('Invoice');
      if (invoice.status === 'CANCELLED') throw conflict('The invoice is already cancelled');
      if (toCents(invoice.paidAmount) !== 0n) {
        throw ruleViolation('Money is allocated to this invoice. Release or reverse it first.');
      }
      await versioned(tx, 'invoice', req, id, version, {
        status: 'CANCELLED',
        cancelReason: reason,
        cancelledAt: new Date(),
        cancelledById: userId,
      });
      await record(tx, ctxOf(req), 'invoice.cancelled', 'invoice', invoice, { after: { reason } });
      return loadInvoice(tx, schoolId, id);
    });

  // ── Payments ───────────────────────────────────────────────────────────────────────────────
  const listPayments = (req, { studentId, status, from, to }) =>
    run(req, async (tx) => {
      const rows = await tx.payment.findMany({
        where: {
          schoolId: req.auth.schoolId,
          ...(studentId && { studentId }),
          ...(status && { status }),
          ...(dateRange(from, to) && { paidOn: dateRange(from, to) }),
        },
        include: PAYMENT_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return rows.map(presentPayment);
    });
  const getPayment = (req, id) =>
    run(req, async (tx) => presentPayment(await loadPayment(tx, req.auth.schoolId, id)));

  async function createPayment(req, body, key) {
    const replay = () =>
      run(req, async (tx) => {
        const found = await replayOf(tx, req.auth.schoolId, key, body);
        return found && { payment: presentPayment(found), replayed: true };
      });
    const again = await replay();
    if (again) return again;
    try {
      const saved = await req.tenant((tx) => recordPayment(tx, ctxOf(req), body, key));
      return { payment: presentPayment(saved), replayed: false };
    } catch (err) {
      // Two identical requests at the same moment: the loser returns what the winner saved.
      if (err?.code === 'P2002') {
        const winner = await replay();
        if (winner) return winner;
      }
      throw mapDbError(err, 'That reference is already recorded');
    }
  }

  const allocatePayment = (req, id, { allocations }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const payment = await loadPayment(tx, schoolId, id);
      const count = await allocate(tx, ctxOf(req), payment, allocations);
      if (!count) throw ruleViolation('There is nothing to allocate');
      await record(tx, ctxOf(req), 'payment.allocated', 'payment', payment);
      return presentPayment(await loadPayment(tx, schoolId, id));
    });

  const releaseAllocation = (req, id, { invoiceId, amount, reason }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const payment = await loadPayment(tx, schoolId, id);
      const held = sumCents(
        payment.paymentAllocations.filter((a) => a.invoiceId === invoiceId).map((a) => a.amount),
      );
      if (toCents(amount) > held) throw ruleViolation('The payment does not hold that much there');
      await tx.paymentAllocation.create({
        data: {
          schoolId,
          paymentId: id,
          invoiceId,
          amount: fromCents(-toCents(amount)),
          reason,
          createdById: userId,
        },
      });
      await record(tx, ctxOf(req), 'payment.released', 'payment', payment, {
        after: { invoiceId, amount, reason },
      });
      return presentPayment(await loadPayment(tx, schoolId, id));
    });

  const reversePayment = (req, id, { reason }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const payment = await loadPayment(tx, schoolId, id);
      if (payment.status !== 'CONFIRMED')
        throw conflict('Only a confirmed payment can be reversed');
      if (payment.refunds.length) {
        throw ruleViolation('Part of this payment was refunded, so it cannot be reversed');
      }
      // Undone while the till is still open: it comes out of that till. Otherwise the money is
      // handed back from the till of the person reversing it.
      const original =
        payment.cashSessionId &&
        (await tx.cashSession.findFirst({
          where: { schoolId, id: payment.cashSessionId, closedAt: null },
          select: { id: true },
        }));
      await tx.paymentReversal.create({
        data: {
          schoolId,
          paymentId: id,
          reason,
          reversedById: userId,
          cashSessionId:
            original?.id ?? (await openSessionId(tx, schoolId, userId, payment.method)),
        },
      });
      await record(tx, ctxOf(req), 'payment.reversed', 'payment', payment, {
        after: { reason, amount: money(payment.amount), receiptNumber: payment.receiptNumber },
      });
      return presentPayment(await loadPayment(tx, schoolId, id));
    });

  const refundPayment = (req, id, body) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const payment = await loadPayment(tx, schoolId, id);
      if (toCents(body.amount) > creditCents(payment)) {
        throw ruleViolation(
          'Only money not allocated to an invoice can be refunded. Release it from the invoice first.',
        );
      }
      const method = await tx.paymentMethod.findFirst({
        where: { schoolId, id: body.methodId, archivedAt: null },
      });
      if (!method) throw ruleViolation('Choose a payment method that is in use');
      await tx.refund.create({
        data: {
          schoolId,
          paymentId: id,
          ...body,
          refundedById: userId,
          cashSessionId: await openSessionId(tx, schoolId, userId, method),
        },
      });
      await record(tx, ctxOf(req), 'payment.refunded', 'payment', payment, {
        after: { amount: body.amount, reason: body.reason },
      });
      return presentPayment(await loadPayment(tx, schoolId, id));
    });

  const confirm = (req, id, body) =>
    run(req, async (tx) => presentPayment(await confirmPayment(tx, ctxOf(req), id, body)));
  const reject = (req, id, body) =>
    run(req, async (tx) => presentPayment(await rejectPayment(tx, ctxOf(req), id, body)));

  // ── Statements ─────────────────────────────────────────────────────────────────────────────
  async function ownChildren(tx, req) {
    const { self, children } = await portalStudents(tx, req.auth);
    return [...new Set([...self, ...children])];
  }

  async function buildStatement(tx, req, studentId) {
    const { schoolId } = req.auth;
    const student = await tx.student.findFirst({ where: { schoolId, id: studentId } });
    if (!student) throw notFound('Student');
    const [invoices, payments, currency] = await Promise.all([
      tx.invoice.findMany({
        where: { schoolId, studentId },
        include: { invoiceLines: LINE_INCLUDE.invoiceLines },
        orderBy: { number: 'asc' },
      }),
      tx.payment.findMany({
        where: { schoolId, studentId },
        include: PAYMENT_INCLUDE,
        orderBy: { createdAt: 'asc' },
      }),
      currencyOf(tx, schoolId),
    ]);
    const owed = invoices.reduce((t, i) => t + balanceCents(i), 0n);
    const credit = payments.reduce((t, p) => t + creditCents(p), 0n);
    return {
      student: presentStudentRef(student),
      currency,
      invoices: invoices.map(presentInvoice),
      payments: payments.map(presentPayment),
      totals: {
        billed: fromCents(
          sumCents(invoices.filter((i) => i.status === 'ISSUED').map((i) => i.totalAmount)),
        ),
        paid: fromCents(
          sumCents(invoices.filter((i) => i.status === 'ISSUED').map((i) => i.paidAmount)),
        ),
        outstanding: fromCents(owed),
        credit: fromCents(credit),
        due: fromCents(owed - credit),
      },
    };
  }

  const statement = (req, studentId) =>
    run(req, async (tx) => {
      const staff = can(req, 'finance.read');
      if (!staff && !(await ownChildren(tx, req)).includes(studentId)) throw notFound('Student');
      return buildStatement(tx, req, studentId);
    });

  const myStatements = (req) =>
    run(req, async (tx) => {
      const out = [];
      for (const id of await ownChildren(tx, req)) out.push(await buildStatement(tx, req, id));
      return out;
    });

  // ── Cash sessions ──────────────────────────────────────────────────────────────────────────
  async function expectedCash(tx, session) {
    const where = { schoolId: session.schoolId, cashSessionId: session.id };
    const [payments, refunds, reversals] = await Promise.all([
      tx.payment.findMany({
        where: { ...where, status: { in: ['CONFIRMED', 'REVERSED', 'PENDING_CONFIRMATION'] } },
      }),
      tx.refund.findMany({ where }),
      tx.paymentReversal.findMany({ where, include: { payment: { select: { amount: true } } } }),
    ]);
    return (
      toCents(session.openingFloat) +
      sumCents(payments.map((p) => p.amount)) -
      sumCents(refunds.map((r) => r.amount)) -
      sumCents(reversals.map((r) => r.payment.amount))
    );
  }

  const listSessions = (req) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const rows = await tx.cashSession.findMany({
        where: { schoolId, ...(!can(req, 'finance.manage') && { userId }) },
        orderBy: { openedAt: 'desc' },
        take: 100,
      });
      const users = await tx.user.findMany({
        where: { id: { in: rows.map((r) => r.userId) } },
        select: { id: true, fullName: true },
      });
      const names = new Map(users.map((u) => [u.id, u.fullName]));
      return Promise.all(
        rows.map(async (r) => ({
          ...presentSession(r),
          cashier: names.get(r.userId) ?? '',
          mine: r.userId === userId,
          ...(!r.closedAt && { expected: fromCents(await expectedCash(tx, r)) }),
        })),
      );
    });

  const openSession = (req, { openingFloat }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      if (await tx.cashSession.findFirst({ where: { schoolId, userId, closedAt: null } })) {
        throw conflict('You already have a cash session open');
      }
      const row = await tx.cashSession.create({ data: { schoolId, userId, openingFloat } });
      await record(tx, ctxOf(req), 'cash_session.opened', 'cash_session', row, {
        after: { openingFloat },
      });
      return presentSession(row);
    });

  const closeSession = (req, id, { version, countedAmount, note }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      await tx.$queryRaw`SELECT 1 FROM cash_sessions WHERE id = ${id}::uuid FOR UPDATE`;
      const session = await tx.cashSession.findFirst({ where: { schoolId, id } });
      if (!session || (session.userId !== userId && !can(req, 'finance.manage'))) {
        throw notFound('Cash session');
      }
      if (session.closedAt) throw conflict('This cash session is already closed');
      const expected = await expectedCash(tx, session);
      if (toCents(countedAmount) !== expected && !note) {
        throw ruleViolation(
          'The count differs from what is expected. Add a note that explains it.',
        );
      }
      await versioned(tx, 'cashSession', req, id, version, {
        closedAt: new Date(),
        expectedAmount: fromCents(expected),
        countedAmount,
        note,
      });
      const row = await tx.cashSession.findFirst({ where: { schoolId, id } });
      await record(tx, ctxOf(req), 'cash_session.closed', 'cash_session', row, {
        after: { expected: fromCents(expected), counted: countedAmount, note },
      });
      return presentSession(row);
    });

  // ── Expenses ───────────────────────────────────────────────────────────────────────────────
  async function loadExpense(tx, schoolId, id) {
    const row = await tx.expense.findFirst({ where: { schoolId, id }, include: EXPENSE_INCLUDE });
    if (!row) throw notFound('Expense');
    return row;
  }

  const listExpenses = (req, { status, from, to }) =>
    run(req, async (tx) => {
      const rows = await tx.expense.findMany({
        where: {
          schoolId: req.auth.schoolId,
          ...(status && { status }),
          ...(dateRange(from, to) && { spentOn: dateRange(from, to) }),
        },
        include: EXPENSE_INCLUDE,
        orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      });
      return rows.map(presentExpense);
    });

  const createExpense = (req, { spentOn, ...body }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const settings = presentSettings(
        await tx.financeSettings.findUnique({ where: { schoolId } }),
      );
      const needsApproval =
        settings.expenseApprovalRequired &&
        (!settings.expenseApprovalThreshold ||
          toCents(body.amount) > toCents(settings.expenseApprovalThreshold));
      const row = await tx.expense.create({
        data: {
          schoolId,
          ...body,
          spentOn: toDate(spentOn),
          currency: await currencyOf(tx, schoolId),
          status: needsApproval ? 'PENDING' : 'APPROVED',
          createdById: userId,
        },
        include: EXPENSE_INCLUDE,
      });
      await record(tx, ctxOf(req), 'expense.recorded', 'expense', row, {
        after: { amount: body.amount, payee: body.payee, status: row.status },
      });
      return presentExpense(row);
    });

  const decideExpense = (req, id, { version, decision, note }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const expense = await loadExpense(tx, schoolId, id);
      const from = decision === 'VOID' ? 'APPROVED' : 'PENDING';
      if (expense.status !== from)
        throw conflict(`This expense is ${expense.status.toLowerCase()}`);
      if (decision === 'APPROVE' && expense.createdById === userId) {
        throw ruleViolation('Someone else must approve an expense you recorded');
      }
      if (decision !== 'APPROVE' && !note) throw ruleViolation('Give a reason');
      const status = { APPROVE: 'APPROVED', REJECT: 'REJECTED', VOID: 'VOID' }[decision];
      await versioned(tx, 'expense', req, id, version, {
        status,
        decidedAt: new Date(),
        decidedById: userId,
        decisionNote: note,
      });
      await record(tx, ctxOf(req), `expense.${status.toLowerCase()}`, 'expense', expense, {
        after: { note },
      });
      return presentExpense(await loadExpense(tx, schoolId, id));
    });

  const attachFile = (req, id, bytes, name) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const expense = await loadExpense(tx, schoolId, id);
      const meta = checkUpload(bytes, { photo: false });
      const file = await tx.expenseFile.create({
        data: { schoolId, expenseId: id, fileName: cleanFileName(name), data: bytes, ...meta },
        select: { id: true },
      });
      await record(tx, ctxOf(req), 'expense.document_added', 'expense', expense, {
        after: { fileId: file.id },
      });
      return presentExpense(await loadExpense(tx, schoolId, id));
    });

  const downloadFile = (req, fileId) =>
    run(req, async (tx) => {
      const file = await tx.expenseFile.findFirst({
        where: { schoolId: req.auth.schoolId, id: fileId, archivedAt: null },
      });
      if (!file) throw notFound('File');
      return { bytes: Buffer.from(file.data), type: file.contentType, name: file.fileName };
    });

  return {
    setup,
    saveSettings,
    createMethod,
    updateMethod,
    createCategory,
    updateCategory,
    createExpenseCategory,
    listStructures,
    createStructure,
    updateStructure,
    listAdjustments,
    createAdjustment,
    endAdjustment,
    generateInvoices,
    createOneInvoice,
    listInvoices,
    getInvoice,
    addLine,
    cancelInvoice,
    listPayments,
    getPayment,
    createPayment,
    allocatePayment,
    releaseAllocation,
    reversePayment,
    refundPayment,
    confirm,
    reject,
    statement,
    myStatements,
    listSessions,
    openSession,
    closeSession,
    listExpenses,
    createExpense,
    decideExpense,
    attachFile,
    downloadFile,
  };
}
