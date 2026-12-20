import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { enrolBody, relayBody } from './cloud.service.js';
import { statusOf } from './outbox.js';

const noStore = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};
const idParams = z.object({ id: z.string().uuid() });

/** /api/v1/local-servers — school administrators register and remove their school servers. */
export function createLocalServerAdminRoutes({ cloud, authenticate }) {
  const router = Router();
  router.use(noStore, authenticate);

  router.get(
    '/',
    requirePermission('servers.read'),
    handle(async (req, res) => sendOk(res, await cloud.list(req))),
  );
  router.post(
    '/',
    requirePermission('servers.manage'),
    validate({ body: z.object({ name: z.string().trim().min(2).max(120) }).strict() }),
    handle(async (req, res) =>
      sendOk(res, await cloud.create(req, req.validated.body), { status: 201 }),
    ),
  );
  router.post(
    '/:id/revoke',
    requirePermission('servers.manage'),
    validate({
      params: idParams,
      body: z.object({ version: z.number().int().positive() }).strict(),
    }),
    handle(async (req, res) =>
      sendOk(res, await cloud.revoke(req, req.validated.params.id, req.validated.body)),
    ),
  );
  return router;
}

/**
 * /api/v1/server-sync — used by registered school servers only. Enrolment needs the one-time
 * token; everything else needs a valid signature from the server's own key.
 */
export function createServerSyncRoutes({ cloud, env }) {
  const router = Router();
  router.use(noStore);

  router.post(
    '/enrol',
    createRateLimiter({ windowMs: 60_000, max: 10 }),
    validate({ body: enrolBody }),
    handle(async (req, res) =>
      sendOk(res, await cloud.enrol(req.validated.body, { ip: req.ip ? String(req.ip) : null })),
    ),
  );

  const signed = [
    createRateLimiter({ windowMs: 60_000, max: env.SERVER_SYNC_RATE_LIMIT_MAX }),
    cloud.authenticateServer,
  ];
  router.get(
    '/handshake',
    ...signed,
    handle(async (req, res) => sendOk(res, cloud.handshake(req.server))),
  );
  router.post(
    '/push',
    ...signed,
    validate({ body: relayBody }),
    handle(async (req, res) => sendOk(res, await cloud.relay(req.server, req.validated.body))),
  );
  return router;
}

/** /api/v1/server — what this deployment is doing (works in both modes). */
export function createServerStatusRoutes({ env, authenticate }) {
  const router = Router();
  router.use(noStore, authenticate, requirePermission('servers.read'));
  router.get(
    '/status',
    handle(async (req, res) => sendOk(res, await req.tenant((tx) => statusOf(tx, env, req.auth)))),
  );
  router.get(
    '/outbox',
    validate({
      query: z
        .object({ status: z.enum(['PENDING', 'CONFLICT', 'REJECTED', 'ACKED']).default('PENDING') })
        .strict(),
    }),
    handle(async (req, res) =>
      sendOk(
        res,
        await req.tenant((tx) =>
          tx.relayOutbox
            .findMany({
              where: { schoolId: req.auth.schoolId, status: req.validated.query.status },
              orderBy: { id: 'desc' },
              take: 100,
            })
            .then((rows) =>
              rows.map((r) => ({
                id: String(r.id),
                opId: r.opId,
                entityType: r.payload?.entityType ?? null,
                opType: r.payload?.opType ?? null,
                status: r.status,
                attempts: r.attempts,
                nextAttemptAt: r.nextAttemptAt.toISOString(),
                lastError: r.lastError,
                createdAt: r.createdAt.toISOString(),
                ackedAt: r.ackedAt?.toISOString() ?? null,
              })),
            ),
        ),
      ),
    ),
  );
  return router;
}
