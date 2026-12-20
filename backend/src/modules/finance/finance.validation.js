import { z } from 'zod';
import { ADJUSTMENT_KINDS, FEE_KINDS, METHOD_KINDS, MONEY_PATTERN, toCents } from '@sms/shared';

const id = z.string().uuid();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Not a real date');
const version = z.number().int().min(1);
const name = z.string().trim().min(1).max(80);
const text = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const reason = z.string().trim().min(3, 'Give a reason').max(300);

/** Money is sent as a string so that it never passes through a floating-point number. */
const amountOrZero = z
  .string()
  .regex(MONEY_PATTERN, 'Enter an amount such as 25 or 25.50 (at most 2 decimals)');
const amount = amountOrZero.refine(
  (v) => MONEY_PATTERN.test(v) && toCents(v) > 0n,
  'The amount must be more than zero',
);
const maybeAmount = amount.nullish().transform((v) => v ?? null);

export const idParams = z.object({ id }).strict();
export const studentParams = z.object({ studentId: id }).strict();

// ── Setup ────────────────────────────────────────────────────────────────────────────────────
export const settingsSchema = z
  .object({
    version: z.number().int().min(0),
    offlinePaymentsEnabled: z.boolean(),
    offlinePaymentLimit: maybeAmount,
    offlineDailyLimit: maybeAmount,
    expenseApprovalRequired: z.boolean(),
    expenseApprovalThreshold: amountOrZero.nullish().transform((v) => v ?? null),
  })
  .strict();

export const methodSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{2,20}$/, 'Use 2 to 20 letters or digits'),
    name: z.string().trim().min(1).max(60),
    kind: z.enum(METHOD_KINDS),
    requiresReference: z.boolean(),
  })
  .strict();
export const methodUpdateSchema = z
  .object({
    version,
    name: z.string().trim().min(1).max(60).optional(),
    requiresReference: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .strict();

export const categorySchema = z.object({ name, kind: z.enum(FEE_KINDS) }).strict();
export const categoryUpdateSchema = z
  .object({ version, name: name.optional(), archived: z.boolean().optional() })
  .strict();

export const structureListQuery = z.object({ academicYearId: id.optional() }).strict();
export const structureSchema = z
  .object({
    academicYearId: id,
    termId: id.nullish().transform((v) => v ?? null),
    gradeLevelId: id.nullish().transform((v) => v ?? null),
    classId: id.nullish().transform((v) => v ?? null),
    feeCategoryId: id,
    amount,
  })
  .strict()
  .refine((v) => !(v.gradeLevelId && v.classId), {
    message: 'Choose a grade level or a class, not both',
  });
export const structureUpdateSchema = z
  .object({ version, amount: amount.optional(), archived: z.boolean().optional() })
  .strict();

export const adjustmentListQuery = z.object({ studentId: id.optional() }).strict();
export const adjustmentSchema = z
  .object({
    studentId: id,
    academicYearId: id,
    feeCategoryId: id.nullish().transform((v) => v ?? null),
    kind: z.enum(ADJUSTMENT_KINDS),
    method: z.enum(['PERCENT', 'AMOUNT']),
    value: amount,
    reason,
  })
  .strict()
  .refine(
    (v) => v.method !== 'PERCENT' || !MONEY_PATTERN.test(v.value) || toCents(v.value) <= 10000n,
    {
      message: 'A percentage cannot be more than 100',
      path: ['value'],
    },
  )
  .refine((v) => v.kind !== 'CHARGE' || (v.method === 'AMOUNT' && v.feeCategoryId), {
    message: 'An extra charge needs a fee category and an amount',
    path: ['feeCategoryId'],
  });

// ── Invoices ─────────────────────────────────────────────────────────────────────────────────
export const generateSchema = z
  .object({
    academicYearId: id,
    termId: id.nullish().transform((v) => v ?? null),
    classId: id.nullish().transform((v) => v ?? null),
    gradeLevelId: id.nullish().transform((v) => v ?? null),
    studentId: id.nullish().transform((v) => v ?? null),
    dueDate: day,
    preview: z.boolean().default(false),
  })
  .strict();

export const invoiceSchema = z
  .object({
    studentId: id,
    academicYearId: id,
    dueDate: day,
    note: text(300),
    lines: z
      .array(z.object({ feeCategoryId: id, amount, description: text(150) }).strict())
      .min(1)
      .max(30),
  })
  .strict();

export const invoiceListQuery = z
  .object({
    studentId: id.optional(),
    classId: id.optional(),
    state: z.enum(['OPEN', 'OVERDUE', 'PAID', 'CANCELLED']).optional(),
  })
  .strict();

export const lineSchema = z
  .object({
    lineType: z.enum(['FEE', 'DISCOUNT', 'SCHOLARSHIP', 'WAIVER']),
    feeCategoryId: id,
    amount,
    description: reason.max(150),
  })
  .strict();

export const cancelSchema = z.object({ version, reason }).strict();

// ── Payments ─────────────────────────────────────────────────────────────────────────────────
const allocations = z
  .array(z.object({ invoiceId: id, amount }).strict())
  .max(50)
  .refine((a) => new Set(a.map((x) => x.invoiceId)).size === a.length, {
    message: 'An invoice is listed twice',
  });

export const paymentSchema = z
  .object({
    studentId: id,
    methodId: id,
    amount,
    paidOn: day,
    reference: text(80),
    payerName: text(150),
    note: text(300),
    allocations: allocations.optional(),
  })
  .strict();

export const idempotencyKey = z
  .string({
    error: (issue) => (issue.input === undefined ? 'Send an Idempotency-Key header' : undefined),
  })
  .regex(/^[A-Za-z0-9._:-]{8,80}$/, 'Invalid Idempotency-Key');

export const paymentListQuery = z
  .object({
    studentId: id.optional(),
    status: z.enum(['PENDING_CONFIRMATION', 'CONFIRMED', 'REJECTED', 'REVERSED']).optional(),
    from: day.optional(),
    to: day.optional(),
  })
  .strict();

export const allocateSchema = z.object({ allocations: allocations.optional() }).strict();
export const releaseSchema = z.object({ invoiceId: id, amount, reason }).strict();
export const reverseSchema = z.object({ reason }).strict();
export const refundSchema = z
  .object({ amount, methodId: id, reference: text(80), reason })
  .strict();
export const confirmSchema = z.object({ version, allocations: allocations.optional() }).strict();
export const rejectSchema = z.object({ version, reason }).strict();

/** What a device may push for a payment taken without a connection: cash only. */
export const offlinePaymentCreate = z
  .object({
    studentId: id,
    amount,
    paidOn: day,
    provisionalRef: z.string().trim().min(3).max(40),
    payerName: text(150),
    note: text(300),
  })
  .strip();

// ── Cash sessions ────────────────────────────────────────────────────────────────────────────
export const openSessionSchema = z.object({ openingFloat: amountOrZero }).strict();
export const closeSessionSchema = z
  .object({ version, countedAmount: amountOrZero, note: text(300) })
  .strict();

// ── Expenses ─────────────────────────────────────────────────────────────────────────────────
export const expenseCategorySchema = z.object({ name }).strict();
export const expenseListQuery = z
  .object({
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'VOID']).optional(),
    from: day.optional(),
    to: day.optional(),
  })
  .strict();
export const expenseSchema = z
  .object({
    categoryId: id,
    methodId: id,
    amount,
    spentOn: day,
    payee: z.string().trim().min(1).max(150),
    description: z.string().trim().min(1).max(300),
    reference: text(80),
  })
  .strict();
export const decisionSchema = z
  .object({ version, decision: z.enum(['APPROVE', 'REJECT', 'VOID']), note: text(300) })
  .strict();
export const fileQuery = z.object({ name: z.string().max(200).default('receipt') }).strict();

// ── Reports ──────────────────────────────────────────────────────────────────────────────────
export const REPORTS = [
  'collections',
  'methods',
  'outstanding',
  'income',
  'expenses',
  'expected',
  'scholarships',
  'discounts',
];
export const reportParams = z.object({ name: z.enum(REPORTS) }).strict();
export const reportQuery = z
  .object({
    from: day.optional(),
    to: day.optional(),
    group: z.enum(['day', 'week', 'month']).default('day'),
    academicYearId: id.optional(),
    format: z.enum(['json', 'xlsx']).default('json'),
  })
  .strict();
