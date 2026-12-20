/** What can notify people, the preference category of each, and the built-in wording. */
export const CATEGORIES = Object.freeze([
  'ANNOUNCEMENT',
  'ATTENDANCE',
  'EXAM',
  'RESULTS',
  'FEES',
  'PAYMENT',
  'CALENDAR',
]);

export const EVENTS = Object.freeze({
  'announcement.published': {
    category: 'ANNOUNCEMENT',
    link: '/communication',
    placeholders: ['title', 'body'],
    subject: '{{title}}',
    body: '{{body}}',
  },
  'attendance.absence': {
    category: 'ATTENDANCE',
    link: '/portal',
    placeholders: ['student', 'status', 'date'],
    subject: 'Attendance: {{student}} on {{date}}',
    body: '{{student}} was marked {{status}} on {{date}}.',
  },
  'exam.schedule': {
    category: 'EXAM',
    link: '/portal',
    placeholders: ['student', 'exam', 'papers'],
    subject: 'Examination schedule: {{exam}}',
    body: '{{exam}} for {{student}}:\n{{papers}}',
  },
  'results.published': {
    category: 'RESULTS',
    link: '/portal',
    placeholders: ['student', 'exam', 'subject'],
    subject: 'Results published: {{subject}}',
    body: '{{subject}} results of {{exam}} for {{student}} are now available.',
  },
  'fee.reminder': {
    category: 'FEES',
    link: '/portal',
    placeholders: ['student', 'invoice', 'balance', 'due'],
    subject: 'Fees outstanding for {{student}}',
    body: 'Invoice {{invoice}} for {{student}}: {{balance}} is outstanding (due {{due}}).',
  },
  'payment.confirmed': {
    category: 'PAYMENT',
    link: '/portal',
    placeholders: ['student', 'amount', 'receipt'],
    subject: 'Payment received: {{receipt}}',
    body: '{{amount}} for {{student}} was received. Receipt {{receipt}}.',
  },
  'stock.low': {
    category: 'ANNOUNCEMENT',
    link: '/inventory',
    placeholders: ['item', 'quantity'],
    subject: 'Low stock: {{item}}',
    body: '{{item}} is down to {{quantity}}.',
  },
  'calendar.event': {
    category: 'CALENDAR',
    link: '/calendar',
    placeholders: ['change', 'title', 'date'],
    subject: '{{change}}: {{title}}',
    body: '{{title}} on {{date}}.',
  },
});

/** Replaces only the known {{placeholders}}; anything else stays as written. */
export function render(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (all, key) =>
    Object.hasOwn(vars, key) ? String(vars[key] ?? '') : all,
  );
}
