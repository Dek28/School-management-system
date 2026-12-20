/**
 * The asset register. Every change of place, holder or condition is also written to the asset's
 * history, which is never rewritten. Online only, so nothing moves without a permission check.
 */
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { nextNumber } from '../../database/numberSequence.js';
import { ruleViolation, toDate, today } from '../students/core.js';
import {
  amount,
  audit,
  day,
  id,
  idParams,
  isoDay,
  name,
  notFound,
  optional,
  personName,
  schoolRouter,
  staffLookups,
  stale,
  version,
} from '../hr/common.js';

const CONDITIONS = z.enum(['NEW', 'GOOD', 'FAIR', 'POOR', 'BROKEN']);
const INCLUDE = { category: true, department: true, custodian: true };
const present = (a) => ({
  id: a.id,
  assetNo: a.assetNo,
  name: a.name,
  categoryId: a.categoryId,
  category: a.category?.name ?? null,
  serialNumber: a.serialNumber,
  location: a.location,
  departmentId: a.departmentId,
  department: a.department?.name ?? null,
  custodianId: a.custodianId,
  custodian: a.custodian ? personName(a.custodian) : null,
  condition: a.condition,
  status: a.status,
  acquiredOn: day(a.acquiredOn),
  cost: a.cost?.toFixed(2) ?? null,
  disposedOn: day(a.disposedOn),
  version: a.version,
});

const place = {
  location: optional(120),
  departmentId: id.nullish(),
  custodianId: id.nullish(),
};
const registerBody = z
  .object({
    name: name(120),
    categoryId: id.nullish(),
    serialNumber: optional(80),
    condition: CONDITIONS,
    acquiredOn: isoDay.nullish(),
    cost: amount.nullish(),
    ...place,
  })
  .strict();
const transferBody = z.object({ version, note: optional(300), ...place }).strict();
const conditionBody = z.object({ version, condition: CONDITIONS, note: optional(300) }).strict();
const maintenanceBody = z
  .object({
    version,
    action: z.enum(['START', 'END']),
    note: name(300),
    cost: amount.nullish(),
    condition: CONDITIONS.optional(),
  })
  .strict();
const disposalBody = z
  .object({
    version,
    method: z.enum(['SOLD', 'DONATED', 'SCRAPPED', 'LOST', 'OTHER']),
    reason: name(300),
    onDate: isoDay,
    proceeds: amount.nullish(),
  })
  .strict();

export function createAssetRoutes({ authenticate }) {
  const { router, send } = schoolRouter(authenticate);
  const read = [requirePermission('assets.read')];
  const manage = [requirePermission('assets.manage')];
  const dispose = [requirePermission('assets.dispose')];

  const event = (tx, req, assetId, kind, details, extra = {}) =>
    tx.assetEvent.create({
      data: {
        schoolId: req.auth.schoolId,
        assetId,
        kind,
        details,
        onDate: toDate(today()),
        createdById: req.auth.userId,
        ...extra,
      },
    });
  const checkPlace = async (tx, schoolId, { departmentId, custodianId }) => {
    if (
      departmentId &&
      !(await tx.department.findFirst({ where: { schoolId, id: departmentId } }))
    ) {
      throw ruleViolation('That department does not exist');
    }
    if (
      custodianId &&
      !(await tx.staffMember.findFirst({
        where: { schoolId, id: custodianId, archivedAt: null },
      }))
    ) {
      throw ruleViolation('That staff member does not exist');
    }
  };
  /** Applies a change to a live asset and writes its history line. */
  const change = async (tx, req, { data, kind, details, extra }) => {
    const { schoolId } = req.auth;
    const where = { schoolId, id: req.validated.params.id };
    const current = await tx.asset.findFirst({ where, include: INCLUDE });
    if (!current) throw notFound('Asset');
    if (current.status === 'DISPOSED') throw ruleViolation('This asset has been disposed of');
    const { count } = await tx.asset.updateMany({
      where: { ...where, version: req.validated.body.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (!count) throw stale();
    const saved = await tx.asset.findFirst({ where, include: INCLUDE });
    await event(tx, req, current.id, kind, details(present(current), present(saved)), extra);
    await audit(tx, req, `assets.${kind.toLowerCase()}`, 'asset', saved);
    return present(saved);
  };

  send('get', '/lookups', manage, {}, (tx, req) => staffLookups(tx, req.auth.schoolId));
  send('get', '/categories', read, {}, async (tx, req) => {
    const rows = await tx.assetCategory.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((c) => ({ id: c.id, name: c.name }));
  });
  send(
    'post',
    '/categories',
    manage,
    { body: z.object({ name: name(80) }).strict() },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const data = req.validated.body;
      if (await tx.assetCategory.findFirst({ where: { schoolId, name: data.name } })) {
        throw ruleViolation('That name is already used');
      }
      const row = await tx.assetCategory.create({ data: { schoolId, ...data } });
      await audit(tx, req, 'assets.category.created', 'asset_category', row);
      return { id: row.id, ...data };
    },
    201,
  );

  send('get', '/', read, {}, async (tx, req) => {
    const rows = await tx.asset.findMany({
      where: { schoolId: req.auth.schoolId },
      include: INCLUDE,
      orderBy: { assetNo: 'asc' },
    });
    return rows.map(present);
  });
  send(
    'post',
    '/',
    manage,
    { body: registerBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const { acquiredOn, categoryId, ...data } = req.validated.body;
      await checkPlace(tx, schoolId, data);
      if (
        categoryId &&
        !(await tx.assetCategory.findFirst({ where: { schoolId, id: categoryId } }))
      ) {
        throw ruleViolation('That category does not exist');
      }
      const number = await nextNumber(tx, 'asset', 'all');
      const row = await tx.asset.create({
        data: {
          ...data,
          schoolId,
          categoryId: categoryId ?? null,
          assetNo: `AST-${String(number).padStart(6, '0')}`,
          acquiredOn: acquiredOn ? toDate(acquiredOn) : null,
        },
        include: INCLUDE,
      });
      await event(tx, req, row.id, 'REGISTERED', { condition: row.condition });
      await audit(tx, req, 'assets.registered', 'asset', row);
      return present(row);
    },
    201,
  );
  send('get', '/:id/history', read, { params: idParams }, async (tx, req) => {
    const rows = await tx.assetEvent.findMany({
      where: { schoolId: req.auth.schoolId, assetId: req.validated.params.id },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((e) => ({
      id: e.id,
      kind: e.kind,
      details: e.details,
      cost: e.cost?.toFixed(2) ?? null,
      onDate: day(e.onDate),
    }));
  });

  const on = (path, guards, body, fn) =>
    send('post', `/:id/${path}`, guards, { params: idParams, body }, fn);
  on('transfer', manage, transferBody, async (tx, req) => {
    const { note, ...to } = req.validated.body;
    delete to.version;
    await checkPlace(tx, req.auth.schoolId, to);
    const where = (a) => ({
      location: a.location,
      department: a.department,
      custodian: a.custodian,
    });
    return change(tx, req, {
      data: {
        location: to.location,
        departmentId: to.departmentId ?? null,
        custodianId: to.custodianId ?? null,
      },
      kind: 'TRANSFER',
      details: (before, after) => ({ from: where(before), to: where(after), note }),
    });
  });
  on('condition', manage, conditionBody, (tx, req) => {
    const { condition, note } = req.validated.body;
    return change(tx, req, {
      data: { condition },
      kind: 'CONDITION',
      details: (before) => ({ from: before.condition, to: condition, note }),
    });
  });
  on('maintenance', manage, maintenanceBody, async (tx, req) => {
    const { action, note, cost, condition } = req.validated.body;
    const current = await tx.asset.findFirst({
      where: { schoolId: req.auth.schoolId, id: req.validated.params.id },
    });
    if (current && (current.status === 'MAINTENANCE') === (action === 'START')) {
      throw ruleViolation(
        action === 'START' ? 'Already in maintenance' : 'This asset is not in maintenance',
      );
    }
    return change(tx, req, {
      data: {
        status: action === 'START' ? 'MAINTENANCE' : 'IN_USE',
        ...(condition && { condition }),
      },
      kind: action === 'START' ? 'MAINTENANCE_START' : 'MAINTENANCE_END',
      details: () => ({ note }),
      extra: { cost: cost ?? null },
    });
  });
  on('dispose', dispose, disposalBody, (tx, req) => {
    const { method, reason, onDate, proceeds } = req.validated.body;
    if (onDate > today()) throw ruleViolation('The date is in the future');
    return change(tx, req, {
      data: { status: 'DISPOSED', disposedOn: toDate(onDate) },
      kind: 'DISPOSAL',
      details: () => ({ method, reason, proceeds: proceeds ?? null }),
      extra: { onDate: toDate(onDate) },
    });
  });

  return router;
}
