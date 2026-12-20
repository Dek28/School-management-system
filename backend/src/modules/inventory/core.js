/**
 * Stock. Every change in quantity is a movement; the database adds posted movements to the item
 * and refuses a balance below zero.
 */
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { ruleViolation, toDate, today } from '../students/core.js';
import { audit, day, isoDay, lock, optional } from '../hr/common.js';
import { enqueue, memberRecipients } from '../communication/notify.js';

export const MOVEMENT_INCLUDE = { item: true, supplier: true, department: true, staff: true };

export const presentItem = (i) => ({
  id: i.id,
  code: i.code,
  name: i.name,
  categoryId: i.categoryId,
  unit: i.unit,
  minStock: i.minStock,
  onHand: i.onHand,
  low: i.minStock > 0 && i.onHand <= i.minStock,
  version: i.version,
});

export const presentMovement = (m) => ({
  id: m.id,
  itemId: m.itemId,
  item: m.item?.name,
  unit: m.item?.unit,
  kind: m.kind,
  quantity: m.quantity,
  supplier: m.supplier?.name ?? null,
  department: m.department?.name ?? null,
  staffName: m.staff ? `${m.staff.firstName} ${m.staff.lastName}` : null,
  unitCost: m.unitCost?.toFixed(2) ?? null,
  reference: m.reference,
  reason: m.reason,
  onDate: day(m.onDate),
  source: m.source,
  status: m.status,
  holdReason: m.holdReason,
  version: m.version,
});

/** What a device may queue: goods received or given out. Never a correction. */
export const offlineMovement = z
  .object({
    type: z.enum(['RECEIPT', 'ISSUE']),
    itemId: z.string().uuid(),
    quantity: z.number().int().min(1).max(1_000_000),
    reference: optional(80),
    onDate: isoDay,
  })
  .strict();

async function alertIfLow(tx, schoolId, before, movement) {
  const item = await tx.inventoryItem.findFirst({ where: { schoolId, id: movement.itemId } });
  const crossed = item.minStock > 0 && before > item.minStock && item.onHand <= item.minStock;
  if (!crossed) return;
  await enqueue(tx, schoolId, {
    event: 'stock.low',
    key: `stock:${movement.id}`,
    sourceId: item.id,
    vars: { item: item.name, quantity: `${item.onHand} ${item.unit}` },
    recipients: await memberRecipients(
      tx,
      schoolId,
      (roles) => roles.includes('STOREKEEPER') || roles.includes('SCHOOL_ADMIN'),
    ),
  });
}

/** Why this movement cannot be posted now, or null. */
function problemWith(item, quantity, onDate) {
  if (item.archivedAt) return 'This item is no longer used';
  if (onDate > today()) return 'The date is in the future';
  if (item.onHand + quantity < 0) return `Only ${item.onHand} ${item.unit} in stock`;
  return null;
}

/**
 * @param input signed `quantity`. An OFFLINE entry that no longer fits is kept as HELD for a
 *   storekeeper to settle; an online one is refused.
 */
export async function moveStock(tx, req, input, { id, source = 'ONLINE' } = {}) {
  const { schoolId, userId } = req.auth;
  await lock(tx, `stock:${input.itemId}`);
  const item = await tx.inventoryItem.findFirst({ where: { schoolId, id: input.itemId } });
  if (!item) throw ruleViolation('That item does not exist');
  for (const [model, key, what] of [
    ['supplier', 'supplierId', 'supplier'],
    ['department', 'departmentId', 'department'],
    ['staffMember', 'staffId', 'staff member'],
  ]) {
    if (input[key] && !(await tx[model].findFirst({ where: { schoolId, id: input[key] } }))) {
      throw ruleViolation(`That ${what} does not exist`);
    }
  }
  const problem = problemWith(item, input.quantity, input.onDate);
  if (problem && source !== 'OFFLINE') throw ruleViolation(problem);
  const row = await tx.stockMovement.create({
    data: {
      ...input,
      ...(id && { id }),
      schoolId,
      onDate: toDate(input.onDate),
      source,
      status: problem ? 'HELD' : 'POSTED',
      holdReason: problem,
      createdById: userId,
    },
    include: MOVEMENT_INCLUDE,
  });
  await audit(tx, req, `inventory.${input.kind.toLowerCase()}`, 'stock_movement', row, {
    after: { itemId: item.id, quantity: input.quantity, status: row.status },
  });
  if (!problem) await alertIfLow(tx, schoolId, item.onHand, row);
  return row;
}

/** Posts or rejects an offline entry that was held. */
export async function settleHeld(tx, req, id, { version, decision }) {
  const { schoolId, userId } = req.auth;
  const row = await tx.stockMovement.findFirst({ where: { schoolId, id } });
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Entry not found');
  if (row.status !== 'HELD') throw ruleViolation('This entry is not waiting');
  await lock(tx, `stock:${row.itemId}`);
  const item = await tx.inventoryItem.findFirst({ where: { schoolId, id: row.itemId } });
  if (decision === 'POST') {
    const problem = problemWith(item, row.quantity, day(row.onDate));
    if (problem) throw ruleViolation(problem);
  }
  const { count } = await tx.stockMovement.updateMany({
    where: { schoolId, id, version, status: 'HELD' },
    data: {
      status: decision === 'POST' ? 'POSTED' : 'REJECTED',
      decidedById: userId,
      decidedAt: new Date(),
      version: { increment: 1 },
    },
  });
  if (!count) {
    throw new ApiError(409, 'VERSION_CONFLICT', 'This was settled meanwhile. Reload.');
  }
  await audit(tx, req, `inventory.held.${decision.toLowerCase()}ed`, 'stock_movement', row);
  if (decision === 'POST') await alertIfLow(tx, schoolId, item.onHand, row);
  return tx.stockMovement.findFirst({ where: { schoolId, id }, include: MOVEMENT_INCLUDE });
}
