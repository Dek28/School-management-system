import { z } from 'zod';

const id = z.string().uuid();
export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'Not a real date');
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the format HH:MM');
const optionalId = id.nullish().transform((v) => v ?? null);

export const idParams = z.object({ id }).strict();

export const settingsSchema = z
  .object({
    version: z.number().int().min(0),
    workingDays: z
      .array(z.number().int().min(0).max(6))
      .min(1, 'Choose at least one working day')
      .max(7)
      .refine((d) => new Set(d).size === d.length, 'A day is listed twice'),
  })
  .strict();

const periodFields = {
  name: z.string().trim().min(1).max(50),
  kind: z.enum(['LESSON', 'BREAK']),
  startTime: time,
  endTime: time,
};
const endsAfterStart = [
  (p) => p.endTime > p.startTime,
  { path: ['endTime'], message: 'The period must end after it starts' },
];
export const periodSchema = z
  .object(periodFields)
  .strict()
  .refine(...endsAfterStart);
export const periodUpdateSchema = z
  .object({ version: z.number().int().min(1), ...periodFields })
  .strict()
  .refine(...endsAfterStart);

const lessonFields = {
  classId: id,
  sectionId: optionalId,
  day: z.number().int().min(0).max(6),
  periodId: id,
  classSubjectId: id,
  teacherId: optionalId,
  classroomId: optionalId,
};
export const lessonSchema = z.object(lessonFields).strict();
export const lessonUpdateSchema = z
  .object({ version: z.number().int().min(1), ...lessonFields })
  .strict();

export const timetableQuery = z
  .object({
    academicYearId: id.optional(),
    classId: id.optional(),
    teacherId: id.optional(),
    classroomId: id.optional(),
    studentId: id.optional(),
  })
  .strict();

export const exportQuery = z
  .object({ view: z.enum(['class', 'teacher', 'room', 'student']), id })
  .strict();

export const substitutionSchema = z
  .object({
    entryId: id,
    date: day,
    substituteId: id,
    classroomId: optionalId,
    note: z
      .string()
      .trim()
      .max(300)
      .nullish()
      .transform((v) => v || null),
  })
  .strict();

export const rangeQuery = z
  .object({ from: day, to: day })
  .strict()
  .refine((q) => q.to >= q.from, { path: ['to'], message: 'Must not be before "from"' })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 400 * 86_400_000, {
    path: ['to'],
    message: 'Choose at most 400 days',
  });
