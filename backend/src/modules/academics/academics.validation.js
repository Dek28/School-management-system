import { z } from 'zod';

const id = z.string().uuid();
const version = z.number().int().min(1);
const name = (max = 100) => z.string().trim().min(1).max(max);
const code = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/, 'Use letters, digits and . _ / - only')
  .transform((v) => v.toUpperCase());
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Not a real date')
  .refine((v) => new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Not a real date');
const capacity = z.number().int().min(1).max(500);

export const idParams = z.object({ id }).strict();
export const versionBody = z.object({ version }).strict();
export const includeArchived = z.enum(['true', 'false']).default('false');

// ── Academic years ───────────────────────────────────────────────────────────────────────────
export const createYearSchema = z
  .object({ name: name(), startDate: isoDate, endDate: isoDate })
  .strict()
  .refine((v) => v.endDate > v.startDate, {
    path: ['endDate'],
    message: 'Must be after the start',
  });

export const updateYearSchema = z
  .object({
    version,
    name: name().optional(),
    startDate: isoDate.optional(),
    endDate: isoDate.optional(),
  })
  .strict();

export const rolloverSchema = z
  .object({
    name: name(),
    startDate: isoDate,
    endDate: isoDate,
    copyTerms: z.boolean().default(false),
    copyClasses: z.boolean().default(true),
  })
  .strict()
  .refine((v) => v.endDate > v.startDate, {
    path: ['endDate'],
    message: 'Must be after the start',
  });

// ── Simple resources ─────────────────────────────────────────────────────────────────────────
const termFields = {
  name: name(),
  kind: z.enum(['TERM', 'SEMESTER', 'EXAM_PERIOD', 'HOLIDAY']),
  startDate: isoDate,
  endDate: isoDate,
  sequence: z.number().int().min(1).max(100),
};
export const createTermSchema = z
  .object({ academicYearId: id, ...termFields, sequence: termFields.sequence.default(1) })
  .strict()
  .refine((v) => v.endDate >= v.startDate, {
    path: ['endDate'],
    message: 'Cannot be before the start',
  });
export const updateTermSchema = z
  .object({
    version,
    ...Object.fromEntries(Object.entries(termFields).map(([k, v]) => [k, v.optional()])),
  })
  .strict();

export const createEducationLevelSchema = z
  .object({ name: name(), sequence: z.number().int().min(1).max(100).default(1) })
  .strict();
export const updateEducationLevelSchema = z
  .object({
    version,
    name: name().optional(),
    sequence: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const createGradeLevelSchema = z
  .object({
    educationLevelId: id,
    code,
    name: name(),
    sequence: z.number().int().min(1).max(200),
  })
  .strict();
export const updateGradeLevelSchema = z
  .object({
    version,
    code: code.optional(),
    name: name().optional(),
    sequence: z.number().int().min(1).max(200).optional(),
  })
  .strict();

export const createClassroomSchema = z.object({ code, name: name(), capacity }).strict();
export const updateClassroomSchema = z
  .object({
    version,
    code: code.optional(),
    name: name().optional(),
    capacity: capacity.optional(),
  })
  .strict();

export const createSubjectSchema = z.object({ code, name: name(150) }).strict();
export const updateSubjectSchema = z
  .object({ version, code: code.optional(), name: name(150).optional() })
  .strict();

export const createClassSchema = z
  .object({
    academicYearId: id,
    gradeLevelId: id,
    name: name(),
    capacity: capacity.nullable().optional(),
    classTeacherId: id.nullable().optional(),
    classroomId: id.nullable().optional(),
  })
  .strict();
export const updateClassSchema = z
  .object({
    version,
    name: name().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    capacity: capacity.nullable().optional(),
    classTeacherId: id.nullable().optional(),
    classroomId: id.nullable().optional(),
  })
  .strict();

export const createSectionSchema = z
  .object({
    classId: id,
    name: name(50),
    capacity: capacity.nullable().optional(),
    classroomId: id.nullable().optional(),
  })
  .strict();
export const updateSectionSchema = z
  .object({
    version,
    name: name(50).optional(),
    capacity: capacity.nullable().optional(),
    classroomId: id.nullable().optional(),
  })
  .strict();

// ── Allocations ──────────────────────────────────────────────────────────────────────────────
const subjectSet = z
  .array(z.object({ subjectId: id, isCompulsory: z.boolean().default(true) }).strict())
  .max(100)
  .refine((rows) => new Set(rows.map((r) => r.subjectId)).size === rows.length, {
    message: 'A subject can be listed only once',
  });
export const setSubjectsSchema = z.object({ subjects: subjectSet }).strict();
export const setTeachersSchema = z
  .object({ membershipIds: z.array(id).max(20) })
  .strict()
  .refine((v) => new Set(v.membershipIds).size === v.membershipIds.length, {
    message: 'A teacher can be listed only once',
  });

// ── Queries ──────────────────────────────────────────────────────────────────────────────────
export const listQuery = z
  .object({
    academicYearId: id.optional(),
    classId: id.optional(),
    includeArchived: includeArchived.optional(),
  })
  .strict();
export const structureQuery = z.object({ academicYearId: id.optional() }).strict();
