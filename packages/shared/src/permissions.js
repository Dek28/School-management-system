// Permission catalogue and system role templates.
// Codes are stable identifiers (`resource.action`). The backend syncs this catalogue into the
// `permissions` table and re-applies templates to every school's system roles; the frontend uses
// it only to decide what to SHOW. The API checks every request itself.

/** @type {Record<string, { description: string, scope: 'SCHOOL' | 'PLATFORM' }>} */
export const PERMISSIONS = Object.freeze({
  // School profile and administration
  'school.read': { scope: 'SCHOOL', description: 'View the school profile' },
  'school.settings.manage': {
    scope: 'SCHOOL',
    description: 'Change school settings, branding and modules',
  },
  'users.read': { scope: 'SCHOOL', description: 'View school users' },
  'users.manage': { scope: 'SCHOOL', description: 'Invite, update and suspend school users' },
  'roles.read': { scope: 'SCHOOL', description: 'View roles and their permissions' },
  'roles.manage': { scope: 'SCHOOL', description: 'Create and change custom roles' },
  'audit.read': { scope: 'SCHOOL', description: 'View the school audit log' },
  'reports.export': { scope: 'SCHOOL', description: 'Export data and reports' },
  'sync.conflicts.manage': {
    scope: 'SCHOOL',
    description: 'Review and resolve synchronisation conflicts of any user',
  },
  // Academic structure
  'academics.read': {
    scope: 'SCHOOL',
    description: 'View academic years, terms, grade levels, classes, subjects and assignments',
  },
  'academics.manage': {
    scope: 'SCHOOL',
    description: 'Change terms, grade levels, classes, sections, subjects and teacher assignments',
  },
  'academics.years.manage': {
    scope: 'SCHOOL',
    description: 'Create, activate, close and roll over academic years',
  },
  // Students and staff
  'students.create': { scope: 'SCHOOL', description: 'Register students' },
  'students.read': { scope: 'SCHOOL', description: 'View students' },
  'students.update': { scope: 'SCHOOL', description: 'Update students' },
  'students.archive': { scope: 'SCHOOL', description: 'Archive students' },
  'students.contacts.read': {
    scope: 'SCHOOL',
    description: 'View student addresses, phone numbers, guardians and emergency contacts',
  },
  'students.enroll': {
    scope: 'SCHOOL',
    description: 'Enrol, promote, repeat, transfer and withdraw students',
  },
  'students.documents': {
    scope: 'SCHOOL',
    description: 'View and upload student photographs and supporting documents',
  },
  'students.import': { scope: 'SCHOOL', description: 'Import students from Excel' },
  'students.export': { scope: 'SCHOOL', description: 'Export students and class lists to Excel' },
  'students.read.all': {
    scope: 'SCHOOL',
    description:
      'View every student of the school (without it, "View students" is limited to your own classes or children)',
  },
  // Teachers, staff and guardians. The teachers.* codes of the first catalogue are
  // superseded by staff.* and no longer granted to any system role.
  'teachers.create': { scope: 'SCHOOL', description: 'Superseded by staff.create' },
  'teachers.read': { scope: 'SCHOOL', description: 'Superseded by staff.read' },
  'teachers.update': { scope: 'SCHOOL', description: 'Superseded by staff.update' },
  'staff.create': {
    scope: 'SCHOOL',
    description: 'Register teachers and staff, manage departments',
  },
  'staff.read': { scope: 'SCHOOL', description: 'View teachers and staff' },
  'staff.update': {
    scope: 'SCHOOL',
    description: 'Update teachers and staff, qualifications and employment records',
  },
  'staff.archive': { scope: 'SCHOOL', description: 'Archive teachers and staff' },
  'staff.contacts.read': {
    scope: 'SCHOOL',
    description: 'View staff addresses, phone numbers and emergency contacts',
  },
  'staff.documents': {
    scope: 'SCHOOL',
    description: 'View and upload staff photographs and documents',
  },
  'staff.accounts': { scope: 'SCHOOL', description: 'Link staff to user accounts and invite them' },
  'guardians.read': {
    scope: 'SCHOOL',
    description: 'View parents and guardians and their linked children',
  },
  'guardians.manage': {
    scope: 'SCHOOL',
    description: 'Register and update parents and guardians, link them to students',
  },
  'guardians.verify': {
    scope: 'SCHOOL',
    description: 'Verify the relationship between a guardian and a student',
  },
  'guardians.invite': {
    scope: 'SCHOOL',
    description: 'Invite parents and guardians to create an account',
  },
  // Attendance
  'attendance.mark': { scope: 'SCHOOL', description: 'Mark attendance' },
  'attendance.review': { scope: 'SCHOOL', description: 'Review attendance' },
  'attendance.correct': { scope: 'SCHOOL', description: 'Correct attendance records' },
  'attendance.staff.read': { scope: 'SCHOOL', description: 'View staff attendance' },
  'attendance.staff.manage': { scope: 'SCHOOL', description: 'Record staff attendance' },
  // Timetable and school calendar
  'timetable.read': {
    scope: 'SCHOOL',
    description:
      'View timetables (without "View academics", limited to the classes of your own children)',
  },
  'timetable.manage': {
    scope: 'SCHOOL',
    description: 'Set working days and periods, schedule lessons and substitutions',
  },
  'calendar.manage': { scope: 'SCHOOL', description: 'Add and change school calendar events' },
  // Examinations and results
  'grading.manage': {
    scope: 'SCHOOL',
    description: 'Set grade ranges, pass marks, rounding, ranking and promotion rules',
  },
  'results.read': {
    scope: 'SCHOOL',
    description: 'View results, class sheets and report cards of every student',
  },
  'results.view.own': {
    scope: 'SCHOOL',
    description: 'View the published results of your own children',
  },
  'examinations.create': { scope: 'SCHOOL', description: 'Create examinations' },
  'results.enter': { scope: 'SCHOOL', description: 'Enter marks' },
  'results.submit': { scope: 'SCHOOL', description: 'Submit marks for review' },
  'results.review': { scope: 'SCHOOL', description: 'Review submitted marks' },
  'results.approve': { scope: 'SCHOOL', description: 'Approve results' },
  'results.publish': { scope: 'SCHOOL', description: 'Publish results' },
  // Finance
  'finance.read': {
    scope: 'SCHOOL',
    description: 'View invoices, payments and balances of every student',
  },
  'finance.manage': {
    scope: 'SCHOOL',
    description: 'Set fees, raise invoices, give discounts and confirm offline payments',
  },
  'leave.manage': { scope: 'SCHOOL', description: 'Set up leave and record it for staff' },
  'leave.approve': { scope: 'SCHOOL', description: 'Approve or refuse leave requests' },
  'payroll.read': { scope: 'SCHOOL', description: 'See salaries, payrolls and payslips' },
  'payroll.prepare': { scope: 'SCHOOL', description: 'Set salaries and calculate payroll' },
  'payroll.approve': { scope: 'SCHOOL', description: 'Approve and finalise payroll' },
  'payroll.pay': { scope: 'SCHOOL', description: 'Record salary payments' },
  'inventory.read': { scope: 'SCHOOL', description: 'See stock, suppliers and movements' },
  'inventory.manage': { scope: 'SCHOOL', description: 'Keep items and record receipts and issues' },
  'inventory.adjust': { scope: 'SCHOOL', description: 'Correct stock and settle held entries' },
  'assets.read': { scope: 'SCHOOL', description: 'See the asset register' },
  'assets.manage': { scope: 'SCHOOL', description: 'Register, move and maintain assets' },
  'assets.dispose': { scope: 'SCHOOL', description: 'Dispose of assets' },
  'transport.read': { scope: 'SCHOOL', description: 'See vehicles, routes and assignments' },
  'transport.manage': { scope: 'SCHOOL', description: 'Run vehicles, routes and assignments' },
  'library.read': { scope: 'SCHOOL', description: 'Search the library catalogue' },
  'library.manage': {
    scope: 'SCHOOL',
    description: 'Maintain the catalogue, copies and library rules',
  },
  'library.circulate': { scope: 'SCHOOL', description: 'Lend, return, reserve and record fines' },
  'announcements.read': { scope: 'SCHOOL', description: 'Read announcements meant for you' },
  'announcements.class': { scope: 'SCHOOL', description: 'Announce to the classes you teach' },
  'announcements.manage': { scope: 'SCHOOL', description: 'Announce to any audience' },
  'notifications.manage': {
    scope: 'SCHOOL',
    description: 'Edit message templates, send reminders and see delivery status',
  },
  'portal.view': {
    scope: 'SCHOOL',
    description: 'Use the student or parent portal (own record or verified children only)',
  },
  'students.accounts': {
    scope: 'SCHOOL',
    description: 'Link students to their own login and invite them',
  },
  'finance.view.own': {
    scope: 'SCHOOL',
    description: 'View the fees and payments of your own children',
  },
  'expenses.record': { scope: 'SCHOOL', description: 'Record expenses' },
  'expenses.approve': { scope: 'SCHOOL', description: 'Approve, reject and void expenses' },
  'payments.create': { scope: 'SCHOOL', description: 'Record payments' },
  'payments.reverse': { scope: 'SCHOOL', description: 'Reverse and refund payments' },
  'finance.reports.read': { scope: 'SCHOOL', description: 'View financial reports' },
  // Platform (never grantable through school roles)
  'platform.schools.read': { scope: 'PLATFORM', description: 'View registered schools' },
  'platform.schools.manage': {
    scope: 'PLATFORM',
    description: 'Register, activate and suspend schools',
  },
  'ai.use': {
    scope: 'SCHOOL',
    description: 'Use the AI assistant (read-only; limited to what the user may already see)',
  },
  'ai.settings.manage': { scope: 'SCHOOL', description: 'Switch the AI assistant on or off' },
  'servers.read': { scope: 'SCHOOL', description: 'See the school local servers and their status' },
  'servers.manage': {
    scope: 'SCHOOL',
    description: 'Register and remove school local servers',
  },
  'platform.audit.read': { scope: 'PLATFORM', description: 'View the platform audit log' },
});

export const SCHOOL_PERMISSIONS = Object.freeze(
  Object.keys(PERMISSIONS).filter((code) => PERMISSIONS[code].scope === 'SCHOOL'),
);
export const PLATFORM_PERMISSIONS = Object.freeze(
  Object.keys(PERMISSIONS).filter((code) => PERMISSIONS[code].scope === 'PLATFORM'),
);

const READ_ONLY_CORE = ['school.read', 'announcements.read', 'library.read'];

/**
 * System role templates created in every school. Their permission sets are owned by the software
 * (kept in sync on deploy) and cannot be edited through the API; schools add custom roles instead.
 * other modules extend these lists as their modules arrive.
 */
export const SYSTEM_ROLES = Object.freeze({
  SCHOOL_ADMIN: { name: 'School Administrator', permissions: SCHOOL_PERMISSIONS },
  PRINCIPAL: {
    name: 'Principal',
    permissions: [
      'ai.use',
      'inventory.read',
      'inventory.adjust',
      'assets.read',
      'assets.dispose',
      'transport.read',
      'leave.approve',
      'payroll.read',
      'payroll.approve',
      'announcements.class',
      'announcements.manage',
      'notifications.manage',
      'finance.read',
      'expenses.approve',
      ...READ_ONLY_CORE,
      'grading.manage',
      'results.read',
      'timetable.read',
      'timetable.manage',
      'calendar.manage',
      'users.read',
      'roles.read',
      'audit.read',
      'reports.export',
      'academics.read',
      'students.read',
      'students.contacts.read',
      'students.documents',
      'students.export',
      'students.read.all',
      'staff.read',
      'staff.contacts.read',
      'guardians.read',
      'attendance.review',
      'attendance.correct',
      'attendance.staff.read',
      'results.review',
      'results.approve',
      'results.publish',
      'finance.reports.read',
    ],
  },
  REGISTRAR: {
    name: 'Registrar',
    permissions: [
      'finance.view.own',
      ...READ_ONLY_CORE,
      // Held so the registrar may invite parents, who have it.
      'results.view.own',
      'timetable.read',
      'academics.read',
      'students.create',
      'students.read',
      'students.contacts.read',
      'students.enroll',
      'students.documents',
      'students.import',
      'students.export',
      'students.update',
      'students.archive',
      'students.read.all',
      'guardians.read',
      'guardians.manage',
      'guardians.verify',
      'guardians.invite',
      'students.accounts',
      'portal.view',
      'reports.export',
    ],
  },
  ACADEMIC_OFFICER: {
    name: 'Academic Officer',
    permissions: [
      'ai.use',
      ...READ_ONLY_CORE,
      'grading.manage',
      'results.read',
      'timetable.read',
      'timetable.manage',
      'calendar.manage',
      'academics.read',
      'academics.manage',
      'students.read',
      'students.enroll',
      'students.export',
      'students.read.all',
      'staff.read',
      'guardians.read',
      'attendance.review',
      'examinations.create',
      'results.review',
    ],
  },
  TEACHER: {
    name: 'Teacher',
    permissions: [
      'ai.use',
      'announcements.class',
      ...READ_ONLY_CORE,
      'timetable.read',
      'academics.read',
      'students.read',
      'students.contacts.read',
      'attendance.mark',
      'results.enter',
      'results.submit',
    ],
  },
  ACCOUNTANT: {
    name: 'Accountant',
    permissions: [
      'ai.use',
      'inventory.read',
      'assets.read',
      'transport.read',
      'payroll.read',
      'payroll.pay',
      'finance.read',
      'finance.manage',
      'expenses.record',
      ...READ_ONLY_CORE,
      'academics.read',
      'students.read',
      'students.contacts.read',
      'students.read.all',
      'payments.create',
      'payments.reverse',
      'finance.reports.read',
      'reports.export',
    ],
  },
  HR_OFFICER: {
    name: 'Human Resource Officer',
    permissions: [
      'leave.manage',
      'leave.approve',
      'payroll.read',
      'payroll.prepare',
      ...READ_ONLY_CORE,
      'timetable.read',
      'academics.read',
      'users.read',
      'staff.create',
      'staff.read',
      'staff.update',
      'staff.archive',
      'staff.contacts.read',
      'staff.documents',
      'staff.accounts',
      'attendance.staff.read',
      'attendance.staff.manage',
    ],
  },
  LIBRARIAN: {
    name: 'Librarian',
    permissions: [
      ...READ_ONLY_CORE,
      'students.read',
      'students.read.all',
      'library.manage',
      'library.circulate',
    ],
  },
  STOREKEEPER: {
    name: 'Storekeeper',
    permissions: [
      'inventory.read',
      'inventory.manage',
      'assets.read',
      'assets.manage',
      ...READ_ONLY_CORE,
    ],
  },
  TRANSPORT_OFFICER: {
    name: 'Transport Officer',
    permissions: [
      'transport.read',
      'transport.manage',
      ...READ_ONLY_CORE,
      'students.read',
      'students.read.all',
    ],
  },
  STUDENT: {
    name: 'Student',
    permissions: [
      ...READ_ONLY_CORE,
      'timetable.read',
      'results.view.own',
      'finance.view.own',
      'portal.view',
    ],
  },
  // "View students" without "students.read.all" is limited to the user's verified linked children.
  PARENT: {
    name: 'Parent or Guardian',
    permissions: [
      ...READ_ONLY_CORE,
      'results.view.own',
      'finance.view.own',
      'timetable.read',
      'students.read',
      'portal.view',
    ],
  },
});

export const SYSTEM_ROLE_KEYS = Object.freeze(Object.keys(SYSTEM_ROLES));
