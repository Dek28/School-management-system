import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, requirePlatformPermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';

const query = z
  .object({
    action: z.string().trim().max(80).optional(),
    entityType: z.string().trim().max(60).optional(),
    entityId: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

const select = {
  id: true,
  userId: true,
  action: true,
  entityType: true,
  entityId: true,
  before: true,
  after: true,
  metadata: true,
  requestId: true,
  ip: true,
  occurredAt: true,
};

const filters = ({ action, entityType, entityId }) => ({
  ...(action && { action }),
  ...(entityType && { entityType }),
  ...(entityId && { entityId }),
});

/** Adds actorName to each entry (users are global rows the app role can read). */
async function withActors(db, items) {
  const ids = [...new Set(items.map((i) => i.userId).filter(Boolean))];
  const users = ids.length
    ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })
    : [];
  const names = new Map(users.map((u) => [u.id, u.fullName]));
  return items.map((i) => ({ ...i, actorName: names.get(i.userId) ?? null }));
}

/** GET /api/v1/audit-logs (school) and GET /api/v1/platform/audit-logs (platform). */
export function createAuditRoutes({ prisma, authenticate }) {
  const school = Router();
  school.get(
    '/',
    authenticate,
    requirePermission('audit.read'),
    validate({ query }),
    handle(async (req, res) => {
      const { page, pageSize, ...rest } = req.validated.query;
      const where = { schoolId: req.auth.schoolId, ...filters(rest) };
      const [total, items] = await req.tenant(async (tx) => {
        const [count, rows] = await Promise.all([
          tx.auditLog.count({ where }),
          tx.auditLog.findMany({
            where,
            select,
            orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        ]);
        return [count, await withActors(tx, rows)];
      });
      sendOk(res, items, { meta: { page, pageSize, total } });
    }),
  );

  const platform = Router();
  platform.get(
    '/',
    authenticate,
    requirePlatformPermission('platform.audit.read'),
    validate({ query }),
    handle(async (req, res) => {
      const { page, pageSize, ...rest } = req.validated.query;
      const where = filters(rest);
      const [total, items] = await Promise.all([
        prisma.platformAuditLog.count({ where }),
        prisma.platformAuditLog.findMany({
          where,
          select: { ...select, schoolId: true },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      sendOk(res, await withActors(prisma, items), { meta: { page, pageSize, total } });
    }),
  );

  return { school, platform };
}
