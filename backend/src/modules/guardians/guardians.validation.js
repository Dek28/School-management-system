import { z } from 'zod';

const id = z.string().uuid();
const version = z.number().int().min(1);
const collapse = (v) => v.replace(/\s+/g, ' ');
const name = (max) => z.string().trim().min(1).max(max).transform(collapse);
const optText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : collapse(v)))
    .nullable()
    .optional();
const optPhone = z
  .union([
    z
      .string()
      .trim()
      .regex(/^[0-9+()./ -]{5,30}$/, 'Enter a valid phone number'),
    z.literal('').transform(() => null),
  ])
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

const fields = {
  fullName: name(150),
  phone: optPhone,
  email: optEmail,
  address: optText(500),
  occupation: optText(100),
  preferredChannel: z.enum(['SMS', 'EMAIL', 'PHONE', 'NONE']).optional(),
  language: optText(10),
  notifyAttendance: z.boolean().optional(),
  notifyResults: z.boolean().optional(),
  notifyFees: z.boolean().optional(),
};

export const createGuardianSchema = z.object(fields).strict();
export const updateGuardianSchema = z
  .object({ ...fields, fullName: fields.fullName.optional(), version })
  .strict();

export const idParams = z.object({ id }).strict();
export const childParams = z.object({ id, studentId: id }).strict();

const relationship = name(40);
export const linkChildSchema = z
  .object({
    studentId: id,
    relationship,
    isPrimary: z.boolean().optional(),
    isEmergencyContact: z.boolean().optional(),
  })
  .strict();
export const updateChildSchema = z
  .object({ relationship: relationship.optional(), isEmergencyContact: z.boolean().optional() })
  .strict();

export const accountSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('invite'), email: email.optional() }).strict(),
  z.object({ mode: z.literal('link'), membershipId: id }).strict(),
]);

export const listQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    unverified: z.enum(['true', 'false']).optional(),
    archived: z.enum(['exclude', 'only']).default('exclude'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
