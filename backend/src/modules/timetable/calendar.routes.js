import { onCalendarEvent } from '../communication/triggers.js';
import { Router } from 'express';
import { z } from 'zod';
import { CALENDAR_EVENT_TYPES, ERROR_CODES } from '@sms/shared';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { mapDbError } from '../academics/academics.service.js';
import { record } from '../students/core.js';
import { presentEvent } from './present.js';
import { day, idParams, rangeQuery, time } from './timetable.validation.js';
import { eventWhere } from './visibility.js';

const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const optionalTime = z
  .union([time, z.literal('')])
  .nullish()
  .transform((v) => v || null);

const fields = {
  type: z.enum(CALENDAR_EVENT_TYPES),
  title: z.string().trim().min(1).max(150),
  description: optionalText(1000),
  location: optionalText(150),
  startDate: day,
  endDate: day,
  startTime: optionalTime,
  endTime: optionalTime,
  audience: z.enum(['EVERYONE', 'STAFF']),
};
const sensible = (e, ctx) => {
  const bad = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (e.endDate < e.startDate) bad('endDate', 'Must not be before the start date');
  if (e.endTime && !e.startTime) bad('startTime', 'Give a start time too');
  if (e.endTime && e.startDate === e.endDate && e.endTime <= e.startTime) {
    bad('endTime', 'Must be after the start time');
  }
};
const createSchema = z.object(fields).strict().superRefine(sensible);
const updateSchema = z
  .object({ version: z.number().int().min(1), ...fields })
  .strict()
  .superRefine(sensible);

const toData = (e) => ({
  ...e,
  startDate: new Date(`${e.startDate}T00:00:00Z`),
  endDate: new Date(`${e.endDate}T00:00:00Z`),
});

/** /api/v1/calendar — the school calendar. Every member reads it; staff-only events are hidden. */
export function createCalendarRoutes({ authenticate }) {
  const router = Router();
  router.use(authenticate);
  const read = requirePermission('school.read');
  const manage = requirePermission('calendar.manage');

  const run = (req, fn) =>
    req.tenant(fn).catch((err) => {
      throw mapDbError(err);
    });
  const send = (method, path, guard, schemas, fn, status) =>
    router[method](
      path,
      guard,
      validate(schemas),
      handle(async (req, res) =>
        sendOk(res, await run(req, (tx) => fn(tx, req)), status && { status }),
      ),
    );
  const log = (tx, req, action, row, extra) =>
    record(
      tx,
      { schoolId: req.auth.schoolId, audit: req.audit },
      action,
      'calendar_events',
      row,
      extra,
    );
  const find = async (tx, req) => {
    const row = await tx.calendarEvent.findFirst({
      where: { schoolId: req.auth.schoolId, id: req.validated.params.id },
    });
    if (!row) throw new ApiError(404, ERROR_CODES.NOT_FOUND, 'Event not found');
    return row;
  };

  send('get', '/events', read, { query: rangeQuery }, async (tx, req) => {
    const { from, to } = req.validated.query;
    const rows = await tx.calendarEvent.findMany({
      where: {
        schoolId: req.auth.schoolId,
        startDate: { lte: new Date(`${to}T00:00:00Z`) },
        endDate: { gte: new Date(`${from}T00:00:00Z`) },
        ...eventWhere(req.auth),
      },
      orderBy: [{ startDate: 'asc' }, { startTime: 'asc' }],
    });
    return rows.map(presentEvent);
  });

  send(
    'post',
    '/events',
    manage,
    { body: createSchema },
    async (tx, req) => {
      const row = await tx.calendarEvent.create({
        data: {
          ...toData(req.validated.body),
          schoolId: req.auth.schoolId,
          updatedById: req.auth.userId,
        },
      });
      await log(tx, req, 'calendar.event.created', row, { after: presentEvent(row) });
      await onCalendarEvent(tx, req.auth.schoolId, row, 'New event');
      return presentEvent(row);
    },
    201,
  );

  send(
    'patch',
    '/events/:id',
    manage,
    { params: idParams, body: updateSchema },
    async (tx, req) => {
      const current = await find(tx, req);
      const { version, ...body } = req.validated.body;
      if (current.version !== version) {
        throw new ApiError(
          409,
          ERROR_CODES.VERSION_CONFLICT,
          'This event was changed by someone else. Reload and try again.',
        );
      }
      // Devices that may no longer see an event would keep their copy; deleting removes it.
      if (current.audience === 'EVERYONE' && body.audience === 'STAFF') {
        throw new ApiError(
          422,
          ERROR_CODES.RULE_VIOLATION,
          'An event shown to everyone cannot be made staff-only. Delete it and add a new one.',
        );
      }
      const row = await tx.calendarEvent.update({
        where: { schoolId_id: { schoolId: current.schoolId, id: current.id } },
        data: { ...toData(body), updatedById: req.auth.userId },
      });
      await log(tx, req, 'calendar.event.updated', row, {
        before: presentEvent(current),
        after: presentEvent(row),
      });
      await onCalendarEvent(tx, req.auth.schoolId, row, 'Event changed');
      return presentEvent(row);
    },
  );

  send('delete', '/events/:id', manage, { params: idParams }, async (tx, req) => {
    const current = await find(tx, req);
    await tx.calendarEvent.delete({
      where: { schoolId_id: { schoolId: current.schoolId, id: current.id } },
    });
    await log(tx, req, 'calendar.event.removed', current, { before: presentEvent(current) });
    await onCalendarEvent(tx, req.auth.schoolId, current, 'Event cancelled');
    return { removed: true };
  });

  return router;
}
