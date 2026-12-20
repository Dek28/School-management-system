// Role-specific dashboard profiles . Each lists the widgets the requirements asks for
// and the module that supplies their data. They are shown as "planned" until that module exists;
// no widget ever shows a number the API did not return.

const P = (label) => ({ label });

export const PROFILES = {
  SCHOOL_ADMIN: {
    title: 'School administration',
    planned: [
      P('Total students'),
      P('Total teachers'),
      P('Total classes'),
      P("Today's attendance percentage"),
      P('Total fees collected'),
      P('Outstanding fees'),
      P('Student enrolment trends (chart)'),
      P('Weekly attendance (chart)'),
      P('Monthly fee collection (chart)'),
      P('Student gender distribution (chart)'),
      P('Academic performance (chart)'),
      P('Recent admissions'),
      P('Recent payments'),
      P('Upcoming examinations'),
      P('School events'),
      P(
        'Quick actions: register student, mark attendance, record payment, create examination, generate report',
        8,
      ),
    ],
  },
  PRINCIPAL: {
    title: 'School overview',
    planned: [
      P('Attendance overview'),
      P('Results awaiting approval'),
      P('Collection summary'),
      P('Upcoming examinations and events'),
    ],
  },
  REGISTRAR: {
    title: 'Admissions and records',
    planned: [P('New admissions'), P('Enrolment by class'), P('Pending transfers and withdrawals')],
  },
  ACADEMIC_OFFICER: {
    title: 'Academic overview',
    planned: [P('Academic year and terms'), P('Timetable conflicts'), P('Results awaiting review')],
  },
  TEACHER: {
    title: 'My teaching day',
    planned: [
      P("Today's timetable"),
      P('Classes to mark attendance'),
      P('Marks waiting to be entered'),
    ],
  },
  ACCOUNTANT: {
    title: 'Finance desk',
    planned: [
      P("Today's collections"),
      P('Outstanding fees by class'),
      P('Recent payments'),
      P('Open cash session'),
    ],
  },
  LIBRARIAN: {
    title: 'Library desk',
    planned: [P('Loans due today'), P('Overdue loans'), P('Catalogue summary')],
  },
  STUDENT: {
    title: 'My school',
    planned: [
      P('My timetable'),
      P('My attendance'),
      P('My published results'),
      P('My fee statement'),
    ],
  },
  PARENT: {
    title: 'My children',
    planned: [
      P("Children's attendance"),
      P('Published results'),
      P('Fee balances'),
      P('Announcements'),
    ],
  },
};

const ORDER = [
  'SCHOOL_ADMIN',
  'PRINCIPAL',
  'REGISTRAR',
  'ACADEMIC_OFFICER',
  'ACCOUNTANT',
  'TEACHER',
  'LIBRARIAN',
  'PARENT',
  'STUDENT',
];

/** The dashboard profile for a user's roles in the active school (highest-priority role wins). */
export function profileFor(roles) {
  const keys = new Set(roles.map((r) => r.key));
  const key = ORDER.find((k) => keys.has(k));
  return key ? { key, ...PROFILES[key] } : { key: 'GENERAL', title: 'Overview', planned: [] };
}
