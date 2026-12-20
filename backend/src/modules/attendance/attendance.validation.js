import { z } from 'zod';
import { STAFF_ATTENDANCE_STATUSES, STUDENT_ATTENDANCE_STATUSES } from '@sms/shared';

const id = z.string().uuid();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'Not a real date');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the format HH:MM');
const session = z.coerce.number().int().min(0).max(12);
const status = z.enum(STUDENT_ATTENDANCE_STATUSES);
const remark = z
  .string()
  .trim()
  .max(300)
  .nullish()
  .transform((v) => v || null);

export const settingsSchema = z
  .object({
    version: z.number().int().min(0),
    periodsPerDay: z.number().int().min(0).max(12),
    approvalRequired: z.boolean(),
    lateCountsAsPresent: z.boolean(),
    excusedRule: z.enum(['EXCLUDE', 'PRESENT', 'ABSENT']),
    correctionWindowDays: z.number().int().min(0).max(366),
    lowThreshold: z.number().int().min(0).max(100),
    staffLateAfter: time,
  })
  .strict();

export const registerQuery = z.object({ date: day, session: session.default(0) }).strict();

export const markSchema = z
  .object({
    date: day,
    session: session.default(0),
    entries: z
      .array(
        z
          .object({
            enrollmentId: id,
            status,
            remark,
            version: z.number().int().positive().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200)
      .refine((e) => new Set(e.map((x) => x.enrollmentId)).size === e.length, {
        message: 'A student is listed twice',
      }),
  })
  .strict();

export const approveSchema = z.object({ date: day, session: session.default(0) }).strict();

/** What a device sends; unknown fields of its local record are dropped. */
export const offlineCreateSchema = z
  .object({ enrollmentId: id, date: day, session: session.default(0), status, remark })
  .strip();
export const offlineUpdateSchema = z.object({ status, remark }).strip();

const MAX_DAYS = 366;
const range = { from: day, to: day };
const validRange = (v) => {
  const days = (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000;
  return days >= 0 && days <= MAX_DAYS;
};
const rangeMessage = { message: 'Choose a period of at most one year', path: ['to'] };

export const rangeQuery = z.object(range).strict().refine(validRange, rangeMessage);
export const summaryQuery = z
  .object({ ...range, classId: id.optional(), format: z.enum(['json', 'xlsx']).default('json') })
  .strict()
  .refine(validRange, rangeMessage);

export const staffDayQuery = z.object({ date: day }).strict();
export const staffMarkSchema = z
  .object({
    date: day,
    entries: z
      .array(
        z
          .object({
            staffId: id,
            status: z.enum(STAFF_ATTENDANCE_STATUSES),
            checkIn: time.nullish(),
            checkOut: time.nullish(),
            remark,
          })
          .strict(),
      )
      .min(1)
      .max(200)
      .refine((e) => new Set(e.map((x) => x.staffId)).size === e.length, {
        message: 'A staff member is listed twice',
      }),
  })
  .strict();

export const notifySchema = z.object({ date: day }).strict();
export const classParams = z.object({ classId: id });
export const idParams = z.object({ id });
export const studentParams = z.object({ studentId: id });
