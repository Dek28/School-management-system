// Attendance rules shared by the server and the offline app, so both compute the same things.

export const STUDENT_ATTENDANCE_STATUSES = Object.freeze(['PRESENT', 'ABSENT', 'LATE', 'EXCUSED']);
export const STAFF_ATTENDANCE_STATUSES = Object.freeze([
  'PRESENT',
  'LATE',
  'ABSENT',
  'ON_LEAVE',
  'EXCUSED',
]);

/** Used until a school saves its own settings. */
export const DEFAULT_ATTENDANCE_SETTINGS = Object.freeze({
  periodsPerDay: 0,
  approvalRequired: false,
  lateCountsAsPresent: true,
  excusedRule: 'EXCLUDE',
  correctionWindowDays: 7,
  lowThreshold: 75,
  staffLateAfter: '08:00',
});

/**
 * Attendance percentage = attended ÷ counted × 100, one decimal.
 *  - attended: PRESENT, plus LATE when `lateCountsAsPresent`, plus EXCUSED when excusedRule is
 *    PRESENT.
 *  - counted: every marked session, minus EXCUSED when excusedRule is EXCLUDE.
 * Days that were never marked count neither way. Null when nothing is counted.
 */
export function attendanceRate(counts, rules = DEFAULT_ATTENDANCE_SETTINGS) {
  const n = (k) => counts[k] ?? 0;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const counted = total - (rules.excusedRule === 'EXCLUDE' ? n('EXCUSED') : 0);
  if (counted <= 0) return null;
  const attended =
    n('PRESENT') +
    (rules.lateCountsAsPresent ? n('LATE') : 0) +
    (rules.excusedRule === 'PRESENT' ? n('EXCUSED') : 0);
  return Math.round((attended / counted) * 1000) / 10;
}

const FNV_OFFSET = 0x6c62272e07bb014262b821756295c58dn;
const FNV_PRIME = 0x0000000001000000000000000000013bn;
const MASK = (1n << 128n) - 1n;

/**
 * The id of a student's attendance record: a UUID (version 8) derived from the unique key
 * (enrollment, date, session) with FNV-1a 128. Two devices marking the same student for the same
 * session therefore name the same record, so it cannot be duplicated.
 */
export function attendanceId(enrollmentId, date, session = 0) {
  let hash = FNV_OFFSET;
  for (const ch of `attendance:${enrollmentId.toLowerCase()}:${date}:${session}`) {
    hash = ((hash ^ BigInt(ch.charCodeAt(0))) * FNV_PRIME) & MASK;
  }
  const h = hash.toString(16).padStart(32, '0');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20)}`;
}
