import { z } from 'zod';
import { MODULE_KEYS, SUPPORTED_LANGUAGES } from '@sms/shared';

const trimmed = (max) => z.string().trim().min(1).max(max);
const optionalText = (max) => z.string().trim().max(max).optional().nullable();

export const isValidTimeZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'must be a #RRGGBB colour');
const code = (max) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(new RegExp(`^[A-Z0-9][A-Z0-9-]{0,${max - 1}}$`), 'letters, digits and dashes only');

export const administratorSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    fullName: trimmed(200),
  })
  .strict();

export const brandingSchema = z
  .object({
    displayName: optionalText(200),
    logoUrl: z.string().trim().url().max(500).startsWith('https://').optional().nullable(),
    primaryColor: hexColor.optional(),
    sidebarColor: hexColor.optional(),
  })
  .strict();

export const registerSchoolSchema = z
  .object({
    code: code(20).refine((v) => v.length >= 2, 'at least 2 characters'),
    name: trimmed(200),
    type: z.enum(['PRIMARY', 'SECONDARY', 'COMBINED']),
    email: z.string().trim().toLowerCase().email().max(254).optional().nullable(),
    phone: optionalText(30),
    addressLine1: optionalText(200),
    addressLine2: optionalText(200),
    city: optionalText(100),
    region: optionalText(100),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2 code'),
    timezone: z.string().trim().refine(isValidTimeZone, 'unknown IANA time zone'),
    defaultLanguage: z.enum(SUPPORTED_LANGUAGES).default('en'),
    defaultCurrency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'ISO 4217 code'),
    branding: brandingSchema.default({}),
    mainBranch: z
      .object({ code: code(20).default('MAIN'), name: trimmed(200).default('Main campus') })
      .strict()
      .prefault({}),
    modules: z.array(z.enum(MODULE_KEYS)).optional(),
    administrator: administratorSchema,
  })
  .strict();

export const suspendSchoolSchema = z.object({ reason: trimmed(500) }).strict();

export const updateBrandingSchema = brandingSchema
  .extend({ version: z.number().int().min(1) })
  .strict();

export const setModulesSchema = z
  .record(z.enum(MODULE_KEYS), z.boolean())
  .refine((o) => Object.keys(o).length > 0, 'at least one module');

export const uuidSchema = z.string().uuid();
