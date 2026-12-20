import { Router } from 'express';
import { requirePermission, requirePlatformPermission } from '../../middleware/auth.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { createDashboardService } from './dashboard.service.js';

/** GET /api/v1/dashboard, GET /api/v1/platform/dashboard, GET /api/v1/school */
export function createDashboardRoutes({ prisma, authenticate }) {
  const service = createDashboardService({ prisma });

  const school = Router();
  school.get(
    '/',
    authenticate,
    requirePermission('school.read'),
    handle(async (req, res) => sendOk(res, await service.school(req))),
  );

  const platform = Router();
  platform.get(
    '/',
    authenticate,
    requirePlatformPermission('platform.schools.read'),
    handle(async (req, res) => sendOk(res, await service.platform(req))),
  );

  // Shell data for the active school: name, logo, colours, enabled modules.
  const profile = Router();
  profile.get(
    '/',
    authenticate,
    requirePermission('school.read'),
    handle(async (req, res) => {
      const data = await req.tenant((tx) =>
        tx.school.findUnique({
          where: { id: req.auth.schoolId },
          select: {
            id: true,
            code: true,
            name: true,
            timezone: true,
            defaultLanguage: true,
            defaultCurrency: true,
            branding: {
              select: { displayName: true, logoUrl: true, primaryColor: true, sidebarColor: true },
            },
            modules: { where: { enabled: true }, select: { moduleKey: true } },
          },
        }),
      );
      sendOk(res, { ...data, modules: data.modules.map((m) => m.moduleKey).sort() });
    }),
  );

  return { school, platform, profile };
}
