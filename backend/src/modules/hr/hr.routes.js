/** Job positions and leave. Departments, profiles, contracts and documents are under /staff. */
import { z } from 'zod';
import { requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { LEFT } from '../staff/staff.validation.js';
import { ruleViolation, toDate } from '../students/core.js';
import {
  audit,
  day,
  id,
  idParams,
  isoDay,
  lock,
  name,
  notFound,
  optional,
  personName,
  schoolRouter,
  stale,
  version,
  versionBody,
} from './common.js';

const DAY = 86_400_000;

/** Calendar days from start to end inclusive, without the school's weekly days off (0 = Sunday). */
export function leaveDays(start, end, weekend) {
  let count = 0;
  for (let t = toDate(start).getTime(); t <= toDate(end).getTime(); t += DAY) {
    if (!weekend.includes(new Date(t).getUTCDay())) count += 1;
  }
  return count;
}

async function weekendDays(tx, schoolId) {
  const row = await tx.hrSetting.findFirst({ where: { schoolId } });
  return {
    days: row?.weekendDays ? row.weekendDays.split(',').map(Number) : [],
    version: row?.version ?? 0,
  };
}

/** Entitlement, adjustments, days taken and waiting, per leave type for one year. */
async function balances(tx, schoolId, staffId, year) {
  const range = { gte: toDate(`${year}-01-01`), lte: toDate(`${year}-12-31`) };
  const [types, adjustments, requests] = await Promise.all([
    tx.leaveType.findMany({ where: { schoolId, archivedAt: null }, orderBy: { name: 'asc' } }),
    tx.leaveAdjustment.findMany({ where: { schoolId, staffId, year } }),
    tx.leaveRequest.findMany({
      where: { schoolId, staffId, startDate: range, status: { in: ['PENDING', 'APPROVED'] } },
    }),
  ]);
  return types.map((t) => {
    const of = (rows) => rows.filter((r) => r.leaveTypeId === t.id);
    const sum = (rows) => rows.reduce((n, r) => n + r.days, 0);
    const adjusted = sum(of(adjustments));
    const used = sum(of(requests).filter((r) => r.status === 'APPROVED'));
    const pending = sum(of(requests).filter((r) => r.status === 'PENDING'));
    return {
      leaveTypeId: t.id,
      name: t.name,
      entitlement: t.annualDays,
      adjusted,
      used,
      pending,
      // Null means the type has no yearly limit.
      remaining: t.annualDays === null ? null : t.annualDays + adjusted - used,
    };
  });
}

const REQUEST_INCLUDE = { staff: true, leaveType: true };
const presentRequest = (r) => ({
  id: r.id,
  staffId: r.staffId,
  staffName: personName(r.staff),
  leaveTypeId: r.leaveTypeId,
  leaveType: r.leaveType.name,
  paid: r.leaveType.paid,
  startDate: day(r.startDate),
  endDate: day(r.endDate),
  days: r.days,
  status: r.status,
  reason: r.reason,
  decisionNote: r.decisionNote,
  version: r.version,
});

const settingsBody = z
  .object({
    version: z.number().int().min(0),
    weekendDays: z.array(z.number().int().min(0).max(6)).max(6),
  })
  .strict();
const positionBody = z.object({ title: name(100), departmentId: id.nullish() }).strict();
const typeBody = z
  .object({
    name: name(80),
    annualDays: z.number().int().min(0).max(366).nullable(),
    paid: z.boolean(),
  })
  .strict();
const requestFields = {
  leaveTypeId: id,
  startDate: isoDay,
  endDate: isoDay,
  reason: optional(300),
};
const ownRequest = z.object(requestFields).strict();
const staffRequest = z.object({ ...requestFields, staffId: id }).strict();

export function createHrRoutes({ authenticate }) {
  const { router, send } = schoolRouter(authenticate);
  const read = [requireAnyPermission('staff.read', 'leave.manage', 'leave.approve')];
  const manage = [requirePermission('leave.manage')];
  const approve = [requirePermission('leave.approve')];
  const staffOf = (tx, schoolId, staffId) =>
    tx.staffMember.findFirst({ where: { schoolId, id: staffId, archivedAt: null } });
  /** The staff record linked to the caller's own login, if any. */
  const ownStaff = (tx, req) =>
    tx.staffMember.findFirst({
      where: {
        schoolId: req.auth.schoolId,
        membershipId: req.auth.membershipId,
        archivedAt: null,
      },
    });

  send('get', '/settings', read, {}, async (tx, req) => {
    const s = await weekendDays(tx, req.auth.schoolId);
    return { weekendDays: s.days, version: s.version };
  });
  send('put', '/settings', manage, { body: settingsBody }, async (tx, req) => {
    const { schoolId } = req.auth;
    const { version: expected, weekendDays: days } = req.validated.body;
    const current = await tx.hrSetting.findFirst({ where: { schoolId } });
    if ((current?.version ?? 0) !== expected) throw stale();
    const data = { weekendDays: [...new Set(days)].sort().join(',') };
    const row = current
      ? await tx.hrSetting.update({
          where: { schoolId_id: { schoolId, id: current.id } },
          data: { ...data, version: { increment: 1 } },
        })
      : await tx.hrSetting.create({ data: { schoolId, ...data } });
    await audit(tx, req, 'hr.settings.saved', 'hr_settings', row, { after: data });
    return { weekendDays: days, version: row.version };
  });

  // ── Job positions ──────────────────────────────────────────────────────────────────────────
  send('get', '/positions', read, {}, async (tx, req) => {
    const rows = await tx.jobPosition.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      include: { department: true, staff: { where: { archivedAt: null } } },
      orderBy: { title: 'asc' },
    });
    return rows.map((p) => ({
      id: p.id,
      title: p.title,
      departmentId: p.departmentId,
      department: p.department?.name ?? null,
      holders: p.staff.map((s) => ({ id: s.id, name: personName(s) })),
    }));
  });
  send(
    'post',
    '/positions',
    manage,
    { body: positionBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const { title, departmentId } = req.validated.body;
      if (await tx.jobPosition.findFirst({ where: { schoolId, title } })) {
        throw ruleViolation('A position with that title already exists');
      }
      if (departmentId) {
        const found = await tx.department.findFirst({ where: { schoolId, id: departmentId } });
        if (!found) throw ruleViolation('That department does not exist');
      }
      const row = await tx.jobPosition.create({
        data: { schoolId, title, departmentId: departmentId ?? null },
      });
      await audit(tx, req, 'hr.position.created', 'job_position', row);
      return { id: row.id, title };
    },
    201,
  );
  const assignment = { params: idParams, body: z.object({ staffId: id }).strict() };
  send('post', '/positions/:id/assign', manage, assignment, async (tx, req) => {
    const { schoolId } = req.auth;
    const position = await tx.jobPosition.findFirst({
      where: { schoolId, id: req.validated.params.id, archivedAt: null },
    });
    if (!position) throw notFound('Position');
    const staff = await staffOf(tx, schoolId, req.validated.body.staffId);
    if (!staff) throw ruleViolation('That staff member does not exist');
    const saved = await tx.staffMember.update({
      where: { schoolId_id: { schoolId, id: staff.id } },
      data: { positionId: position.id, jobTitle: position.title, version: { increment: 1 } },
    });
    await audit(tx, req, 'hr.position.assigned', 'staff', saved, {
      after: { positionId: position.id },
    });
    return { assigned: true };
  });

  // ── Leave types and balances ───────────────────────────────────────────────────────────────
  send('get', '/leave/types', [], {}, async (tx, req) => {
    const rows = await tx.leaveType.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((t) => ({ id: t.id, name: t.name, annualDays: t.annualDays, paid: t.paid }));
  });
  send(
    'post',
    '/leave/types',
    manage,
    { body: typeBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const data = req.validated.body;
      if (await tx.leaveType.findFirst({ where: { schoolId, name: data.name } })) {
        throw ruleViolation('A leave type with that name already exists');
      }
      const row = await tx.leaveType.create({ data: { schoolId, ...data } });
      await audit(tx, req, 'hr.leave_type.created', 'leave_type', row, { after: data });
      return { id: row.id, ...data };
    },
    201,
  );
  const balanceQuery = z
    .object({ staffId: id, year: z.coerce.number().int().min(2000).max(2100) })
    .strict();
  send('get', '/leave/balances', read, { query: balanceQuery }, async (tx, req) => {
    const { staffId, year } = req.validated.query;
    return balances(tx, req.auth.schoolId, staffId, year);
  });
  const adjustment = z
    .object({
      staffId: id,
      leaveTypeId: id,
      year: z.number().int().min(2000).max(2100),
      days: z.number().int().min(-366).max(366),
      reason: name(200),
    })
    .strict();
  send(
    'post',
    '/leave/adjustments',
    manage,
    { body: adjustment },
    async (tx, req) => {
      const { schoolId, userId } = req.auth;
      const data = req.validated.body;
      const staff = await staffOf(tx, schoolId, data.staffId);
      const type = await tx.leaveType.findFirst({ where: { schoolId, id: data.leaveTypeId } });
      if (!staff || !type) throw ruleViolation('Choose a staff member and a leave type');
      const row = await tx.leaveAdjustment.create({
        data: { schoolId, ...data, createdById: userId },
      });
      await audit(tx, req, 'hr.leave.adjusted', 'leave_adjustment', row, { after: data });
      return { id: row.id };
    },
    201,
  );

  // ── Leave requests ─────────────────────────────────────────────────────────────────────────
  async function createRequest(tx, req, staff, input) {
    const { schoolId, userId } = req.auth;
    const { leaveTypeId, startDate, endDate, reason } = input;
    if (!staff || LEFT.includes(staff.status)) throw ruleViolation('This person is not employed');
    if (endDate < startDate) throw ruleViolation('The leave ends before it starts');
    const year = Number(startDate.slice(0, 4));
    if (endDate.slice(0, 4) !== startDate.slice(0, 4)) {
      throw ruleViolation('Make one request per calendar year');
    }
    const type = await tx.leaveType.findFirst({
      where: { schoolId, id: leaveTypeId, archivedAt: null },
    });
    if (!type) throw ruleViolation('That leave type does not exist');
    await lock(tx, `leave:${staff.id}`);
    const overlap = await tx.leaveRequest.findFirst({
      where: {
        schoolId,
        staffId: staff.id,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: toDate(endDate) },
        endDate: { gte: toDate(startDate) },
      },
    });
    if (overlap) throw ruleViolation('This overlaps another leave request');
    const days = leaveDays(startDate, endDate, (await weekendDays(tx, schoolId)).days);
    if (!days) throw ruleViolation('Those dates are all days off');
    const balance = (await balances(tx, schoolId, staff.id, year)).find(
      (b) => b.leaveTypeId === type.id,
    );
    if (balance.remaining !== null && days > balance.remaining - balance.pending) {
      throw ruleViolation(`Only ${balance.remaining - balance.pending} day(s) are left`);
    }
    const row = await tx.leaveRequest.create({
      data: {
        schoolId,
        staffId: staff.id,
        leaveTypeId,
        startDate: toDate(startDate),
        endDate: toDate(endDate),
        days,
        reason,
        requestedById: userId,
      },
      include: REQUEST_INCLUDE,
    });
    await audit(tx, req, 'hr.leave.requested', 'leave_request', row, {
      after: { startDate, endDate, days },
    });
    return presentRequest(row);
  }

  const listQuery = z
    .object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']).optional() })
    .strict();
  send('get', '/leave/requests', read, { query: listQuery }, async (tx, req) => {
    const rows = await tx.leaveRequest.findMany({
      where: { schoolId: req.auth.schoolId, ...req.validated.query },
      include: REQUEST_INCLUDE,
      orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(presentRequest);
  });
  send(
    'post',
    '/leave/requests',
    manage,
    { body: staffRequest },
    async (tx, req) => {
      const { staffId, ...input } = req.validated.body;
      return createRequest(tx, req, await staffOf(tx, req.auth.schoolId, staffId), input);
    },
    201,
  );

  const decision = {
    params: idParams,
    body: z
      .object({ version, decision: z.enum(['APPROVE', 'REJECT']), note: optional(300) })
      .strict(),
  };
  send('post', '/leave/requests/:id/decide', approve, decision, async (tx, req) => {
    const { schoolId, userId, membershipId } = req.auth;
    const { version: expected, decision: choice, note } = req.validated.body;
    const row = await tx.leaveRequest.findFirst({
      where: { schoolId, id: req.validated.params.id },
      include: REQUEST_INCLUDE,
    });
    if (!row) throw notFound('Leave request');
    if (row.staff.membershipId === membershipId || row.requestedById === userId) {
      throw ruleViolation('Someone else must decide a request you made or that is for you');
    }
    await lock(tx, `leave:${row.staffId}`);
    const { count } = await tx.leaveRequest.updateMany({
      where: { schoolId, id: row.id, status: 'PENDING', version: expected },
      data: {
        status: choice === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        decisionNote: note,
        decidedById: userId,
        decidedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (!count) throw stale();
    if (choice === 'APPROVE') {
      const year = row.startDate.getUTCFullYear();
      const after = (await balances(tx, schoolId, row.staffId, year)).find(
        (b) => b.leaveTypeId === row.leaveTypeId,
      );
      if (after && after.remaining !== null && after.remaining < 0) {
        throw ruleViolation('There are not enough days left to approve this');
      }
    }
    await audit(tx, req, `hr.leave.${choice.toLowerCase()}d`, 'leave_request', row, {
      metadata: { note },
    });
    return presentRequest(
      await tx.leaveRequest.findFirst({
        where: { schoolId, id: row.id },
        include: REQUEST_INCLUDE,
      }),
    );
  });

  /** HR may cancel any; a person may cancel their own that has not started. */
  send(
    'post',
    '/leave/requests/:id/cancel',
    [],
    { params: idParams, body: versionBody },
    async (tx, req) => {
      const { schoolId, membershipId, permissions } = req.auth;
      const row = await tx.leaveRequest.findFirst({
        where: { schoolId, id: req.validated.params.id },
        include: REQUEST_INCLUDE,
      });
      const hr = permissions.has('leave.manage');
      if (!row || !(hr || row.staff.membershipId === membershipId)) {
        throw notFound('Leave request');
      }
      if (!['PENDING', 'APPROVED'].includes(row.status)) {
        throw ruleViolation('This request is already closed');
      }
      if (!hr && row.status === 'APPROVED' && day(row.startDate) <= day(new Date())) {
        throw ruleViolation('Leave that has started is cancelled by HR');
      }
      const { count } = await tx.leaveRequest.updateMany({
        where: { schoolId, id: row.id, version: req.validated.body.version },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      if (!count) throw stale();
      await audit(tx, req, 'hr.leave.cancelled', 'leave_request', row);
      return { cancelled: true };
    },
  );

  // ── My own leave (any member whose login is linked to a staff record) ──────────────────────
  send('get', '/me', [], {}, async (tx, req) => {
    const staff = await ownStaff(tx, req);
    if (!staff) return { staff: null, balances: [], requests: [] };
    const year = new Date().getUTCFullYear();
    const requests = await tx.leaveRequest.findMany({
      where: { schoolId: req.auth.schoolId, staffId: staff.id },
      include: REQUEST_INCLUDE,
      orderBy: { startDate: 'desc' },
      take: 50,
    });
    return {
      staff: { id: staff.id, name: personName(staff) },
      balances: await balances(tx, req.auth.schoolId, staff.id, year),
      requests: requests.map(presentRequest),
    };
  });
  send(
    'post',
    '/me/leave',
    [],
    { body: ownRequest },
    async (tx, req) => createRequest(tx, req, await ownStaff(tx, req), req.validated.body),
    201,
  );

  return router;
}
