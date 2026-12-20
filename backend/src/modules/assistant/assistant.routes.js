import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { auditSchool } from '../audit/audit.service.js';
import { attentionOf } from './attention.js';
import { createAssistantService } from './assistant.service.js';

// Only the two plain roles are accepted from the browser: it can never supply system text or
// tool results, and it cannot make up what the assistant "said" using tools.
const askBody = z
  .object({
    messages: z
      .array(
        z
          .object({
            role: z.enum(['user', 'assistant']),
            text: z.string().trim().min(1).max(2000),
          })
          .strict(),
      )
      .min(1)
      .max(12),
  })
  .strict()
  .refine((b) => b.messages.at(-1)?.role === 'user', {
    message: 'The last message must be from the user',
    path: ['messages'],
  })
  .refine((b) => b.messages.reduce((n, m) => n + (m.text?.length ?? 0), 0) <= 8000, {
    message: 'The conversation is too long',
    path: ['messages'],
  });

const settingsBody = z
  .object({
    version: z.number().int().min(1),
    enabled: z.boolean().optional(),
    dailyLimit: z.number().int().min(1).max(5000).optional(),
  })
  .strict();

/** /api/v1/ai — read-only assistant. */
export function createAssistantRoutes({ env, provider, logger, authenticate }) {
  const service = createAssistantService({ provider, logger });
  const router = Router();
  const use = [authenticate, requirePermission('ai.use')];
  const manage = [authenticate, requirePermission('ai.settings.manage')];
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  router.get(
    '/status',
    ...use,
    handle(async (req, res) => sendOk(res, await service.status(req))),
  );

  router.get(
    '/attention',
    ...use,
    handle(async (req, res) => sendOk(res, await attentionOf(req))),
  );

  router.post(
    '/ask',
    createRateLimiter({ windowMs: 60_000, max: env.AI_RATE_LIMIT_MAX }),
    ...use,
    validate({ body: askBody }),
    handle(async (req, res) => sendOk(res, await service.ask(req, req.validated.body.messages))),
  );

  router.get(
    '/settings',
    ...manage,
    handle(async (req, res) =>
      sendOk(res, await req.tenant((tx) => service.settingsOf(tx, req.auth.schoolId))),
    ),
  );

  router.patch(
    '/settings',
    ...manage,
    validate({ body: settingsBody }),
    handle(async (req, res) => {
      const { version, ...changes } = req.validated.body;
      const row = await req.tenant(async (tx) => {
        await service.settingsOf(tx, req.auth.schoolId);
        const { count } = await tx.aiSettings.updateMany({
          where: { schoolId: req.auth.schoolId, version },
          data: { ...changes, updatedById: req.auth.userId, version: { increment: 1 } },
        });
        if (count !== 1) {
          throw new ApiError(
            409,
            'VERSION_CONFLICT',
            'Changed by someone else; reload and try again',
          );
        }
        await auditSchool(tx, req.auth.schoolId, {
          actorUserId: req.auth.userId,
          action: 'ai.settings.updated',
          entityType: 'ai',
          entityId: req.auth.schoolId,
          after: changes,
          ...req.audit,
        });
        return tx.aiSettings.findUnique({ where: { schoolId: req.auth.schoolId } });
      });
      sendOk(res, row);
    }),
  );

  return router;
}
