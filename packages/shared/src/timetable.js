// Timetable and calendar vocabulary shared by the server and the offline app.

/** Index = day number, 0 = Sunday. */
export const WEEKDAYS = Object.freeze([
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]);

/** Saturday to Thursday, until a school chooses its own working days. */
export const DEFAULT_WORKING_DAYS = Object.freeze([6, 0, 1, 2, 3, 4]);

/** Working days in the order the school's week runs (weekStartsOn first). */
export const orderDays = (days, weekStartsOn = 6) =>
  [...days].sort((a, b) => ((a - weekStartsOn + 7) % 7) - ((b - weekStartsOn + 7) % 7));

export const CALENDAR_EVENT_TYPES = Object.freeze([
  'ACADEMIC',
  'HOLIDAY',
  'EXAM',
  'PARENT_MEETING',
  'SCHOOL_MEETING',
  'SPECIAL',
]);
