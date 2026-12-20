import { z } from 'zod';
import { EXAM_TYPES, MARK_STATUSES, ROUNDINGS } from '@sms/shared';

const id = z.string().uuid();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Not a real date');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the format HH:MM');
const percent = z.number().min(0).max(100);
const text = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const idParams = z.object({ id }).strict();
export const studentParams = z.object({ studentId: id }).strict();

// ── Grading ──────────────────────────────────────────────────────────────────────────────────
export const gradingSchema = z
  .object({
    version: z.number().int().min(0),
    passMark: percent,
    rounding: z.enum(ROUNDINGS),
    decimals: z.number().int().min(0).max(2),
    rankingEnabled: z.boolean(),
    rankingTies: z.enum(['SHARE', 'DENSE']),
    promotionMinAverage: percent,
    promotionMaxFailed: z.number().int().min(0).max(50),
    bands: z
      .array(
        z
          .object({
            letter: z.string().trim().min(1).max(5),
            minPercent: percent,
            remark: text(50),
          })
          .strict(),
      )
      .max(30),
    subjectRules: z
      .array(
        z
          .object({
            subjectId: id,
            passMark: percent.nullish().transform((v) => v ?? null),
            inAverage: z.boolean(),
            requiredForPromotion: z.boolean(),
          })
          .strict(),
      )
      .max(200)
      .refine((r) => new Set(r.map((x) => x.subjectId)).size === r.length, {
        message: 'A subject has two rules',
      }),
  })
  .strict();

// ── Examinations and papers ──────────────────────────────────────────────────────────────────
const examFields = {
  name: z.string().trim().min(1).max(100),
  type: z.enum(EXAM_TYPES),
  weight: z.number().gt(0).max(100),
};
export const examSchema = z.object({ termId: id, ...examFields }).strict();
export const examUpdateSchema = z
  .object({ version: z.number().int().min(1), ...examFields })
  .strict();
export const examListQuery = z
  .object({ termId: id.optional(), academicYearId: id.optional() })
  .strict();

const max = z
  .number()
  .gt(0)
  .max(10000)
  .refine((n) => (String(n).split('.')[1] ?? '').length <= 2, {
    message: 'At most two decimal places',
  });
const schedule = {
  date: day.nullish().transform((v) => v ?? null),
  startTime: time.nullish().transform((v) => v ?? null),
  endTime: time.nullish().transform((v) => v ?? null),
};
const timesOk = [
  (p) => (p.endTime ? Boolean(p.startTime) && p.endTime > p.startTime : true),
  { path: ['endTime'], message: 'The paper must end after it starts' },
];
export const papersSchema = z
  .object({
    classId: id,
    /** Absent = every subject the class takes. */
    classSubjectIds: z.array(id).min(1).max(100).optional(),
    maxMarks: max,
    ...schedule,
  })
  .strict()
  .refine(...timesOk);
export const paperUpdateSchema = z
  .object({ version: z.number().int().min(1), maxMarks: max, ...schedule })
  .strict()
  .refine(...timesOk);
export const paperListQuery = z
  .object({
    examId: id.optional(),
    classId: id.optional(),
    termId: id.optional(),
    status: z.enum(['DRAFT', 'SUBMITTED', 'REVIEWED', 'APPROVED', 'PUBLISHED']).optional(),
  })
  .strict();

// ── Marks ────────────────────────────────────────────────────────────────────────────────────
const markEntry = z
  .object({
    enrollmentId: id,
    status: z.enum(MARK_STATUSES),
    score: z
      .number()
      .nullish()
      .transform((v) => v ?? null),
    remark: text(300),
    /** The version of the mark you saw; absent only for a student with no mark yet. */
    version: z.number().int().positive().optional(),
  })
  .strict();
export const marksSchema = z
  .object({
    entries: z
      .array(markEntry)
      .min(1)
      .max(300)
      .refine((e) => new Set(e.map((x) => x.enrollmentId)).size === e.length, {
        message: 'A student is listed twice',
      }),
  })
  .strict();

/** What a device sends; unknown fields of its local record are dropped. */
export const offlineMarkCreate = z
  .object({
    paperId: id,
    enrollmentId: id,
    status: z.enum(MARK_STATUSES),
    score: z
      .number()
      .nullish()
      .transform((v) => v ?? null),
    remark: text(300),
  })
  .strip();
export const offlineMarkUpdate = z
  .object({
    status: z.enum(MARK_STATUSES),
    score: z
      .number()
      .nullish()
      .transform((v) => v ?? null),
    remark: text(300),
  })
  .strip();

// ── Workflow and corrections ─────────────────────────────────────────────────────────────────
export const transitionSchema = z
  .object({
    action: z.enum(['submit', 'review', 'approve', 'publish', 'reject', 'reopen', 'unpublish']),
    version: z.number().int().min(1),
    note: text(300),
  })
  .strict();

export const correctionSchema = z
  .object({
    markId: id,
    status: z.enum(MARK_STATUSES),
    score: z
      .number()
      .nullish()
      .transform((v) => v ?? null),
    remark: text(300),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();
export const correctionDecisionSchema = z
  .object({
    version: z.number().int().min(1),
    approve: z.boolean(),
    note: text(300),
  })
  .strict();
export const correctionListQuery = z
  .object({ state: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), paperId: id.optional() })
  .strict();

// ── Reports ──────────────────────────────────────────────────────────────────────────────────
export const resultScope = z
  .object({ academicYearId: id.optional(), termId: id.optional() })
  .strict();
export const classReportQuery = z
  .object({
    classId: id,
    academicYearId: id.optional(),
    termId: id.optional(),
    format: z.enum(['json', 'xlsx']).default('json'),
  })
  .strict();
export const examSummaryQuery = z.object({ examId: id }).strict();
