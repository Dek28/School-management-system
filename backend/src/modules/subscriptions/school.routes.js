import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { auditSchool } from '../audit/audit.service.js';
import { updateBrandingSchema } from '../schools/school.validation.js';
import { loadEntitlement } from './entitlements.js';
import { getTicket, messageBody, openTicket, reply, ticketBody } from './support.js';
import { onboardingOf, usageOf } from './usage.js';

const idParams = z.object({ id: z.string().uuid() });
const settingsBody = z
  .object({
    version: z.number().int().min(1),
    dateFormat: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).optional(),
    timeFormat: z.enum(['12h', '24h']).optional(),
    weekStartsOn: z.number().int().min(0).max(6).optional(),
    offlineGrantDays: z.number().int().min(1).max(30).optional(),
  })
  .strict();

/** A school's view of its own subscription, configuration and support requests. */
export function createSchoolAccountRoutes({ prisma, authenticate }) {
  const manage = requirePermission('school.settings.manage');
  const route = (router, method, path, schemas, fn, status = 200) =>
    router[method](
      path,
      authenticate,
      manage,
      validate(schemas),
      handle(async (req, res) => {
        sendOk(res, await req.tenant((tx) => fn(tx, req)), { status });
      }),
    );

  const subscription = Router();
  route(subscription, 'get', '/', {}, async (tx, req) => ({
    subscription: await loadEntitlement(tx, req.auth.schoolId),
    usage: await usageOf(tx, req.auth.schoolId),
    invoices: await tx.subscriptionInvoice.findMany({
      where: { schoolId: req.auth.schoolId },
      orderBy: { number: 'desc' },
      include: { payments: { orderBy: { paidOn: 'asc' } } },
    }),
    supportEmail:
      (await prisma.platformSetting.findUnique({ where: { id: 1 } }))?.supportEmail ?? null,
  }));

  const support = Router();
  route(support, 'get', '/tickets', {}, (tx, req) =>
    tx.supportTicket.findMany({
      where: { schoolId: req.auth.schoolId },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    }),
  );
  route(
    support,
    'post',
    '/tickets',
    { body: ticketBody },
    (tx, req) => openTicket(tx, req.auth.schoolId, req.auth.userId, req.validated.body),
    201,
  );
  route(support, 'get', '/tickets/:id', { params: idParams }, (tx, req) =>
    getTicket(tx, req.validated.params.id),
  );
  route(
    support,
    'post',
    '/tickets/:id/messages',
    { params: idParams, body: messageBody },
    (tx, req) =>
      reply(tx, req.validated.params.id, req.auth.userId, req.validated.body.body, false),
    201,
  );

  const school = Router();
  route(school, 'get', '/configuration', {}, async (tx, req) => ({
    branding: await tx.schoolBranding.findUnique({ where: { schoolId: req.auth.schoolId } }),
    settings: await tx.schoolSettings.findUnique({ where: { schoolId: req.auth.schoolId } }),
    onboarding: await onboardingOf(tx, req.auth.schoolId),
  }));

  const save = (model, action) => async (tx, req) => {
    const { version, ...changes } = req.validated.body;
    const { count } = await tx[model].updateMany({
      where: { schoolId: req.auth.schoolId, version },
      data: { ...changes, updatedById: req.auth.userId, version: { increment: 1 } },
    });
    if (count !== 1) {
      throw new ApiError(409, 'VERSION_CONFLICT', 'Changed by someone else; reload and try again');
    }
    const row = await tx[model].findUnique({ where: { schoolId: req.auth.schoolId } });
    await auditSchool(tx, req.auth.schoolId, {
      actorUserId: req.auth.userId,
      action,
      entityType: model,
      entityId: row.id,
      after: changes,
      ...req.audit,
    });
    return row;
  };
  route(
    school,
    'patch',
    '/branding',
    { body: updateBrandingSchema },
    save('schoolBranding', 'school.branding.updated'),
  );
  route(
    school,
    'patch',
    '/settings',
    { body: settingsBody },
    save('schoolSettings', 'school.settings.updated'),
  );

  return { subscription, support, school };
}
