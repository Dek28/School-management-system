import { Router } from 'express';
import { z } from 'zod';
import { requirePlatformPermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { auditPlatform } from '../audit/audit.service.js';
import { startTrial } from '../subscriptions/plans.js';
import { administratorOnboarding as onboardingHook } from './onboarding.js';

const idParams = z.object({ id: z.string().uuid() });
const listQuery = z
  .object({
    status: z.enum(['PENDING_SETUP', 'ACTIVE', 'SUSPENDED']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

/**
 * Platform view of a school: configuration only. The member list is school data, so the platform
 * sees just a count (platform administrators get no automatic access to school records).
 */
function platformView(overview) {
  const { memberships, ...rest } = overview;
  return { ...rest, membershipCount: memberships.length };
}

/** /api/v1/platform/schools — Platform Super Administrators only. */
export function createPlatformSchoolRoutes({ prisma, schoolService, authService, authenticate }) {
  const router = Router();
  router.use(authenticate);
  const read = requirePlatformPermission('platform.schools.read');
  const manage = requirePlatformPermission('platform.schools.manage');

  async function flush(outbox, schoolName) {
    for (const m of outbox) await authService.sendInvitationEmail({ ...m, schoolName });
  }

  router.get(
    '/',
    read,
    validate({ query: listQuery }),
    handle(async (req, res) => {
      const { status, page, pageSize } = req.validated.query;
      const where = status ? { status } : {};
      const [total, items] = await Promise.all([
        prisma.school.count({ where }),
        prisma.school.findMany({
          where,
          select: {
            id: true,
            code: true,
            name: true,
            type: true,
            status: true,
            registeredAt: true,
          },
          orderBy: { registeredAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      sendOk(res, items, { meta: { page, pageSize, total } });
    }),
  );

  router.post(
    '/',
    manage,
    handle(async (req, res) => {
      const outbox = [];
      const overview = await schoolService.registerSchool(req.body, {
        actorUserId: req.auth.userId,
        onAdministratorAdded: onboardingHook(outbox),
      });
      await auditPlatform(prisma, {
        action: 'school.registered',
        entityType: 'school',
        entityId: overview.id,
        schoolId: overview.id,
        after: { code: overview.code, name: overview.name },
        ...req.audit,
      });
      await startTrial(prisma, overview.id);
      await flush(outbox, overview.name);
      sendOk(res, platformView(overview), { status: 201 });
    }),
  );

  router.get(
    '/:id',
    read,
    validate({ params: idParams }),
    handle(async (req, res) => {
      sendOk(res, platformView(await schoolService.getOverview(req.validated.params.id)));
    }),
  );

  router.post(
    '/:id/activate',
    manage,
    validate({ params: idParams }),
    handle(async (req, res) => {
      const { id } = req.validated.params;
      const school = await schoolService.activateSchool(id, { actorUserId: req.auth.userId });
      await auditPlatform(prisma, {
        action: 'school.activated',
        entityType: 'school',
        entityId: id,
        schoolId: id,
        ...req.audit,
      });
      sendOk(res, school);
    }),
  );

  router.post(
    '/:id/suspend',
    manage,
    validate({ params: idParams }),
    handle(async (req, res) => {
      const { id } = req.validated.params;
      const school = await schoolService.suspendSchool(id, req.body, {
        actorUserId: req.auth.userId,
      });
      await auditPlatform(prisma, {
        action: 'school.suspended',
        entityType: 'school',
        entityId: id,
        schoolId: id,
        metadata: { reason: school.suspensionReason },
        ...req.audit,
      });
      sendOk(res, school);
    }),
  );

  router.post(
    '/:id/administrators',
    manage,
    validate({ params: idParams }),
    handle(async (req, res) => {
      const { id } = req.validated.params;
      const outbox = [];
      const result = await schoolService.assignAdministrator(id, req.body, {
        actorUserId: req.auth.userId,
        onAdministratorAdded: onboardingHook(outbox),
      });
      const school = await prisma.school.findUnique({ where: { id }, select: { name: true } });
      await auditPlatform(prisma, {
        action: 'school.administrator.assigned',
        entityType: 'membership',
        entityId: result.membership.id,
        schoolId: id,
        after: { email: result.user.email, created: result.created },
        ...req.audit,
      });
      await flush(outbox, school.name);
      sendOk(
        res,
        { membershipId: result.membership.id, email: result.user.email, invited: result.created },
        { status: result.created ? 201 : 200 },
      );
    }),
  );

  return router;
}
