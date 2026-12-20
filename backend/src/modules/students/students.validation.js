import { z } from 'zod';

const id = z.string().uuid();
const version = z.number().int().min(1);
const collapse = (v) => v.replace(/\s+/g, ' ');
const name = (max = 100) => z.string().trim().min(1).max(max).transform(collapse);
const optText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : collapse(v)))
    .nullable()
    .optional();

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Not a real date');

const phone = z
  .string()
  .trim()
  .regex(/^[0-9+()./ -]{5,30}$/, 'Enter a valid phone number');
const optPhone = z
  .union([phone, z.literal('').transform(() => null)])
  .nullable()
  .optional();
const email = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^@\s]+@[^@\s]+$/, 'Enter a valid e-mail address');
const optEmail = z
  .union([email, z.literal('').transform(() => null)])
  .nullable()
  .optional();

export const GENDERS = ['FEMALE', 'MALE', 'OTHER'];
export const FILE_CATEGORIES = [
  'BIRTH_CERTIFICATE',
  'PREVIOUS_REPORT',
  'TRANSFER_LETTER',
  'MEDICAL',
  'OTHER',
];

export const contactFields = {
  address: optText(500),
  phone: optPhone,
  email: optEmail,
  previousSchool: optText(200),
  emergencyName: optText(150),
  emergencyPhone: optPhone,
  emergencyRelationship: optText(40),
};
const contactSchema = z.object(contactFields).strict();

const guardianFields = {
  fullName: name(150),
  phone: optPhone,
  email: optEmail,
  address: optText(500),
  occupation: optText(100),
};
const newGuardian = z
  .object({ ...guardianFields, relationship: name(40), isPrimary: z.boolean().optional() })
  .strict();

const placement = z
  .object({ academicYearId: id, classId: id, sectionId: id.nullable().optional() })
  .strict();

const identity = {
  firstName: name(),
  lastName: name(),
  otherNames: optText(100),
  dateOfBirth: isoDate,
  gender: z.enum(GENDERS),
  admissionDate: isoDate.optional(),
};

const dobBeforeAdmission = (v) => !v.admissionDate || v.dateOfBirth < v.admissionDate;
const dobMessage = { path: ['dateOfBirth'], message: 'Must be before the admission date' };

export const createStudentSchema = z
  .object({
    ...identity,
    contact: contactSchema.optional(),
    guardian: newGuardian.optional(),
    enrollment: placement.optional(),
    confirmDuplicate: z.boolean().optional(),
  })
  .strict()
  .refine(dobBeforeAdmission, dobMessage);

/** What a device may send when registering offline: no placement (needs the live structure). */
export const offlineStudentSchema = z
  .object({
    ...identity,
    contact: contactSchema.optional(),
    guardian: newGuardian.optional(),
  })
  .strip()
  .refine(dobBeforeAdmission, dobMessage);

export const updateStudentSchema = z
  .object({
    version,
    firstName: name().optional(),
    lastName: name().optional(),
    otherNames: optText(100),
    dateOfBirth: isoDate.optional(),
    gender: z.enum(GENDERS).optional(),
    admissionDate: isoDate.optional(),
    contact: contactSchema.optional(),
  })
  .strict();

export const idParams = z.object({ id }).strict();
export const studentGuardianParams = z.object({ id, guardianId: id }).strict();
export const fileParams = z.object({ id, fileId: id }).strict();
export const versionBody = z.object({ version }).strict();

export const statusSchema = z
  .object({
    action: z.enum(['WITHDRAW', 'TRANSFER_OUT', 'GRADUATE', 'REACTIVATE']),
    date: isoDate.optional(),
  })
  .strict();

export const resolveDuplicateSchema = z.object({ action: z.enum(['KEEP', 'ARCHIVE']) }).strict();

export const addGuardianSchema = z
  .object({
    guardianId: id.optional(),
    ...guardianFields,
    fullName: name(150).optional(),
    relationship: name(40),
    isPrimary: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.guardianId || v.fullName, {
    path: ['fullName'],
    message: 'Choose an existing guardian or enter a name',
  });

export const updateGuardianSchema = z
  .object({
    relationship: name(40).optional(),
    isPrimary: z.boolean().optional(),
    guardian: z
      .object({
        version,
        fullName: name(150).optional(),
        phone: optPhone,
        email: optEmail,
        address: optText(500),
        occupation: optText(100),
      })
      .strict()
      .optional(),
  })
  .strict();

export const guardianSearchQuery = z.object({ q: z.string().trim().min(2).max(100) }).strict();

export const fileQuery = z
  .object({
    category: z.enum(FILE_CATEGORIES),
    name: z.string().trim().min(1).max(200),
  })
  .strict();

// ── Listing ──────────────────────────────────────────────────────────────────────────────────
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
export const listFilters = {
  q: z.string().trim().max(100).optional(),
  status: z.enum(['ACTIVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED']).optional(),
  gender: z.enum(GENDERS).optional(),
  academicYearId: id.optional(),
  gradeLevelId: id.optional(),
  classId: id.optional(),
  sectionId: id.optional(),
  unplaced: bool.optional(),
  duplicates: bool.optional(),
  archived: z.enum(['exclude', 'include', 'only']).default('exclude'),
  sort: z.enum(['name', 'admissionNo', 'admissionDate', 'createdAt']).default('name'),
  order: z.enum(['asc', 'desc']).default('asc'),
};
export const listQuery = z
  .object({
    ...listFilters,
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
export const exportQuery = z.object(listFilters).strict();

// ── Enrollment ───────────────────────────────────────────────────────────────────────────────
const when = { date: isoDate.optional(), note: optText(500) };
export const enrolSchema = z
  .object({
    academicYearId: id,
    classId: id,
    sectionId: id.nullable().optional(),
    entryType: z.enum(['NEW', 'TRANSFER_IN']).default('NEW'),
    ...when,
  })
  .strict();
export const moveSchema = z
  .object({
    kind: z.enum(['PROMOTE', 'REPEAT', 'TRANSFER_CLASS']),
    academicYearId: id,
    classId: id,
    sectionId: id.nullable().optional(),
    ...when,
  })
  .strict();
export const bulkMoveSchema = z
  .object({
    kind: z.enum(['PROMOTE', 'REPEAT', 'TRANSFER_CLASS']),
    studentIds: z.array(id).min(1).max(200),
    academicYearId: id,
    classId: id,
    sectionId: id.nullable().optional(),
    ...when,
  })
  .strict();
export const sectionSchema = z.object({ sectionId: id.nullable() }).strict();

export const classListQuery = z
  .object({
    classId: id,
    sectionId: id.optional(),
    format: z.enum(['json', 'xlsx']).default('json'),
  })
  .strict();
export const enrollmentReportQuery = z.object({ academicYearId: id.optional() }).strict();

// ── Import ───────────────────────────────────────────────────────────────────────────────────
export const importPreviewQuery = z.object({ academicYearId: id.optional() }).strict();

const importRow = z
  .object({
    firstName: z.string().trim().max(100).default(''),
    lastName: z.string().trim().max(100).default(''),
    otherNames: z.string().trim().max(100).default(''),
    dateOfBirth: z.string().trim().max(40).default(''),
    gender: z.string().trim().max(20).default(''),
    admissionDate: z.string().trim().max(40).default(''),
    address: z.string().trim().max(500).default(''),
    phone: z.string().trim().max(30).default(''),
    email: z.string().trim().max(254).default(''),
    previousSchool: z.string().trim().max(200).default(''),
    guardianName: z.string().trim().max(150).default(''),
    guardianPhone: z.string().trim().max(30).default(''),
    guardianRelationship: z.string().trim().max(40).default(''),
    gradeCode: z.string().trim().max(20).default(''),
    className: z.string().trim().max(100).default(''),
  })
  .strict();
export const importCommitSchema = z
  .object({
    academicYearId: id.optional(),
    allowDuplicates: z.boolean().default(false),
    rows: z.array(importRow).min(1).max(500),
  })
  .strict();
