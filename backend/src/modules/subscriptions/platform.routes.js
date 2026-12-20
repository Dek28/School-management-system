import { Router } from 'express';
import { z } from 'zod';
import { MODULE_KEYS, MONEY_PATTERN, toCents } from '@sms/shared';
import { requirePlatformPermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { withPlatform, withTenant } from '../../database/tenant.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { auditPlatform } from '../audit/audit.service.js';
import { entitlementOf } from './entitlements.js';
import { addPeriod } from './period.js';
import { ensureDefaults } from './plans.js';
import { getTicket, messageBody, reply } from './support.js';
import { onboardingOf, usageOf } from './usage.js';

const uuid = z.string().uuid();
const idParams = z.object({ id: uuid });
const invoiceParams = z.object({ id: uuid, invoiceId: uuid });
const money = z.string().regex(MONEY_PATTERN, 'an amount such as 25.00');
const isoDay = z.string().date();
const limit = z.number().int().min(1).max(2_000_000).nullable();
const version = z.number().int().min(1);
const modules = z.array(z.enum(MODULE_KEYS));
const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1) }).strict();

const planFields = {
  name: z.string().trim().min(1).max(80),
  priceMonthly: money,
  priceAnnual: money,
  currency: z.string().regex(/^[A-Z]{3}$/),
  trialDays: z.number().int().min(0).max(365),
  graceDays: z.number().int().min(0).max(180),
  studentLimit: limit,
  userLimit: limit,
  storageLimitMb: limit,
  modules,
  offlineEnabled: z.boolean(),
  active: z.boolean(),
};
const newPlan = z
  .object(planFields)
  .partial()
  .extend({
    code: z.string().regex(/^[A-Z0-9_]{2,30}$/),
    name: planFields.name,
    modules,
  })
  .strict();
const planChange = z.object(planFields).partial().extend({ version }).strict();
const subscriptionBody = z
  .object({
    planId: uuid,
    cycle: z.enum(['TRIAL', 'MONTHLY', 'ANNUAL']),
    startsOn: isoDay,
    endsOn: isoDay,
    studentLimit: limit.default(null),
    userLimit: limit.default(null),
    storageLimitMb: limit.default(null),
    disabledModules: modules.default([]),
    offlineEnabled: z.boolean().nullable().default(null),
    version: version.optional(),
  })
  .strict();
const invoiceBody = z.object({ planId: uuid, cycle: z.enum(['MONTHLY', 'ANNUAL']) }).strict();
const paymentBody = z
  .object({
    amount: money,
    method: z.string().trim().min(1).max(40),
    reference: z.string().trim().max(100).nullable().default(null),
    paidOn: isoDay,
  })
  .strict();
const settingsBody = z
  .object({
    version,
    trialPlanCode: z.string().max(30).nullable().optional(),
    supportEmail: z.string().email().max(254).nullable().optional(),
  })
  .strict();

const stale = () =>
  new ApiError(409, 'VERSION_CONFLICT', 'Changed by someone else; reload and try again');
const rule = (message) => new ApiError(422, 'BUSINESS_RULE_VIOLATION', message);
const date = (iso) => new Date(`${iso}T00:00:00.000Z`);
const today = () => date(new Date().toISOString().slice(0, 10));
const cents = (value) => toCents(value.toFixed(2));
const PAGE = 25;

/** /api/v1/platform — plans, subscriptions, billing, usage, settings and support. */
export function createPlatformBillingRoutes({ prisma, authenticate }) {
  const router = Router();
  const read = requirePlatformPermission('platform.schools.read');
  const manage = requirePlatformPermission('platform.schools.manage');
  const route = (method, path, guard, schemas, fn, status = 200) =>
    router[method](
      path,
      authenticate,
      guard,
      validate(schemas),
      handle(async (req, res) => {
        const out = await fn(req);
        sendOk(res, out?.items ?? out, { status, meta: out?.meta });
      }),
    );
  const audit = (req, action, entityType, entityId, schoolId, after) =>
    auditPlatform(prisma, { action, entityType, entityId, schoolId, after, ...req.audit });

  const school = async (id) => {
    const row = await prisma.school.findUnique({
      where: { id },
      select: { id: true, code: true, name: true, status: true },
    });
    if (!row) throw ApiError.notFound('School not found');
    return row;
  };
  const planById = async (id) => {
    const plan = await prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) throw ApiError.notFound('Plan not found');
    return plan;
  };

  // ── Plans and platform settings ────────────────────────────────────────────────────────
  route('get', '/plans', read, {}, async () => {
    await ensureDefaults(prisma);
    return prisma.subscriptionPlan.findMany({ orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] });
  });
  route(
    'post',
    '/plans',
    manage,
    { body: newPlan },
    async (req) => {
      const plan = await prisma.subscriptionPlan.create({ data: req.validated.body });
      await audit(req, 'plan.created', 'subscriptionPlan', plan.id, undefined, req.validated.body);
      return plan;
    },
    201,
  );
  route('patch', '/plans/:id', manage, { params: idParams, body: planChange }, async (req) => {
    const { id } = req.validated.params;
    const { version: expected, ...changes } = req.validated.body;
    const { count } = await prisma.subscriptionPlan.updateMany({
      where: { id, version: expected },
      data: { ...changes, version: { increment: 1 } },
    });
    if (count !== 1) throw stale();
    await audit(req, 'plan.updated', 'subscriptionPlan', id, undefined, changes);
    return planById(id);
  });

  route('get', '/settings', read, {}, async () => {
    await ensureDefaults(prisma);
    return prisma.platformSetting.findUnique({ where: { id: 1 } });
  });
  route('patch', '/settings', manage, { body: settingsBody }, async (req) => {
    const { version: expected, ...changes } = req.validated.body;
    const { count } = await prisma.platformSetting.updateMany({
      where: { id: 1, version: expected },
      data: { ...changes, version: { increment: 1 } },
    });
    if (count !== 1) throw stale();
    await audit(req, 'platform.settings.updated', 'platformSetting', undefined, undefined, changes);
    return prisma.platformSetting.findUnique({ where: { id: 1 } });
  });

  // ── Subscriptions and usage ────────────────────────────────────────────────────────────
  route('get', '/subscriptions', read, { query: pageQuery }, async (req) => {
    const { page } = req.validated.query;
    const total = await prisma.school.count();
    const schools = await prisma.school.findMany({
      select: { id: true, code: true, name: true, status: true },
      orderBy: { name: 'asc' },
      skip: (page - 1) * PAGE,
      take: PAGE,
    });
    const items = [];
    for (const s of schools) {
      items.push(
        await withTenant(prisma, s.id, async (tx) => ({
          ...s,
          subscription: entitlementOf(
            await tx.schoolSubscription.findUnique({
              where: { schoolId: s.id },
              include: { plan: true },
            }),
          ),
          usage: await usageOf(tx, s.id),
        })),
      );
    }
    return { items, meta: { page, pageSize: PAGE, total } };
  });

  route('get', '/schools/:id/subscription', read, { params: idParams }, async (req) => {
    const { id } = req.validated.params;
    const info = await school(id);
    return withTenant(prisma, id, async (tx) => {
      const record = await tx.schoolSubscription.findUnique({
        where: { schoolId: id },
        include: { plan: true },
      });
      const admins = await tx.schoolMembership.findMany({
        where: { schoolId: id, userRoles: { some: { role: { key: 'SCHOOL_ADMIN' } } } },
        select: { status: true, user: { select: { fullName: true, email: true } } },
      });
      return {
        school: info,
        administrators: admins.map((a) => ({ ...a.user, status: a.status })),
        record,
        subscription: entitlementOf(record),
        usage: await usageOf(tx, id),
        onboarding: await onboardingOf(tx, id),
        invoices: await tx.subscriptionInvoice.findMany({
          where: { schoolId: id },
          orderBy: { number: 'desc' },
          include: { payments: { orderBy: { paidOn: 'asc' } } },
        }),
      };
    });
  });

  route(
    'put',
    '/schools/:id/subscription',
    manage,
    { params: idParams, body: subscriptionBody },
    async (req) => {
      const { id } = req.validated.params;
      const { version: expected, startsOn, endsOn, ...rest } = req.validated.body;
      await school(id);
      await planById(rest.planId);
      if (endsOn < startsOn) throw rule('The end date is before the start date');
      const data = { ...rest, startsOn: date(startsOn), endsOn: date(endsOn) };
      const saved = await withPlatform(prisma, async (tx) => {
        const current = await tx.schoolSubscription.findUnique({ where: { schoolId: id } });
        if (!current) return tx.schoolSubscription.create({ data: { ...data, schoolId: id } });
        const { count } = await tx.schoolSubscription.updateMany({
          where: { schoolId: id, version: expected ?? 0 },
          data: { ...data, version: { increment: 1 } },
        });
        if (count !== 1) throw stale();
        return tx.schoolSubscription.findUnique({ where: { schoolId: id } });
      });
      await audit(
        req,
        'subscription.saved',
        'schoolSubscription',
        saved.id,
        id,
        req.validated.body,
      );
      return saved;
    },
  );

  // ── Invoices and payments ──────────────────────────────────────────────────────────────
  // Invoices the next period: after the current one if it is still running, otherwise from today.
  route(
    'post',
    '/schools/:id/invoices',
    manage,
    { params: idParams, body: invoiceBody },
    async (req) => {
      const { id } = req.validated.params;
      const { planId, cycle } = req.validated.body;
      await school(id);
      const plan = await planById(planId);
      const amount = cycle === 'ANNUAL' ? plan.priceAnnual : plan.priceMonthly;
      if (cents(amount) <= 0n) throw rule('Set a price on the plan before invoicing it');
      const invoice = await withPlatform(prisma, async (tx) => {
        if (await tx.subscriptionInvoice.findFirst({ where: { schoolId: id, status: 'OPEN' } })) {
          throw rule('This school already has an unpaid invoice');
        }
        const sub = await tx.schoolSubscription.findUnique({ where: { schoolId: id } });
        const start = today();
        if (sub && sub.endsOn >= start) {
          start.setTime(sub.endsOn.getTime() + 86_400_000);
        }
        const [{ n }] =
          await tx.$queryRaw`SELECT nextval('subscription_invoice_numbers')::int AS n`;
        return tx.subscriptionInvoice.create({
          data: {
            schoolId: id,
            number: `SUB-${String(n).padStart(6, '0')}`,
            planId,
            cycle,
            periodStart: start,
            periodEnd: addPeriod(start, cycle),
            amount,
            currency: plan.currency,
          },
        });
      });
      await audit(req, 'subscription.invoiced', 'subscriptionInvoice', invoice.id, id, {
        number: invoice.number,
      });
      return invoice;
    },
    201,
  );

  const openInvoice = async (tx, schoolId, invoiceId) => {
    // Row lock: two payments recorded at once must not both count as the first.
    await tx.$queryRaw`SELECT id FROM subscription_invoices WHERE id = ${invoiceId}::uuid FOR UPDATE`;
    const invoice = await tx.subscriptionInvoice.findFirst({
      where: { id: invoiceId, schoolId },
      include: { payments: true },
    });
    if (!invoice) throw ApiError.notFound('Invoice not found');
    if (invoice.status !== 'OPEN') throw rule(`This invoice is ${invoice.status.toLowerCase()}`);
    return invoice;
  };

  route(
    'post',
    '/schools/:id/invoices/:invoiceId/void',
    manage,
    { params: invoiceParams },
    async (req) => {
      const { id, invoiceId } = req.validated.params;
      const row = await withPlatform(prisma, async (tx) => {
        const invoice = await openInvoice(tx, id, invoiceId);
        if (invoice.payments.length) throw rule('An invoice with payments cannot be voided');
        return tx.subscriptionInvoice.update({
          where: { id: invoiceId },
          data: { status: 'VOID' },
        });
      });
      await audit(req, 'subscription.invoice.voided', 'subscriptionInvoice', invoiceId, id);
      return row;
    },
  );

  // Records money received outside the system. Full payment renews the subscription.
  route(
    'post',
    '/schools/:id/invoices/:invoiceId/payments',
    manage,
    { params: invoiceParams, body: paymentBody },
    async (req) => {
      const { id, invoiceId } = req.validated.params;
      const body = req.validated.body;
      const paying = toCents(body.amount);
      if (paying <= 0n) throw rule('The amount must be more than zero');
      const result = await withPlatform(prisma, async (tx) => {
        const invoice = await openInvoice(tx, id, invoiceId);
        const before = invoice.payments.reduce((sum, p) => sum + cents(p.amount), 0n);
        const due = cents(invoice.amount) - before;
        if (paying > due) throw rule('That is more than is owed on this invoice');
        const payment = await tx.subscriptionPayment.create({
          data: {
            schoolId: id,
            invoiceId,
            amount: body.amount,
            method: body.method,
            reference: body.reference,
            paidOn: date(body.paidOn),
            recordedById: req.auth.userId,
          },
        });
        const settled = paying === due;
        if (settled) {
          await tx.subscriptionInvoice.update({
            where: { id: invoiceId },
            data: { status: 'PAID' },
          });
          const period = {
            planId: invoice.planId,
            cycle: invoice.cycle,
            endsOn: invoice.periodEnd,
          };
          await tx.schoolSubscription.upsert({
            where: { schoolId: id },
            create: { schoolId: id, startsOn: invoice.periodStart, ...period },
            update: { ...period, version: { increment: 1 } },
          });
        }
        return { paymentId: payment.id, settled };
      });
      await audit(
        req,
        'subscription.payment.recorded',
        'subscriptionPayment',
        result.paymentId,
        id,
        {
          amount: body.amount,
        },
      );
      return result;
    },
    201,
  );

  route('get', '/revenue', read, {}, () =>
    withPlatform(prisma, async (tx) => ({
      months: await tx.$queryRaw`
        SELECT to_char(p.paid_on, 'YYYY-MM') AS month, i.currency,
               sum(p.amount)::numeric(14,2)::text AS amount, count(*)::int AS payments
        FROM subscription_payments p JOIN subscription_invoices i ON i.id = p.invoice_id
        GROUP BY 1, 2 ORDER BY 1 DESC, 2 LIMIT 60`,
      outstanding: await tx.$queryRaw`
        SELECT i.currency,
               sum(i.amount - COALESCE(p.paid, 0))::numeric(14,2)::text AS amount,
               count(*)::int AS invoices
        FROM subscription_invoices i
        LEFT JOIN (SELECT invoice_id, sum(amount) AS paid FROM subscription_payments GROUP BY 1) p
          ON p.invoice_id = i.id
        WHERE i.status = 'OPEN' GROUP BY 1`,
    })),
  );

  // ── Support ────────────────────────────────────────────────────────────────────────────
  route('get', '/support', read, {}, async () => {
    const tickets = await withPlatform(prisma, (tx) =>
      tx.supportTicket.findMany({ orderBy: { updatedAt: 'desc' }, take: 200 }),
    );
    const schools = await prisma.school.findMany({
      where: { id: { in: tickets.map((t) => t.schoolId) } },
      select: { id: true, name: true },
    });
    const names = new Map(schools.map((s) => [s.id, s.name]));
    return tickets.map((t) => ({ ...t, schoolName: names.get(t.schoolId) }));
  });
  route('get', '/support/:id', read, { params: idParams }, (req) =>
    withPlatform(prisma, (tx) => getTicket(tx, req.validated.params.id)),
  );
  route(
    'post',
    '/support/:id/messages',
    manage,
    { params: idParams, body: messageBody },
    async (req) => {
      const ticket = await withPlatform(prisma, (tx) =>
        reply(tx, req.validated.params.id, req.auth.userId, req.validated.body.body, true),
      );
      await audit(req, 'support.replied', 'supportTicket', ticket.id, ticket.schoolId);
      return ticket;
    },
    201,
  );
  route('post', '/support/:id/close', manage, { params: idParams }, async (req) => {
    const ticket = await withPlatform(prisma, async (tx) => {
      await getTicket(tx, req.validated.params.id);
      return tx.supportTicket.update({
        where: { id: req.validated.params.id },
        data: { status: 'CLOSED' },
      });
    });
    await audit(req, 'support.closed', 'supportTicket', ticket.id, ticket.schoolId);
    return ticket;
  });

  return router;
}
