/** Small helpers shared by the HR and payroll routes. */
import { ERROR_CODES, MONEY_PATTERN } from '@sms/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { record } from '../students/core.js';

export const id = z.string().uuid();
export const idParams = z.object({ id }).strict();
export const version = z.number().int().min(1);
export const versionBody = z.object({ version }).strict();
export const amount = z.string().regex(MONEY_PATTERN, 'Enter an amount such as 12.50');
export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date');
export const name = (max) => z.string().trim().min(1).max(max);
export const optional = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
export const stale = () =>
  new ApiError(409, ERROR_CODES.VERSION_CONFLICT, 'This was changed meanwhile. Reload and retry.');
export const day = (d) => d?.toISOString().slice(0, 10) ?? null;

export const personName = (s) => [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ');

/** One change at a time per school and subject, so balances and totals cannot race. */
export const lock = (tx, key) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

/** A school-scoped router whose answers are never cached. */
export function schoolRouter(authenticate) {
  const router = Router();
  router.use(authenticate, requireSchool);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const send = (method, path, guards, schemas, fn, status = 200) =>
    router[method](
      path,
      ...guards,
      validate(schemas),
      handle(async (req, res) => sendOk(res, await req.tenant((tx) => fn(tx, req)), { status })),
    );
  return { router, send };
}

export const audit = (tx, req, action, type, row, extra) =>
  record(tx, { schoolId: req.auth.schoolId, audit: req.audit }, action, type, row, extra);

/** Names only, for pick-lists of people who may not open staff records. */
export async function staffLookups(tx, schoolId) {
  const [staff, departments] = await Promise.all([
    tx.staffMember.findMany({
      where: { schoolId, archivedAt: null },
      select: { id: true, firstName: true, lastName: true },
      orderBy: { firstName: 'asc' },
    }),
    tx.department.findMany({
      where: { schoolId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  return {
    staff: staff.map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}` })),
    departments,
  };
}
