// All functions take a transaction client from withTenant(); school-owned rows are visible only
// for the tenant set on that transaction. Only the columns callers need are selected.

const schoolSelect = {
  id: true,
  code: true,
  name: true,
  type: true,
  email: true,
  phone: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  region: true,
  country: true,
  timezone: true,
  defaultLanguage: true,
  defaultCurrency: true,
  status: true,
  registeredAt: true,
  activatedAt: true,
  suspendedAt: true,
  suspensionReason: true,
  version: true,
};

export const schoolRepository = {
  createSchool: (tx, data) => tx.school.create({ data, select: schoolSelect }),

  findSchool: (tx, id) => tx.school.findUnique({ where: { id }, select: schoolSelect }),

  /** Optimistic status update: only succeeds if the row still has `fromStatuses` and `version`. */
  updateSchoolStatus: (tx, id, { fromStatuses, version, data }) =>
    tx.school.updateMany({ where: { id, version, status: { in: fromStatuses } }, data }),

  createSettings: (tx, data) => tx.schoolSettings.create({ data }),
  createBranding: (tx, data) => tx.schoolBranding.create({ data }),
  createBranch: (tx, data) => tx.schoolBranch.create({ data }),
  createModules: (tx, rows) => tx.schoolModule.createMany({ data: rows }),

  findBranding: (tx, schoolId) => tx.schoolBranding.findUnique({ where: { schoolId } }),
  updateBranding: (tx, schoolId, version, data) =>
    tx.schoolBranding.updateMany({ where: { schoolId, version }, data }),

  upsertModule: (tx, schoolId, moduleKey, enabled, updatedById) =>
    tx.schoolModule.upsert({
      where: { schoolId_moduleKey: { schoolId, moduleKey } },
      create: { schoolId, moduleKey, enabled, updatedById },
      update: { enabled, updatedById },
    }),

  findMainBranch: (tx, schoolId) =>
    tx.schoolBranch.findFirst({ where: { schoolId, isMain: true, archivedAt: null } }),

  /** Users are platform-level (one identity across schools); e-mail is stored lower-case. */
  findOrCreateUser: (tx, { email, fullName }) =>
    tx.user.upsert({
      where: { email },
      create: { email, fullName },
      update: {},
      select: { id: true, email: true, fullName: true, status: true },
    }),

  findMembership: (tx, schoolId, userId) =>
    tx.schoolMembership.findUnique({ where: { schoolId_userId: { schoolId, userId } } }),

  createMembership: (tx, data) => tx.schoolMembership.create({ data }),

  overview: (tx, schoolId) =>
    tx.school.findUnique({
      where: { id: schoolId },
      select: {
        ...schoolSelect,
        settings: {
          select: {
            dateFormat: true,
            timeFormat: true,
            weekStartsOn: true,
            offlineGrantDays: true,
            version: true,
          },
        },
        branding: {
          select: {
            displayName: true,
            logoUrl: true,
            primaryColor: true,
            sidebarColor: true,
            version: true,
          },
        },
        branches: {
          where: { archivedAt: null },
          select: { id: true, code: true, name: true, isMain: true },
        },
        modules: { select: { moduleKey: true, enabled: true }, orderBy: { moduleKey: 'asc' } },
        memberships: {
          select: { status: true, user: { select: { id: true, email: true, fullName: true } } },
        },
      },
    }),
};
