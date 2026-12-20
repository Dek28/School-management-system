import {
  HeartHandshake,
  BarChart3,
  Sparkles,
  Server,
  BookOpen,
  Building2,
  Bus,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Library,
  Megaphone,
  Package,
  Settings,
  ShieldCheck,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  Wallet,
  Briefcase,
  ScrollText,
  RefreshCw,
} from 'lucide-react';

/**
 * The full navigation from the requirements.
 * An item is SHOWN only when it is implemented (`to` is set) AND the user holds its permission
 * (`permission`, any of `anyOf`). Planned modules stay here so the structure is defined once;
 * they appear automatically when `to` is set. `offline: true` marks the items that
 * still work in an offline session.
 */
export const SCHOOL_NAV = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    to: '/',
    permission: 'school.read',
    offline: true,
  },
  {
    key: 'students',
    label: 'Students',
    icon: GraduationCap,
    to: '/students',
    permission: 'students.read',
    offline: true,
  },
  {
    key: 'staff',
    label: 'Teachers and Staff',
    icon: UsersRound,
    to: '/staff',
    permission: 'staff.read',
  },
  {
    key: 'guardians',
    label: 'Parents and Guardians',
    icon: HeartHandshake,
    to: '/guardians',
    permission: 'guardians.read',
  },
  {
    key: 'academics',
    label: 'Academics',
    icon: BookOpen,
    to: '/academics',
    permission: 'academics.read',
    offline: true,
  },
  {
    key: 'attendance',
    label: 'Attendance',
    icon: ClipboardCheck,
    to: '/attendance',
    offline: true,
    anyOf: ['attendance.mark', 'attendance.review', 'attendance.correct', 'attendance.staff.read'],
  },
  {
    key: 'timetable',
    label: 'Timetable',
    icon: CalendarClock,
    to: '/timetable',
    permission: 'timetable.read',
    offline: true,
  },
  {
    key: 'calendar',
    label: 'Calendar',
    icon: CalendarDays,
    to: '/calendar',
    permission: 'school.read',
    offline: true,
  },
  {
    key: 'examinations',
    label: 'Examinations',
    icon: FileText,
    to: '/exams',
    anyOf: ['results.read', 'results.enter'],
    offline: true,
  },
  {
    key: 'results',
    label: 'Results',
    icon: FileText,
    to: '/results',
    anyOf: ['results.view.own'],
    unless: ['portal.view'],
  },
  {
    key: 'finance',
    label: 'Finance',
    icon: Wallet,
    to: '/finance',
    anyOf: [
      'finance.read',
      'payments.create',
      'expenses.record',
      'expenses.approve',
      'finance.reports.read',
    ],
    offline: true,
  },
  {
    key: 'fees',
    label: 'School fees',
    icon: Wallet,
    to: '/fees',
    anyOf: ['finance.view.own'],
    unless: ['portal.view'],
  },
  {
    key: 'portal',
    label: 'My portal',
    icon: UserRound,
    to: '/portal',
    permission: 'portal.view',
    // Office staff hold the permission only so they may invite parents and students.
    unless: ['students.read.all'],
  },
  { key: 'parents', label: 'Parents', icon: Users },
  {
    key: 'library',
    label: 'Library',
    icon: Library,
    to: '/library',
    permission: 'library.read',
    offline: true,
  },
  {
    key: 'hr',
    label: 'Human Resources',
    icon: Briefcase,
    to: '/hr',
    // Any member of staff: their own leave and payslips are inside.
    anyOf: [
      'staff.read',
      'leave.manage',
      'leave.approve',
      'payroll.read',
      'attendance.mark',
      'library.circulate',
      'students.read.all',
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory and assets',
    icon: Package,
    to: '/inventory',
    anyOf: ['inventory.read', 'assets.read'],
    offline: true,
  },
  {
    key: 'transport',
    label: 'Transport',
    icon: Bus,
    to: '/transport',
    permission: 'transport.read',
  },
  {
    key: 'communication',
    label: 'Communication',
    icon: Megaphone,
    to: '/communication',
    permission: 'announcements.read',
    offline: true,
  },
  {
    key: 'assistant',
    label: 'AI assistant',
    icon: Sparkles,
    to: '/assistant',
    permission: 'ai.use',
  },
  {
    key: 'local-server',
    label: 'School server',
    icon: Server,
    to: '/school-server',
    permission: 'servers.read',
    offline: false,
  },
  {
    key: 'reports',
    label: 'Reports',
    icon: BarChart3,
    to: '/reports',
    anyOf: [
      'students.read.all',
      'finance.reports.read',
      'payroll.read',
      'staff.read',
      'attendance.review',
      'library.manage',
      'inventory.read',
      'transport.read',
    ],
    offline: true,
  },
  {
    key: 'offline',
    label: 'Offline and sync',
    icon: RefreshCw,
    to: '/offline',
    offline: true,
  },
  {
    key: 'settings',
    label: 'Settings',
    icon: Settings,
    children: [
      {
        key: 'users',
        label: 'Users',
        icon: UserCog,
        to: '/settings/users',
        permission: 'users.read',
      },
      {
        key: 'roles',
        label: 'Roles and permissions',
        icon: ShieldCheck,
        to: '/settings/roles',
        permission: 'roles.read',
      },
      {
        key: 'account',
        label: 'Plan and school profile',
        icon: Building2,
        to: '/settings/account',
        permission: 'school.settings.manage',
      },
      {
        key: 'audit',
        label: 'Audit log',
        icon: ScrollText,
        to: '/settings/audit-log',
        permission: 'audit.read',
      },
    ],
  },
];

export const PLATFORM_NAV = [
  {
    key: 'pdash',
    label: 'Platform dashboard',
    icon: LayoutDashboard,
    to: '/platform',
    platform: 'platform.schools.read',
  },
  {
    key: 'schools',
    label: 'Schools',
    icon: Building2,
    to: '/platform/schools',
    platform: 'platform.schools.read',
  },
  {
    key: 'billing',
    label: 'Subscriptions',
    icon: ScrollText,
    to: '/platform/billing',
    platform: 'platform.schools.read',
  },
  {
    key: 'paudit',
    label: 'Platform audit log',
    icon: ScrollText,
    to: '/platform/audit-log',
    platform: 'platform.audit.read',
  },
];

function allowed(item, me) {
  // An offline session shows only what works from data saved on this device.
  if (me.offlineSession && !item.offline) return false;
  if (item.platform) return me.platformPermissions?.includes(item.platform);
  if (!me.activeSchool) return false;
  const perms = me.permissions ?? [];
  if (item.permission && !perms.includes(item.permission)) return false;
  if (item.anyOf && !item.anyOf.some((p) => perms.includes(p))) return false;
  if (item.unless?.some((p) => perms.includes(p))) return false;
  return true;
}

/** Visible navigation for the signed-in user: implemented + permitted; empty groups are dropped. */
export function visibleNav(me, tree = SCHOOL_NAV) {
  const out = [];
  for (const item of tree) {
    if (item.children) {
      const children = visibleNav(me, item.children);
      if (children.length) out.push({ ...item, children });
    } else if (item.to && allowed(item, me)) {
      out.push(item);
    }
  }
  return out;
}

/** Modules of the requirements that are not built yet (for honest "coming" notes). */
export const plannedModules = () => SCHOOL_NAV.filter((i) => !i.to && !i.children);

/** Flat list of visible links (global search, breadcrumbs). */
export function flatLinks(sections) {
  return sections.flatMap((s) =>
    s.children ? s.children.map((c) => ({ ...c, parent: s.label })) : [s],
  );
}
