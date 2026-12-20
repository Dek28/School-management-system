import { Router } from 'express';
import { z } from 'zod';
import { requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { pushSchema } from './sync.service.js';

const bootstrapQuery = z
  .object({
    entityType: z.string().min(1).max(60).optional(),
    after: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(500),
  })
  .strict();
const pullQuery = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .strict();
const conflictsQuery = z
  .object({
    status: z.enum(['OPEN', 'RESOLVED', 'ALL']).default('OPEN'),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();
const idParams = z.object({ id: z.string().uuid() });
const resolveBody = z
  .object({
    resolution: z.enum(['SERVER', 'CLIENT', 'MERGED']),
    values: z.record(z.string(), z.unknown()).optional(),
    // The version of the live record the reviewer looked at (required to apply a change).
    currentVersion: z.number().int().min(1).optional(),
  })
  .strict()
  .refine((b) => b.resolution !== 'MERGED' || b.values, {
    message: 'values are required for a merged resolution',
    path: ['values'],
  });

/**
 * /api/v1/sync — the synchronisation engine (docs/SYNC_STRATEGY.md). Every endpoint needs a
 * signed-in member of an active school; status, bootstrap, push and pull also need this
 * device's registration (X-Device-Id), which must belong to the caller and not be revoked.
 * Conflict review works from any signed-in session.
 */
export function createSyncRoutes({ syncService, authenticate }) {
  const router = Router();
  router.use(authenticate, requireSchool);

  const device = handle(async (req, _res, next) => {
    req.device = await syncService.requireDevice(req.auth, req.get('x-device-id'));
    next();
  });

  router.get(
    '/status',
    device,
    handle(async (req, res) => sendOk(res, await syncService.status(req.auth, req.device))),
  );

  router.get(
    '/bootstrap',
    device,
    validate({ query: bootstrapQuery }),
    handle(async (req, res) =>
      sendOk(res, await syncService.bootstrap(req.auth, req.validated.query)),
    ),
  );

  router.post(
    '/push',
    device,
    validate({ body: pushSchema }),
    handle(async (req, res) =>
      sendOk(res, await syncService.push(req.auth, req.device.id, req.validated.body)),
    ),
  );

  router.get(
    '/pull',
    device,
    validate({ query: pullQuery }),
    handle(async (req, res) => sendOk(res, await syncService.pull(req.auth, req.validated.query))),
  );

  router.get(
    '/conflicts',
    validate({ query: conflictsQuery }),
    handle(async (req, res) =>
      sendOk(res, await syncService.listConflicts(req.auth, req.validated.query)),
    ),
  );

  router.post(
    '/conflicts/:id/resolve',
    validate({ params: idParams, body: resolveBody }),
    handle(async (req, res) =>
      sendOk(
        res,
        await syncService.resolveConflict(req.auth, req.validated.params.id, req.validated.body),
      ),
    ),
  );

  return router;
}
