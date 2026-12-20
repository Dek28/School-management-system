/**
 * Money rules shared by the online API and the offline sync. Everything runs inside a tenant
 * transaction (`tx`) and is backed by database constraints and triggers, which have the last word.
 * Amounts are handled as BigInt cents and written as strings; JavaScript floats are never used.
 */
import {
  DEFAULT_PAYMENT_METHODS,
  ERROR_CODES,
  fromCents,
  minCents,
  sumCents,
  toCents,
} from '@sms/shared';
import { onPaymentConfirmed } from '../communication/triggers.js';
import { nextNumber } from '../../database/numberSequence.js';
import { ApiError } from '../../utils/ApiError.js';
import { record, ruleViolation, today, toDate } from '../students/core.js';

export const money = (value) =>
  value === null || value === undefined ? null : fromCents(toCents(value));
export const dayString = (d) => (d ? d.toISOString().slice(0, 10) : null);
export const iso = (d) => d?.toISOString() ?? null;
export const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
export const conflict = (message) => new ApiError(409, ERROR_CODES.CONFLICT, message);
export const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload and try again.',
  );

export const studentName = (s) => [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ');
export const STUDENT_SELECT = {
  select: { id: true, admissionNo: true, firstName: true, otherNames: true, lastName: true },
};
export const presentStudentRef = (s) =>
  s && { id: s.id, admissionNo: s.admissionNo, name: studentName(s) };

// ── Setup ────────────────────────────────────────────────────────────────────────────────────
export const presentSettings = (s) => ({
  id: s?.id ?? null,
  offlinePaymentsEnabled: s?.offlinePaymentsEnabled ?? false,
  offlinePaymentLimit: money(s?.offlinePaymentLimit),
  offlineDailyLimit: money(s?.offlineDailyLimit),
  expenseApprovalRequired: s?.expenseApprovalRequired ?? true,
  expenseApprovalThreshold: money(s?.expenseApprovalThreshold),
  version: s?.version ?? 0,
});

export const presentMethod = (m) => ({
  id: m.id,
  code: m.code,
  name: m.name,
  kind: m.kind,
  requiresReference: m.requiresReference,
  archived: Boolean(m.archivedAt),
  version: m.version,
});

/** A school gets the usual payment methods the first time it uses finance. */
export async function ensureMethods(tx, schoolId) {
  if (await tx.paymentMethod.count({ where: { schoolId } })) return;
  await tx.paymentMethod.createMany({
    data: DEFAULT_PAYMENT_METHODS.map((m) => ({ ...m, schoolId })),
    skipDuplicates: true,
  });
}

export async function currencyOf(tx, schoolId) {
  const school = await tx.school.findFirst({
    where: { id: schoolId },
    select: { defaultCurrency: true },
  });
  return school.defaultCurrency;
}

// ── Invoices ─────────────────────────────────────────────────────────────────────────────────
export function invoiceState(inv) {
  if (inv.status === 'CANCELLED') return 'CANCELLED';
  const total = toCents(inv.totalAmount);
  const paid = toCents(inv.paidAmount);
  if (paid >= total) return 'PAID';
  if (dayString(inv.dueDate) < today()) return 'OVERDUE';
  return paid > 0n ? 'PARTIALLY_PAID' : 'ISSUED';
}

export const balanceCents = (inv) =>
  inv.status === 'CANCELLED' ? 0n : toCents(inv.totalAmount) - toCents(inv.paidAmount);

export const presentInvoice = (inv) => ({
  id: inv.id,
  number: inv.number,
  studentId: inv.studentId,
  student: presentStudentRef(inv.student),
  academicYearId: inv.academicYearId,
  termId: inv.termId,
  currency: inv.currency,
  issueDate: dayString(inv.issueDate),
  dueDate: dayString(inv.dueDate),
  total: money(inv.totalAmount),
  paid: money(inv.paidAmount),
  balance: fromCents(balanceCents(inv)),
  state: invoiceState(inv),
  note: inv.note,
  cancelReason: inv.cancelReason,
  version: inv.version,
  ...(inv.invoiceLines && {
    lines: inv.invoiceLines.map((l) => ({
      id: l.id,
      lineType: l.lineType,
      feeCategoryId: l.feeCategoryId,
      category: l.feeCategory?.name,
      description: l.description,
      amount: money(l.amount),
      createdAt: iso(l.createdAt),
    })),
  }),
});

export async function nextInvoiceNumber(tx) {
  const year = today().slice(0, 4);
  const n = await nextNumber(tx, 'invoice', year);
  return `INV-${year}-${String(n).padStart(6, '0')}`;
}

async function nextReceiptNumber(tx) {
  const year = today().slice(0, 4);
  const n = await nextNumber(tx, 'receipt', year);
  return `RCP-${year}-${String(n).padStart(6, '0')}`;
}

/** Fees first, then reductions, so that the running total is never negative. */
export async function createInvoice(tx, ctx, data, lines) {
  const invoice = await tx.invoice.create({
    data: {
      schoolId: ctx.schoolId,
      ...data,
      number: await nextInvoiceNumber(tx),
      issueDate: toDate(today()),
      createdById: ctx.audit.userId,
    },
  });
  const ordered = [...lines].sort(
    (a, b) => (a.lineType === 'FEE' ? 0 : 1) - (b.lineType === 'FEE' ? 0 : 1),
  );
  for (const line of ordered) {
    await tx.invoiceLine.create({
      data: {
        ...line,
        schoolId: ctx.schoolId,
        invoiceId: invoice.id,
        createdById: ctx.audit.userId,
      },
    });
  }
  const saved = await tx.invoice.findFirst({ where: { schoolId: ctx.schoolId, id: invoice.id } });
  await record(tx, ctx, 'invoice.issued', 'invoice', saved, {
    after: {
      number: saved.number,
      total: money(saved.totalAmount),
      dueDate: dayString(saved.dueDate),
    },
  });
  return saved;
}

// ── Payments ─────────────────────────────────────────────────────────────────────────────────
export const PAYMENT_INCLUDE = {
  student: STUDENT_SELECT,
  method: true,
  paymentAllocations: {
    include: { invoice: { select: { number: true } } },
    orderBy: { createdAt: 'asc' },
  },
  refunds: { include: { method: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
  paymentReversals: true,
};

/** Confirmed money not yet placed on an invoice or given back. */
export const creditCents = (p) =>
  p.status === 'CONFIRMED'
    ? toCents(p.amount) -
      sumCents(p.paymentAllocations.map((a) => a.amount)) -
      sumCents(p.refunds.map((r) => r.amount))
    : 0n;

export function presentPayment(p) {
  const out = {
    id: p.id,
    studentId: p.studentId,
    student: presentStudentRef(p.student),
    methodId: p.methodId,
    method: p.method?.name,
    methodKind: p.method?.kind,
    amount: money(p.amount),
    currency: p.currency,
    paidOn: dayString(p.paidOn),
    reference: p.reference,
    payerName: p.payerName,
    note: p.note,
    status: p.status,
    verification: p.verification,
    source: p.source,
    provisionalRef: p.provisionalRef,
    receiptNumber: p.receiptNumber,
    reviewFlags: p.reviewFlags ? p.reviewFlags.split(',') : [],
    rejectedReason: p.rejectedReason,
    confirmedAt: iso(p.confirmedAt),
    createdAt: iso(p.createdAt),
    updatedAt: iso(p.updatedAt),
    version: p.version,
  };
  if (p.paymentAllocations) {
    // Releases are negative rows; the net per invoice is what the payment holds there.
    const net = new Map();
    for (const a of p.paymentAllocations) {
      const row = net.get(a.invoiceId) ?? { number: a.invoice.number, cents: 0n };
      row.cents += toCents(a.amount);
      net.set(a.invoiceId, row);
    }
    out.allocations = [...net]
      .filter(([, r]) => r.cents !== 0n)
      .map(([invoiceId, r]) => ({ invoiceId, number: r.number, amount: fromCents(r.cents) }));
    out.refunds = p.refunds.map((r) => ({
      id: r.id,
      amount: money(r.amount),
      method: r.method.name,
      reason: r.reason,
      createdAt: iso(r.createdAt),
    }));
    out.reversal = p.paymentReversals[0]
      ? { reason: p.paymentReversals[0].reason, createdAt: iso(p.paymentReversals[0].createdAt) }
      : null;
    out.credit = fromCents(creditCents(p));
  }
  return out;
}

export async function loadPayment(tx, schoolId, id) {
  const payment = await tx.payment.findFirst({
    where: { schoolId, id },
    include: PAYMENT_INCLUDE,
  });
  if (!payment) throw notFound('Payment');
  return payment;
}

/** The till the person has open, for cash that physically goes in or out of it. */
export async function openSessionId(tx, schoolId, userId, method) {
  if (method.kind !== 'CASH') return null;
  const session = await tx.cashSession.findFirst({
    where: { schoolId, userId, closedAt: null },
    select: { id: true },
  });
  return session?.id ?? null;
}

async function lockStudent(tx, schoolId, studentId) {
  // Serialises money movements of one student, so that two payments cannot claim one balance.
  await tx.$queryRaw`
    SELECT 1 FROM students WHERE school_id = ${schoolId}::uuid AND id = ${studentId}::uuid FOR UPDATE`;
}

/**
 * Places a confirmed payment on invoices. With `requested`, exactly those amounts; without it,
 * the oldest open invoices first. What is left stays on the payment as credit.
 */
export async function allocate(tx, ctx, payment, requested) {
  await lockStudent(tx, ctx.schoolId, payment.studentId);
  const current = await loadPayment(tx, ctx.schoolId, payment.id);
  if (current.status !== 'CONFIRMED')
    throw ruleViolation('Only a confirmed payment can be allocated');
  let credit = creditCents(current);
  const open = await tx.invoice.findMany({
    where: { schoolId: ctx.schoolId, studentId: payment.studentId, status: 'ISSUED' },
    orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
  });
  const plan = [];
  if (requested) {
    const byId = new Map(open.map((i) => [i.id, i]));
    for (const { invoiceId, amount } of requested) {
      const invoice = byId.get(invoiceId);
      if (!invoice) throw ruleViolation('That invoice does not belong to this student');
      const cents = toCents(amount);
      if (cents > balanceCents(invoice)) {
        throw ruleViolation(
          `${invoice.number} only has ${fromCents(balanceCents(invoice))} to pay`,
        );
      }
      if (cents > credit) throw ruleViolation('The amounts add up to more than the payment');
      credit -= cents;
      plan.push({ invoiceId, cents });
    }
  } else {
    for (const invoice of open) {
      const cents = minCents(credit, balanceCents(invoice));
      if (cents <= 0n) continue;
      credit -= cents;
      plan.push({ invoiceId: invoice.id, cents });
    }
  }
  for (const { invoiceId, cents } of plan) {
    await tx.paymentAllocation.create({
      data: {
        schoolId: ctx.schoolId,
        paymentId: payment.id,
        invoiceId,
        amount: fromCents(cents),
        createdById: ctx.audit.userId,
      },
    });
  }
  return plan.length;
}

/** Issues the receipt and places the money. */
async function onConfirmed(tx, ctx, id, requested, action) {
  const payment = await loadPayment(tx, ctx.schoolId, id);
  await allocate(tx, ctx, payment, requested);
  const saved = await loadPayment(tx, ctx.schoolId, id);
  await record(tx, ctx, action, 'payment', saved, {
    after: {
      receiptNumber: saved.receiptNumber,
      amount: money(saved.amount),
      method: saved.method.name,
      verification: saved.verification,
    },
  });
  await onPaymentConfirmed(tx, ctx.schoolId, saved, await currencyOf(tx, ctx.schoolId));
  return saved;
}

const sameRequest = (p, input) =>
  p.studentId === input.studentId &&
  p.methodId === input.methodId &&
  toCents(p.amount) === toCents(input.amount) &&
  dayString(p.paidOn) === input.paidOn &&
  (p.reference ?? null) === input.reference;

/** The payment already recorded under this key, if the request is the same one again. */
export async function replayOf(tx, schoolId, key, input) {
  const existing = await tx.payment.findFirst({
    where: { schoolId, idempotencyKey: key },
    include: PAYMENT_INCLUDE,
  });
  if (!existing) return null;
  if (!sameRequest(existing, input)) {
    throw conflict('This Idempotency-Key was already used for a different payment');
  }
  return existing;
}

async function assertPayable(tx, schoolId, input) {
  const student = await tx.student.findFirst({ where: { schoolId, id: input.studentId } });
  if (!student) throw ruleViolation('Unknown student');
  if (input.paidOn > dayString(new Date(Date.now() + 86_400_000))) {
    throw ruleViolation('The payment date is in the future');
  }
}

/** A payment taken by staff, online: confirmed at once, always labelled as recorded manually. */
export async function recordPayment(tx, ctx, input, key) {
  const { schoolId } = ctx;
  const userId = ctx.audit.userId;
  await assertPayable(tx, schoolId, input);
  const method = await tx.paymentMethod.findFirst({
    where: { schoolId, id: input.methodId, archivedAt: null },
  });
  if (!method) throw ruleViolation('Choose a payment method that is in use');
  if (method.requiresReference && !input.reference) {
    throw ruleViolation(`${method.name} payments need the transaction reference`);
  }
  if (input.reference) {
    const used = await tx.payment.findFirst({
      where: {
        schoolId,
        methodId: method.id,
        reference: { equals: input.reference, mode: 'insensitive' },
        status: { in: ['PENDING_CONFIRMATION', 'CONFIRMED'] },
      },
    });
    if (used) throw conflict(`The reference ${input.reference} is already recorded`);
  }
  const { allocations, paidOn, ...data } = input;
  const row = await tx.payment.create({
    data: {
      schoolId,
      ...data,
      paidOn: toDate(paidOn),
      currency: await currencyOf(tx, schoolId),
      status: 'CONFIRMED',
      idempotencyKey: key,
      receiptNumber: await nextReceiptNumber(tx),
      receivedById: userId,
      confirmedById: userId,
      confirmedAt: new Date(),
      cashSessionId: await openSessionId(tx, schoolId, userId, method),
    },
  });
  return onConfirmed(tx, ctx, row.id, allocations, 'payment.recorded');
}

/**
 * Cash taken on a device without a connection. The money has already changed hands, so it is
 * never dropped: it arrives PENDING, with a flag for everything a reviewer should look at.
 */
export async function recordOfflinePayment(tx, ctx, id, input) {
  const { schoolId } = ctx;
  const userId = ctx.audit.userId;
  await assertPayable(tx, schoolId, input);
  await ensureMethods(tx, schoolId);
  const cash = await tx.paymentMethod.findFirst({
    where: { schoolId, kind: 'CASH' },
    orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { code: 'asc' }],
  });
  if (!cash) throw ruleViolation('The school has no cash payment method');
  const settings = presentSettings(await tx.financeSettings.findUnique({ where: { schoolId } }));
  const cents = toCents(input.amount);
  const flags = [];
  if (!settings.offlinePaymentsEnabled) flags.push('OFFLINE_DISABLED');
  if (settings.offlinePaymentLimit && cents > toCents(settings.offlinePaymentLimit)) {
    flags.push('OVER_LIMIT');
  }
  if (settings.offlineDailyLimit) {
    const day = await tx.payment.findMany({
      where: {
        schoolId,
        source: 'OFFLINE',
        receivedById: userId,
        paidOn: toDate(input.paidOn),
        status: { not: 'REJECTED' },
      },
      select: { amount: true },
    });
    if (sumCents(day.map((p) => p.amount)) + cents > toCents(settings.offlineDailyLimit)) {
      flags.push('OVER_DAILY_LIMIT');
    }
  }
  const twin = await tx.payment.findFirst({
    where: {
      schoolId,
      studentId: input.studentId,
      amount: input.amount,
      paidOn: toDate(input.paidOn),
      status: { in: ['PENDING_CONFIRMATION', 'CONFIRMED'] },
    },
  });
  if (twin) flags.push('POSSIBLE_DUPLICATE');
  const open = await tx.invoice.findMany({
    where: { schoolId, studentId: input.studentId, status: 'ISSUED' },
  });
  if (cents > open.reduce((t, i) => t + balanceCents(i), 0n)) flags.push('MORE_THAN_OWED');

  const { paidOn, ...data } = input;
  await tx.payment.create({
    data: {
      id,
      schoolId,
      ...data,
      paidOn: toDate(paidOn),
      methodId: cash.id,
      currency: await currencyOf(tx, schoolId),
      status: 'PENDING_CONFIRMATION',
      source: 'OFFLINE',
      idempotencyKey: `offline:${id}`,
      reviewFlags: flags.join(',') || null,
      receivedById: userId,
      cashSessionId: await openSessionId(tx, schoolId, userId, cash),
    },
  });
  const saved = await loadPayment(tx, schoolId, id);
  await record(tx, ctx, 'payment.received_offline', 'payment', saved, {
    after: { amount: money(saved.amount), provisionalRef: saved.provisionalRef, flags },
  });
  return saved;
}

async function decidePending(tx, ctx, id, version, data) {
  const { count } = await tx.payment.updateMany({
    where: { schoolId: ctx.schoolId, id, version, status: 'PENDING_CONFIRMATION' },
    data,
  });
  if (count === 1) return;
  const exists = await loadPayment(tx, ctx.schoolId, id);
  if (exists.status !== 'PENDING_CONFIRMATION') throw conflict('This payment was already decided');
  throw versionConflict();
}

export async function confirmPayment(tx, ctx, id, { version, allocations }) {
  await decidePending(tx, ctx, id, version, {
    status: 'CONFIRMED',
    receiptNumber: await nextReceiptNumber(tx),
    confirmedById: ctx.audit.userId,
    confirmedAt: new Date(),
    updatedById: ctx.audit.userId,
  });
  return onConfirmed(tx, ctx, id, allocations, 'payment.confirmed');
}

export async function rejectPayment(tx, ctx, id, { version, reason }) {
  await decidePending(tx, ctx, id, version, {
    status: 'REJECTED',
    rejectedReason: reason,
    updatedById: ctx.audit.userId,
  });
  const saved = await loadPayment(tx, ctx.schoolId, id);
  await record(tx, ctx, 'payment.rejected', 'payment', saved, { after: { reason } });
  return saved;
}
