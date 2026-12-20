// What a school's plan allows. Schools without a subscription are not restricted.
const MODULE_OF = Object.freeze({
  students: 'students',
  guardians: 'parents',
  portal: 'parents',
  teachers: 'teachers',
  staff: 'teachers',
  academics: 'academics',
  attendance: 'attendance',
  timetable: 'timetable',
  examinations: 'examinations',
  results: 'examinations',
  grading: 'examinations',
  finance: 'finance',
  payments: 'finance',
  expenses: 'finance',
  library: 'library',
  leave: 'human_resources',
  payroll: 'human_resources',
  inventory: 'inventory',
  assets: 'inventory',
  transport: 'transport',
  announcements: 'communication',
  notifications: 'communication',
  reports: 'reports',
  ai: 'ai_assistant',
  servers: 'local_server',
});

const day = (date) => date.toISOString().slice(0, 10);
const addDays = (date, n) => new Date(date.getTime() + n * 86_400_000);

export function stateOf(sub, graceDays, now = new Date()) {
  const today = day(now);
  if (today <= day(sub.endsOn)) return sub.cycle === 'TRIAL' ? 'TRIAL' : 'ACTIVE';
  return today <= day(addDays(sub.endsOn, graceDays)) ? 'GRACE' : 'EXPIRED';
}

/** `sub` includes its plan. Returns null when there is no subscription. */
export function entitlementOf(sub, now = new Date()) {
  if (!sub) return null;
  const { plan } = sub;
  return {
    plan: plan.code,
    planName: plan.name,
    cycle: sub.cycle,
    endsOn: day(sub.endsOn),
    graceEndsOn: day(addDays(sub.endsOn, plan.graceDays)),
    state: stateOf(sub, plan.graceDays, now),
    modules: plan.modules.filter((m) => !sub.disabledModules.includes(m)),
    offline: sub.offlineEnabled ?? plan.offlineEnabled,
    limits: {
      students: sub.studentLimit ?? plan.studentLimit,
      users: sub.userLimit ?? plan.userLimit,
      storageMb: sub.storageLimitMb ?? plan.storageLimitMb,
    },
  };
}

export const loadEntitlement = async (tx, schoolId) =>
  entitlementOf(
    await tx.schoolSubscription.findUnique({ where: { schoolId }, include: { plan: true } }),
  );

/** Drops permissions that belong to modules the plan does not include. */
export function allowedPermissions(codes, entitlement) {
  if (!entitlement) return codes;
  const open = new Set(entitlement.modules);
  return [...codes].filter((code) => {
    const module = MODULE_OF[code.split('.')[0]];
    return !module || open.has(module);
  });
}

// Still writable after expiry: signing in and out, and asking for help.
const ALWAYS_WRITABLE = ['auth', 'support', 'platform'];

/** The restriction, if any, that stops this request: `[code, message]`. */
export function blockedBy(entitlement, method, path) {
  if (!entitlement) return null;
  const area = path.replace(/^\/api\/v1\//, '').split(/[/?]/)[0];
  if (area === 'sync' && !entitlement.offline) {
    return ['OFFLINE_NOT_AVAILABLE', 'Working offline is not part of this school’s plan'];
  }
  const reading = ['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (entitlement.state === 'EXPIRED' && !reading && !ALWAYS_WRITABLE.includes(area)) {
    return [
      'SUBSCRIPTION_EXPIRED',
      'The subscription has expired. Records can be read and exported but not changed',
    ];
  }
  return null;
}
