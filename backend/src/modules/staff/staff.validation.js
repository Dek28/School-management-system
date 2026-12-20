import { z } from 'zod';
import { isoDate } from '../students/students.validation.js';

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

export const CATEGORIES = ['TEACHER', 'ACADEMIC', 'ADMINISTRATIVE', 'FINANCE', 'SUPPORT'];
export const STATUSES = ['ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED'];
export const LEFT = ['RESIGNED', 'TERMINATED', 'RETIRED'];
export const CONTRACTS = ['PERMANENT', 'CONTRACT', 'PART_TIME', 'VOLUNTEER'];
export const FILE_CATEGORIES = ['CONTRACT', 'CERTIFICATE', 'IDENTITY', 'CV', 'OTHER'];

export const idParams = z.object({ id }).strict();
export const subParams = z.object({ id, subId: id }).strict();
export const versionBody = z.object({ version: version.optional() }).strict();

const contactFields = {
  address: optText(500),
  phone: optPhone,
  email: optEmail,
  emergencyName: optText(150),
  emergencyPhone: optPhone,
  emergencyRelationship: optText(40),
};
const contactSchema = z.object(contactFields).strict();

const qualificationFields = {
  title: name(150),
  institution: optText(150),
  yearAwarded: z.number().int().min(1900).max(2100).nullable().optional(),
};
export const qualificationSchema = z.object(qualificationFields).strict();
export const updateQualificationSchema = z
  .object({ version, ...qualificationFields, title: name(150).optional() })
  .strict();

export const createStaffSchema = z
  .object({
    firstName: name(),
    lastName: name(),
    otherNames: optText(100),
    gender: z.enum(['FEMALE', 'MALE', 'OTHER']),
    dateOfBirth: isoDate.optional(),
    category: z.enum(CATEGORIES),
    jobTitle: optText(100),
    specialization: optText(200),
    departmentId: id.nullable().optional(),
    employmentDate: isoDate,
    contractType: z.enum(CONTRACTS).default('PERMANENT'),
    contact: contactSchema.optional(),
    qualifications: z.array(qualificationSchema).max(20).optional(),
  })
  .strict();

export const updateStaffSchema = z
  .object({
    version,
    firstName: name().optional(),
    lastName: name().optional(),
    otherNames: optText(100),
    gender: z.enum(['FEMALE', 'MALE', 'OTHER']).optional(),
    dateOfBirth: isoDate.nullable().optional(),
    category: z.enum(CATEGORIES).optional(),
    jobTitle: optText(100),
    specialization: optText(200),
    departmentId: id.nullable().optional(),
    contact: contactSchema.optional(),
  })
  .strict();

export const statusSchema = z
  .object({ status: z.enum(STATUSES), date: isoDate.optional(), note: optText(500) })
  .strict();

export const employmentSchema = z
  .object({
    position: name(100),
    departmentId: id.nullable().optional(),
    contractType: z.enum(CONTRACTS),
    startDate: isoDate,
    note: optText(500),
  })
  .strict();

export const accountSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('invite'),
      email: email.optional(),
      roleIds: z.array(id).min(1).max(10),
    })
    .strict(),
  z.object({ mode: z.literal('link'), membershipId: id }).strict(),
]);

export const listQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z.enum(CATEGORIES).optional(),
    status: z.enum(STATUSES).optional(),
    departmentId: id.optional(),
    archived: z.enum(['exclude', 'include', 'only']).default('exclude'),
    sort: z.enum(['name', 'employeeNo', 'employmentDate']).default('name'),
    order: z.enum(['asc', 'desc']).default('asc'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const fileQuery = z
  .object({
    category: z.enum(FILE_CATEGORIES).default('OTHER'),
    name: z.string().trim().min(1).max(200).default('document'),
  })
  .strict();

export const departmentSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9_.-]{0,19}$/, 'Letters, digits, dot, dash or underscore'),
    name: name(100),
  })
  .strict();
export const updateDepartmentSchema = z
  .object({ version, code: departmentSchema.shape.code.optional(), name: name(100).optional() })
  .strict();
