// Dashboard aggregates. Only data that exists is reported: modules that are not built yet return
// nothing (the UI hides their widgets instead of inventing numbers). Every school query runs in
// req.tenant(), so RLS confines it to the active school.

const DAYS = 14;
const n = (v) => Number(v ?? 0);

/** Last `days` calendar days (oldest first) as YYYY-MM-DD in the given time zone. */
export function dayKeys(days, timeZone, now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const keys = [];
  for (let i = days - 1; i >= 0; i -= 1)
    keys.push(fmt.format(new Date(now.getTime() - i * 86_400_000)));
  return [...new Set(keys)];
}

function fillDays(rows, keys) {
  const map = new Map(rows.map((r) => [r.day, n(r.count)]));
  return keys.map((day) => ({ day, count: map.get(day) ?? 0 }));
}

export function createDashboardService({ prisma }) {
  return {
    /** School dashboard; each block is included only if the caller holds its permission. */
    async school(req) {
      const { schoolId, permissions } = req.auth;
      const can = (p) => permissions.has(p);
      return req.tenant(async (tx) => {
        const school = await tx.school.findUnique({
          where: { id: schoolId },
          select: {
            id: true,
            code: true,
            name: true,
            type: true,
            city: true,
            country: true,
            timezone: true,
            defaultCurrency: true,
            activatedAt: true,
            branches: { where: { archivedAt: null }, select: { id: true } },
            modules: { where: { enabled: true }, select: { moduleKey: true } },
          },
        });
        const out = {
          school: {
            ...school,
            branchCount: school.branches.length,
            enabledModules: school.modules.map((m) => m.moduleKey).sort(),
            branches: undefined,
            modules: undefined,
          },
        };

        if (can('users.read')) {
          const byStatus = await tx.schoolMembership.groupBy({
            by: ['status'],
            where: { schoolId },
            _count: { _all: true },
          });
          const roles = await tx.role.findMany({
            where: { schoolId, archivedAt: null },
            select: {
              key: true,
              name: true,
              isSystem: true,
              _count: { select: { userRoles: { where: { membership: { status: 'ACTIVE' } } } } },
            },
            orderBy: { name: 'asc' },
          });
          const status = { ACTIVE: 0, INVITED: 0, SUSPENDED: 0 };
          for (const r of byStatus) status[r.status] = r._count._all;
          out.users = {
            total: status.ACTIVE + status.INVITED + status.SUSPENDED,
            byStatus: status,
            byRole: roles
              .map((r) => ({ key: r.key, name: r.name, count: r._count.userRoles }))
              .filter((r) => r.count > 0)
              .sort((a, b) => b.count - a.count),
            customRoles: roles.filter((r) => !r.isSystem).length,
          };
        }

        if (can('audit.read')) {
          const keys = dayKeys(DAYS, school.timezone);
          const rows = await tx.$queryRaw`
            SELECT to_char(occurred_at AT TIME ZONE ${school.timezone}, 'YYYY-MM-DD') AS day,
                   count(*)::int AS count
            FROM audit_logs
            WHERE school_id = ${schoolId}::uuid
              AND occurred_at >= now() - make_interval(days => ${DAYS}::int)
            GROUP BY 1`;
          const recent = await tx.auditLog.findMany({
            where: { schoolId },
            select: { id: true, action: true, entityType: true, userId: true, occurredAt: true },
            orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
            take: 8,
          });
          const actorIds = [...new Set(recent.map((r) => r.userId).filter(Boolean))];
          const actors = await tx.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, fullName: true },
          });
          const names = new Map(actors.map((a) => [a.id, a.fullName]));
          out.activity = {
            perDay: fillDays(rows, keys),
            recent: recent.map((r) => ({ ...r, actorName: names.get(r.userId) ?? null })),
          };
        }
        return out;
      });
    },

    /** Platform dashboard: registry-level numbers only, never school records. */
    async platform(req) {
      const canAudit = req.auth.platformPermissions.has('platform.audit.read');
      const [byStatus, totalUsers, months, recent] = await Promise.all([
        prisma.school.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.user.count(),
        prisma.$queryRaw`
          SELECT to_char(date_trunc('month', registered_at), 'YYYY-MM') AS month, count(*)::int AS count
          FROM schools
          WHERE registered_at >= date_trunc('month', now()) - interval '11 months'
          GROUP BY 1`,
        prisma.school.findMany({
          select: { id: true, code: true, name: true, status: true, registeredAt: true },
          orderBy: { registeredAt: 'desc' },
          take: 6,
        }),
      ]);
      const status = { PENDING_SETUP: 0, ACTIVE: 0, SUSPENDED: 0 };
      for (const r of byStatus) status[r.status] = r._count._all;

      const monthKeys = [];
      const now = new Date();
      for (let i = 11; i >= 0; i -= 1) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        monthKeys.push(d.toISOString().slice(0, 7));
      }
      const monthMap = new Map(months.map((m) => [m.month, n(m.count)]));

      const out = {
        schools: {
          total: status.PENDING_SETUP + status.ACTIVE + status.SUSPENDED,
          byStatus: status,
        },
        users: { total: totalUsers },
        registrations: monthKeys.map((month) => ({ month, count: monthMap.get(month) ?? 0 })),
        recentSchools: recent,
      };

      if (canAudit) {
        const keys = dayKeys(DAYS, 'UTC');
        const rows = await prisma.$queryRaw`
          SELECT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS count
          FROM platform_audit_logs
          WHERE occurred_at >= now() - make_interval(days => ${DAYS}::int)
          GROUP BY 1`;
        const failed = await prisma.platformAuditLog.count({
          where: {
            action: 'auth.login.failed',
            occurredAt: { gte: new Date(Date.now() - 86_400_000) },
          },
        });
        out.activity = { perDay: fillDays(rows, keys), failedLogins24h: failed };
      }
      return out;
    },
  };
}
