import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { ruleViolation, today } from '../students/core.js';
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
  schoolRouter,
  staffLookups,
  stale,
  version,
  versionBody,
} from '../hr/common.js';
import { MOVEMENT_INCLUDE, moveStock, presentItem, presentMovement, settleHeld } from './core.js';

const quantity = z.number().int().min(1).max(1_000_000);
const categoryBody = z.object({ name: name(80) }).strict();
const supplierBody = z
  .object({ name: name(120), phone: optional(30), email: optional(200), note: optional(300) })
  .strict();
const itemFields = {
  name: name(120),
  categoryId: id.nullish(),
  unit: name(20),
  minStock: z.number().int().min(0).max(1_000_000),
};
const itemBody = z.object({ code: name(40), ...itemFields }).strict();
const itemUpdate = z.object({ version, ...itemFields }).strict();
const common = { itemId: id, quantity, reference: optional(80), onDate: isoDay.optional() };
const receiptBody = z
  .object({ ...common, supplierId: id.nullish(), unitCost: amount.nullish() })
  .strict();
const issueBody = z
  .object({ ...common, departmentId: id.nullish(), staffId: id.nullish() })
  .strict();
/** Either a counted quantity (stock take) or a signed change. */
const adjustBody = z
  .object({
    itemId: id,
    counted: z.number().int().min(0).max(1_000_000),
    reason: name(200),
    version,
  })
  .strict();

export function createInventoryRoutes({ authenticate }) {
  const { router, send } = schoolRouter(authenticate);
  const read = [requirePermission('inventory.read')];
  const manage = [requirePermission('inventory.manage')];
  const adjust = [requirePermission('inventory.adjust')];

  /** A named list (categories, suppliers) with add and archive. */
  const namedList = (path, model, type, body) => {
    send('get', path, read, {}, async (tx, req) => {
      const rows = await tx[model].findMany({
        where: { schoolId: req.auth.schoolId, archivedAt: null },
        orderBy: { name: 'asc' },
      });
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        email: r.email,
        note: r.note,
      }));
    });
    send(
      'post',
      path,
      manage,
      { body },
      async (tx, req) => {
        const { schoolId } = req.auth;
        const data = req.validated.body;
        if (await tx[model].findFirst({ where: { schoolId, name: data.name } })) {
          throw ruleViolation('That name is already used');
        }
        const row = await tx[model].create({ data: { schoolId, ...data } });
        await audit(tx, req, `inventory.${type}.created`, type, row);
        return { id: row.id, ...data };
      },
      201,
    );
  };
  send('get', '/lookups', manage, {}, (tx, req) => staffLookups(tx, req.auth.schoolId));
  namedList('/categories', 'inventoryCategory', 'inventory_category', categoryBody);
  namedList('/suppliers', 'supplier', 'supplier', supplierBody);

  const checkCategory = async (tx, schoolId, categoryId) => {
    if (
      categoryId &&
      !(await tx.inventoryCategory.findFirst({ where: { schoolId, id: categoryId } }))
    ) {
      throw ruleViolation('That category does not exist');
    }
  };
  send('get', '/items', read, {}, async (tx, req) => {
    const rows = await tx.inventoryItem.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map(presentItem);
  });
  send(
    'post',
    '/items',
    manage,
    { body: itemBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const data = req.validated.body;
      await checkCategory(tx, schoolId, data.categoryId);
      if (await tx.inventoryItem.findFirst({ where: { schoolId, code: data.code } })) {
        throw ruleViolation('That item code is already used');
      }
      const row = await tx.inventoryItem.create({ data: { schoolId, ...data } });
      await audit(tx, req, 'inventory.item.created', 'inventory_item', row);
      return presentItem(row);
    },
    201,
  );
  const change = async (tx, req, data, expected) => {
    const where = { schoolId: req.auth.schoolId, id: req.validated.params.id };
    const { count } = await tx.inventoryItem.updateMany({
      where: { ...where, version: expected, archivedAt: null },
      data: { ...data, version: { increment: 1 } },
    });
    if (!count) throw stale();
    return tx.inventoryItem.findFirst({ where });
  };
  send('patch', '/items/:id', manage, { params: idParams, body: itemUpdate }, async (tx, req) => {
    const { version: expected, ...data } = req.validated.body;
    await checkCategory(tx, req.auth.schoolId, data.categoryId);
    const row = await change(tx, req, data, expected);
    await audit(tx, req, 'inventory.item.updated', 'inventory_item', row);
    return presentItem(row);
  });
  const archiving = { params: idParams, body: versionBody };
  send('post', '/items/:id/archive', manage, archiving, async (tx, req) => {
    const current = await tx.inventoryItem.findFirst({
      where: { schoolId: req.auth.schoolId, id: req.validated.params.id },
    });
    if (!current) throw notFound('Item');
    if (current.onHand > 0) throw ruleViolation('Issue or write off the remaining stock first');
    const row = await change(tx, req, { archivedAt: new Date() }, req.validated.body.version);
    await audit(tx, req, 'inventory.item.archived', 'inventory_item', row);
    return { archived: true };
  });

  // ── Movements ──────────────────────────────────────────────────────────────────────────────
  const moving = (path, body, kind, sign) =>
    send(
      'post',
      path,
      manage,
      { body },
      async (tx, req) => {
        const { quantity: q, onDate, ...data } = req.validated.body;
        const row = await moveStock(tx, req, {
          ...data,
          kind,
          quantity: sign * q,
          onDate: onDate ?? today(),
        });
        return presentMovement(row);
      },
      201,
    );
  moving('/receipts', receiptBody, 'RECEIPT', 1);
  moving('/issues', issueBody, 'ISSUE', -1);
  send(
    'post',
    '/adjustments',
    adjust,
    { body: adjustBody },
    async (tx, req) => {
      const { itemId, counted, reason, version: expected } = req.validated.body;
      const item = await tx.inventoryItem.findFirst({
        where: { schoolId: req.auth.schoolId, id: itemId },
      });
      if (!item) throw notFound('Item');
      // The count was made against what the screen showed; refuse it if stock moved since.
      if (item.version !== expected) throw stale();
      if (counted === item.onHand) throw ruleViolation('That matches the recorded stock');
      const row = await moveStock(tx, req, {
        itemId,
        kind: 'ADJUSTMENT',
        quantity: counted - item.onHand,
        reason,
        onDate: today(),
      });
      return presentMovement(row);
    },
    201,
  );
  const history = z
    .object({ itemId: id.optional(), status: z.enum(['POSTED', 'HELD', 'REJECTED']).optional() })
    .strict();
  send('get', '/movements', read, { query: history }, async (tx, req) => {
    const rows = await tx.stockMovement.findMany({
      where: { schoolId: req.auth.schoolId, ...req.validated.query },
      include: MOVEMENT_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(presentMovement);
  });
  const deciding = {
    params: idParams,
    body: z.object({ version, decision: z.enum(['POST', 'REJECT']) }).strict(),
  };
  send('post', '/movements/:id/decide', adjust, deciding, async (tx, req) =>
    presentMovement(await settleHeld(tx, req, req.validated.params.id, req.validated.body)),
  );

  const period = z.object({ from: isoDay, to: isoDay }).strict();
  send('get', '/report', read, { query: period }, async (tx, req) => {
    const { schoolId } = req.auth;
    const { from, to } = req.validated.query;
    const [items, rows] = await Promise.all([
      tx.inventoryItem.findMany({ where: { schoolId }, orderBy: { name: 'asc' } }),
      tx.stockMovement.findMany({
        where: {
          schoolId,
          status: 'POSTED',
          onDate: { gte: new Date(from), lte: new Date(to) },
        },
        include: { department: true },
      }),
    ]);
    const sum = (list) => list.reduce((t, m) => t + Math.abs(m.quantity), 0);
    const perItem = items
      .map((i) => {
        const mine = rows.filter((m) => m.itemId === i.id);
        return {
          ...presentItem(i),
          received: sum(mine.filter((m) => m.kind === 'RECEIPT')),
          issued: sum(mine.filter((m) => m.kind === 'ISSUE')),
          adjusted: mine.filter((m) => m.kind === 'ADJUSTMENT').reduce((t, m) => t + m.quantity, 0),
          archived: Boolean(i.archivedAt),
        };
      })
      .filter((i) => !i.archived || i.received || i.issued || i.adjusted);
    const issues = new Map();
    for (const m of rows.filter((r) => r.kind === 'ISSUE')) {
      const key = `${m.department?.name ?? 'No department'}|${m.itemId}`;
      issues.set(key, (issues.get(key) ?? 0) - m.quantity);
    }
    return {
      from: day(new Date(from)),
      to: day(new Date(to)),
      items: perItem,
      issuedByDepartment: [...issues].map(([key, q]) => {
        const [department, itemId] = key.split('|');
        return { department, item: items.find((i) => i.id === itemId)?.name, quantity: q };
      }),
    };
  });

  return router;
}
