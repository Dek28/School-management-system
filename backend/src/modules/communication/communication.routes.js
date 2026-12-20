import { createHash } from 'node:crypto';
import { ERROR_CODES } from '@sms/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requireAnyPermission, requirePermission, requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { currencyOf } from '../finance/core.js';
import { record, ruleViolation, toDate, today } from '../students/core.js';
import {
  ANNOUNCEMENT_INCLUDE,
  announcementSchema,
  assertMayAnnounce,
  createAnnouncement,
  presentAnnouncement,
  publish,
  visibleWhere,
} from './announcements.js';
import { CATEGORIES, EVENTS } from './events.js';
import { enqueue, studentRecipients } from './notify.js';

const id = z.string().uuid();
const idParams = z.object({ id }).strict();
const versionBody = z.object({ version: z.number().int().min(1) }).strict();
const page = z.coerce.number().int().min(1).default(1);
const PAGE = 30;

const preferencesSchema = z
  .object({
    preferences: z
      .array(
        z.object({ category: z.enum(CATEGORIES), inApp: z.boolean(), email: z.boolean() }).strict(),
      )
      .max(CATEGORIES.length),
  })
  .strict();
const templateSchema = z
  .object({
    subject: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(1000),
    version: z.number().int().min(0),
  })
  .strict();

const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
const stale = () =>
  new ApiError(409, ERROR_CODES.VERSION_CONFLICT, 'This was changed meanwhile. Reload and retry.');

const presentMine = (n) => ({
  id: n.id,
  category: n.category,
  subject: n.subject,
  body: n.body,
  link: n.link,
  read: Boolean(n.readAt),
  createdAt: n.createdAt.toISOString(),
});
const presentDelivery = (n) => ({
  id: n.id,
  channel: n.channel,
  category: n.category,
  recipientName: n.recipientName,
  recipientEmail: n.recipientEmail,
  subject: n.subject,
  status: n.status,
  attempts: n.attempts,
  lastError: n.lastError,
  sentAt: n.sentAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

/** /api/v1/communication — announcements, the inbox, preferences, templates and delivery. */
export function createCommunicationRoutes({ authenticate }) {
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
  const read = [requirePermission('announcements.read')];
  const author = [requireAnyPermission('announcements.manage', 'announcements.class')];
  const manage = [requirePermission('notifications.manage')];
  const audit = (tx, req, action, row, extra) =>
    record(
      tx,
      { schoolId: req.auth.schoolId, audit: req.audit },
      action,
      'communication',
      row,
      extra,
    );

  // ── Announcements ──────────────────────────────────────────────────────────────────────────
  const listQuery = z.object({ page }).strict();
  send('get', '/announcements', read, { query: listQuery }, async (tx, req) => {
    const rows = await tx.announcement.findMany({
      where: { schoolId: req.auth.schoolId, AND: [await visibleWhere(tx, req.auth)] },
      include: ANNOUNCEMENT_INCLUDE,
      orderBy: [{ publishedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
      skip: (req.validated.query.page - 1) * PAGE,
      take: PAGE,
    });
    return rows.map(presentAnnouncement);
  });

  send(
    'post',
    '/announcements',
    author,
    { body: announcementSchema },
    async (tx, req) =>
      presentAnnouncement(await createAnnouncement(tx, req.auth, req.audit, req.validated.body)),
    201,
  );

  /** The author or a manager, on the current version. */
  const own = async (tx, req) => {
    const row = await tx.announcement.findFirst({
      where: { schoolId: req.auth.schoolId, id: req.validated.params.id },
    });
    const mine = row && row.authorId === req.auth.userId;
    if (!row || !(mine || req.auth.permissions.has('announcements.manage'))) {
      throw notFound('Announcement');
    }
    if (row.version !== req.validated.body.version) throw stale();
    return row;
  };
  const changing = { params: idParams, body: versionBody };

  send('post', '/announcements/:id/publish', author, changing, async (tx, req) => {
    const row = await own(tx, req);
    if (row.status !== 'DRAFT' && row.status !== 'SCHEDULED') {
      throw ruleViolation('Only a draft or scheduled announcement can be published');
    }
    await assertMayAnnounce(tx, req.auth, row);
    const saved = await publish(tx, req.auth.schoolId, row);
    await audit(tx, req, 'announcement.published', saved);
    return presentAnnouncement(saved);
  });

  send('post', '/announcements/:id/withdraw', author, changing, async (tx, req) => {
    const { schoolId } = req.auth;
    const row = await own(tx, req);
    if (row.status === 'WITHDRAWN') throw ruleViolation('It is already withdrawn');
    const saved = await tx.announcement.update({
      where: { schoolId_id: { schoolId, id: row.id } },
      data: { status: 'WITHDRAWN', version: { increment: 1 } },
      include: ANNOUNCEMENT_INCLUDE,
    });
    // What is not yet sent is stopped, and it leaves the inboxes. Sent e-mail cannot be recalled.
    await tx.notification.updateMany({
      where: { schoolId, sourceId: row.id, status: { in: ['QUEUED', 'DELIVERED', 'FAILED'] } },
      data: { status: 'CANCELLED' },
    });
    await audit(tx, req, 'announcement.withdrawn', saved);
    return presentAnnouncement(saved);
  });

  // ── My inbox and preferences (every member) ────────────────────────────────────────────────
  const inbox = (req) => ({
    schoolId: req.auth.schoolId,
    membershipId: req.auth.membershipId,
    channel: 'IN_APP',
    status: 'DELIVERED',
  });
  send('get', '/notifications', [], { query: listQuery }, async (tx, req) => {
    const [rows, unread] = await Promise.all([
      tx.notification.findMany({
        where: inbox(req),
        orderBy: { createdAt: 'desc' },
        skip: (req.validated.query.page - 1) * PAGE,
        take: PAGE,
      }),
      tx.notification.count({ where: { ...inbox(req), readAt: null } }),
    ]);
    return { unread, items: rows.map(presentMine) };
  });
  send('post', '/notifications/read-all', [], {}, async (tx, req) => {
    const { count } = await tx.notification.updateMany({
      where: { ...inbox(req), readAt: null },
      data: { readAt: new Date() },
    });
    return { read: count };
  });
  send('post', '/notifications/:id/read', [], { params: idParams }, async (tx, req) => {
    const where = { ...inbox(req), id: req.validated.params.id };
    const row = await tx.notification.findFirst({ where });
    if (!row) throw notFound('Notification');
    await tx.notification.updateMany({
      where: { ...where, readAt: null },
      data: { readAt: new Date() },
    });
    return { read: 1 };
  });

  const preferences = async (tx, req) => {
    const rows = await tx.notificationPreference.findMany({
      where: { schoolId: req.auth.schoolId, membershipId: req.auth.membershipId },
    });
    return CATEGORIES.map((category) => {
      const r = rows.find((x) => x.category === category);
      return { category, inApp: r?.inApp ?? true, email: r?.email ?? true };
    });
  };
  send('get', '/preferences', [], {}, preferences);
  send('put', '/preferences', [], { body: preferencesSchema }, async (tx, req) => {
    const { schoolId, membershipId } = req.auth;
    for (const { category, inApp, email } of req.validated.body.preferences) {
      await tx.notificationPreference.upsert({
        where: { schoolId_membershipId_category: { schoolId, membershipId, category } },
        create: { schoolId, membershipId, category, inApp, email },
        update: { inApp, email },
      });
    }
    return preferences(tx, req);
  });

  // ── Templates ──────────────────────────────────────────────────────────────────────────────
  const templates = async (tx, req) => {
    const rows = await tx.notificationTemplate.findMany({
      where: { schoolId: req.auth.schoolId },
    });
    return Object.entries(EVENTS).map(([event, def]) => {
      const r = rows.find((x) => x.event === event);
      return {
        event,
        placeholders: def.placeholders,
        subject: r?.subject ?? def.subject,
        body: r?.body ?? def.body,
        version: r?.version ?? 0,
      };
    });
  };
  send('get', '/templates', manage, {}, templates);
  const templateInput = {
    params: z.object({ event: z.enum(Object.keys(EVENTS)) }).strict(),
    body: templateSchema,
  };
  send('put', '/templates/:event', manage, templateInput, async (tx, req) => {
    const { schoolId } = req.auth;
    const { event } = req.validated.params;
    const { subject, body, version } = req.validated.body;
    const current = await tx.notificationTemplate.findFirst({ where: { schoolId, event } });
    if ((current?.version ?? 0) !== version) throw stale();
    const row = current
      ? await tx.notificationTemplate.update({
          where: { schoolId_id: { schoolId, id: current.id } },
          data: { subject, body, version: { increment: 1 } },
        })
      : await tx.notificationTemplate.create({ data: { schoolId, event, subject, body } });
    await audit(tx, req, 'notification.template.saved', row, { metadata: { event } });
    return (await templates(tx, req)).find((t) => t.event === event);
  });

  // ── Delivery ───────────────────────────────────────────────────────────────────────────────
  const deliveryQuery = z
    .object({
      page,
      status: z.enum(['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'CANCELLED']).optional(),
    })
    .strict();
  send('get', '/deliveries', manage, { query: deliveryQuery }, async (tx, req) => {
    const { status, page: p } = req.validated.query;
    const where = { schoolId: req.auth.schoolId, channel: { not: 'IN_APP' } };
    const [rows, counts] = await Promise.all([
      tx.notification.findMany({
        where: { ...where, ...(status && { status }) },
        orderBy: { createdAt: 'desc' },
        skip: (p - 1) * PAGE,
        take: PAGE,
      }),
      tx.notification.groupBy({ by: ['status'], where, _count: true }),
    ]);
    return {
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      items: rows.map(presentDelivery),
    };
  });
  send('post', '/deliveries/:id/retry', manage, { params: idParams }, async (tx, req) => {
    const where = { schoolId: req.auth.schoolId, id: req.validated.params.id };
    const { count } = await tx.notification.updateMany({
      where: { ...where, status: 'FAILED' },
      data: { status: 'QUEUED', attempts: 0, nextAttemptAt: new Date(), lastError: null },
    });
    if (!count) throw ruleViolation('Only a failed message can be retried');
    await audit(tx, req, 'notification.retried', { id: where.id });
    return { queued: true };
  });

  // ── Reminders staff send on purpose ────────────────────────────────────────────────────────
  send('post', '/triggers/fee-reminders', manage, {}, async (tx, req) => {
    const { schoolId } = req.auth;
    const invoices = await tx.invoice.findMany({
      where: { schoolId, status: 'ISSUED', dueDate: { lt: toDate(today()) } },
    });
    const owing = invoices.filter((i) => i.totalAmount.gt(i.paidAmount));
    const currency = await currencyOf(tx, schoolId);
    let messages = 0;
    for (const i of owing) {
      messages += await enqueue(tx, schoolId, {
        event: 'fee.reminder',
        // At most one reminder per invoice per day.
        key: `fee:${i.id}:${today()}`,
        sourceId: i.id,
        vars: {
          invoice: i.number,
          balance: `${i.totalAmount.minus(i.paidAmount).toFixed(2)} ${currency}`,
          due: i.dueDate.toISOString().slice(0, 10),
        },
        recipients: await studentRecipients(tx, schoolId, [i.studentId], 'FEES'),
      });
    }
    await audit(
      tx,
      req,
      'notification.fee_reminders',
      { id: schoolId },
      { metadata: { invoices: owing.length, messages } },
    );
    return { invoices: owing.length, messages };
  });

  const examBody = { body: z.object({ examId: id }).strict() };
  send('post', '/triggers/exam-schedule', manage, examBody, async (tx, req) => {
    const { schoolId } = req.auth;
    const exam = await tx.exam.findFirst({ where: { schoolId, id: req.validated.body.examId } });
    if (!exam) throw notFound('Examination');
    const papers = await tx.examPaper.findMany({
      where: { schoolId, examId: exam.id, date: { not: null } },
      include: { classSubject: { include: { subject: true } } },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    });
    if (!papers.length) throw ruleViolation('No paper of this examination has a date yet');
    let messages = 0;
    for (const classId of new Set(papers.map((p) => p.classId))) {
      const lines = papers
        .filter((p) => p.classId === classId)
        .map((p) => {
          const when = [p.date.toISOString().slice(0, 10), p.startTime].filter(Boolean).join(' ');
          return `${when} ${p.classSubject.subject.name}`;
        })
        .join('\n');
      const enrolled = await tx.enrollment.findMany({
        where: { schoolId, classId, endDate: null },
        select: { studentId: true },
      });
      // A changed timetable is a new message; an unchanged one is not sent again.
      const version = createHash('sha256').update(lines).digest('hex').slice(0, 16);
      messages += await enqueue(tx, schoolId, {
        event: 'exam.schedule',
        key: `exam:${exam.id}:${version}`,
        sourceId: exam.id,
        vars: { exam: exam.name, papers: lines },
        recipients: await studentRecipients(
          tx,
          schoolId,
          enrolled.map((e) => e.studentId),
          'EXAM',
        ),
      });
    }
    await audit(tx, req, 'notification.exam_schedule', exam, { metadata: { messages } });
    return { messages };
  });

  return router;
}
