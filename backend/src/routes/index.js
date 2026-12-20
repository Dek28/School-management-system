import { Router } from 'express';
import { createHealthRoutes } from '../modules/health/health.routes.js';
import { createAuthService } from '../modules/auth/auth.service.js';
import { createAuthRoutes } from '../modules/auth/auth.routes.js';
import { createAuthenticate } from '../middleware/auth.js';
import { createUsersService } from '../modules/users/users.service.js';
import { createUsersRoutes } from '../modules/users/users.routes.js';
import { createRolesService } from '../modules/roles/roles.service.js';
import { createRolesRoutes } from '../modules/roles/roles.routes.js';
import { createAuditRoutes } from '../modules/audit/audit.routes.js';
import { createSchoolService } from '../modules/schools/school.service.js';
import { createPlatformSchoolRoutes } from '../modules/schools/platformSchools.routes.js';
import { createDashboardRoutes } from '../modules/dashboard/dashboard.routes.js';
import { createDeviceRoutes } from '../modules/devices/devices.routes.js';
import { createSyncService } from '../modules/sync/sync.service.js';
import { createSyncRoutes } from '../modules/sync/sync.routes.js';
import { createAcademicsRoutes } from '../modules/academics/academics.routes.js';
import { createAcademicsService } from '../modules/academics/academics.service.js';
import { createAttendanceRoutes } from '../modules/attendance/attendance.routes.js';
import { createAttendanceService } from '../modules/attendance/attendance.service.js';
import { createExamsRoutes } from '../modules/exams/exams.routes.js';
import { createExamsService } from '../modules/exams/exams.service.js';
import { createFinanceReports } from '../modules/finance/finance.reports.js';
import { createFinanceRoutes } from '../modules/finance/finance.routes.js';
import { createFinanceService } from '../modules/finance/finance.service.js';
import { createTimetableRoutes } from '../modules/timetable/timetable.routes.js';
import { createTimetableService } from '../modules/timetable/timetable.service.js';
import { createCalendarRoutes } from '../modules/timetable/calendar.routes.js';
import { createStaffRoutes } from '../modules/staff/staff.routes.js';
import { createStaffService } from '../modules/staff/staff.service.js';
import { createGuardianRoutes } from '../modules/guardians/guardians.routes.js';
import { createGuardiansService } from '../modules/guardians/guardians.service.js';
import { createStudentAccountRoutes, createStudentAccounts } from '../modules/portal/accounts.js';
import { createCommunicationRoutes } from '../modules/communication/communication.routes.js';
import { createAssetRoutes } from '../modules/assets/assets.routes.js';
import { createInventoryRoutes } from '../modules/inventory/inventory.routes.js';
import { createTransportRoutes } from '../modules/transport/transport.routes.js';
import { createReportRoutes } from '../modules/reports/reports.routes.js';
import { createHrRoutes } from '../modules/hr/hr.routes.js';
import { createPayrollRoutes } from '../modules/payroll/payroll.routes.js';
import { createLibraryRoutes } from '../modules/library/library.routes.js';
import { createPlatformBillingRoutes } from '../modules/subscriptions/platform.routes.js';
import { createSchoolAccountRoutes } from '../modules/subscriptions/school.routes.js';
import { createAssistantRoutes } from '../modules/assistant/assistant.routes.js';
import { createCloudService } from '../modules/localserver/cloud.service.js';
import {
  createLocalServerAdminRoutes,
  createServerStatusRoutes,
  createServerSyncRoutes,
} from '../modules/localserver/localserver.routes.js';
import { enqueue } from '../modules/localserver/outbox.js';
import { createProvider } from '../modules/assistant/providers.js';
import { createPortalRoutes } from '../modules/portal/portal.routes.js';
import { createPortalService } from '../modules/portal/portal.service.js';
import { createStudentRoutes } from '../modules/students/students.routes.js';
import { createStudentsService } from '../modules/students/students.service.js';
import { createImportService } from '../modules/students/import.service.js';

/** Mounts every module under /api/v1. other modules add their module routers here. */
export function createApiRouter({ env, prisma, logger, mailer, aiProvider }) {
  const router = Router();
  router.use(
    '/health',
    createHealthRoutes({ prisma, logger, timeoutMs: env.READINESS_TIMEOUT_MS }),
  );

  const authService = createAuthService({ prisma, env, mailer });
  const authenticate = createAuthenticate({ authService, prisma });

  router.use('/auth', createAuthRoutes({ env, authService, authenticate }));
  const usersService = createUsersService({ authService });
  router.use('/users', createUsersRoutes({ usersService, authenticate }));

  const { roles, permissions } = createRolesRoutes({
    rolesService: createRolesService(),
    authenticate,
  });
  router.use('/roles', roles);
  router.use('/permissions', permissions);

  const audit = createAuditRoutes({ prisma, authenticate });
  router.use('/audit-logs', audit.school);
  router.use('/platform/audit-logs', audit.platform);
  router.use(
    '/platform/schools',
    createPlatformSchoolRoutes({
      prisma,
      schoolService: createSchoolService({ prisma }),
      authService,
      authenticate,
    }),
  );

  const dashboards = createDashboardRoutes({ prisma, authenticate });
  router.use('/dashboard', dashboards.school);
  router.use('/platform/dashboard', dashboards.platform);
  router.use('/school', dashboards.profile);
  const account = createSchoolAccountRoutes({ prisma, authenticate });
  router.use('/school', account.school);
  router.use('/subscription', account.subscription);
  router.use('/support', account.support);
  router.use('/platform', createPlatformBillingRoutes({ prisma, authenticate }));
  router.use(
    '/academics',
    createAcademicsRoutes({ academicsService: createAcademicsService(), authenticate }),
  );
  router.use(
    '/students',
    createStudentRoutes({
      studentsService: createStudentsService({ prisma }),
      importService: createImportService({ prisma }),
      authenticate,
    }),
  );
  router.use(
    '/attendance',
    createAttendanceRoutes({
      attendanceService: createAttendanceService({ mailer }),
      authenticate,
    }),
  );
  router.use(
    '/timetable',
    createTimetableRoutes({ timetableService: createTimetableService(), authenticate }),
  );
  router.use('/calendar', createCalendarRoutes({ authenticate }));
  router.use('/inventory', createInventoryRoutes({ authenticate }));
  router.use('/assets', createAssetRoutes({ authenticate }));
  router.use('/transport', createTransportRoutes({ authenticate }));
  router.use('/reports', createReportRoutes({ authenticate }));
  router.use(
    '/ai',
    createAssistantRoutes({
      env,
      provider: aiProvider === undefined ? createProvider(env) : aiProvider,
      logger,
      authenticate,
    }),
  );
  router.use('/hr', createHrRoutes({ authenticate }));
  router.use('/payroll', createPayrollRoutes({ authenticate }));
  router.use('/library', createLibraryRoutes({ authenticate }));
  router.use('/communication', createCommunicationRoutes({ authenticate }));
  router.use('/exams', createExamsRoutes({ examsService: createExamsService(), authenticate }));
  router.use(
    '/finance',
    createFinanceRoutes({
      financeService: createFinanceService(),
      reports: createFinanceReports(),
      authenticate,
    }),
  );
  router.use(
    '/students',
    createStudentAccountRoutes({
      accounts: createStudentAccounts({ usersService }),
      authenticate,
    }),
  );
  router.use('/portal', createPortalRoutes({ portalService: createPortalService(), authenticate }));
  router.use(
    '/staff',
    createStaffRoutes({ staffService: createStaffService({ usersService }), authenticate }),
  );
  router.use(
    '/guardians',
    createGuardianRoutes({
      guardiansService: createGuardiansService({ usersService }),
      authenticate,
    }),
  );
  router.use('/sync/devices', createDeviceRoutes({ env, authenticate }));
  // On a school server every operation it accepts is also queued for the cloud, in the same
  // transaction (docs/LOCAL_SERVER_GUIDE.md). In the cloud nothing is queued.
  const syncService = createSyncService({
    prisma,
    logger,
    onApplied: env.DEPLOYMENT_MODE === 'local' ? enqueue : null,
  });
  router.use('/sync', createSyncRoutes({ syncService, authenticate }));
  router.use('/server', createServerStatusRoutes({ env, authenticate }));
  if (env.DEPLOYMENT_MODE === 'cloud') {
    const cloud = createCloudService({ prisma, authService, syncService, logger });
    router.use('/local-servers', createLocalServerAdminRoutes({ cloud, authenticate }));
    router.use('/server-sync', createServerSyncRoutes({ cloud, env }));
  }
  return router;
}
