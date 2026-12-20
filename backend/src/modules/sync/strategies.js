/**
 * Conflict strategies (brief §6.4, docs/SYNC_STRATEGY.md §5). Each is a pure decision: given the
 * pushed operation and what the server holds now, say whether to apply it, treat it as already
 * done, raise a conflict for review, or reject it. Entity handlers pick one; the engine applies
 * the decision. Generic last-write-wins is deliberately absent: LATEST_AUTHORIZED still requires
 * the writer to be authorised at push time and is allowed only where the requirements says so.
 */
export const STRATEGIES = Object.freeze({
  /** baseVersion must equal the server version; anything else goes to an authorised reviewer. */
  VERSION_REVIEW: 'VERSION_REVIEW',
  /** A unique business key (e.g. session + enrolment); same value = done, different = conflict. */
  UNIQUE_KEY: 'UNIQUE_KEY',
  /** Immutable records (payments): only CREATE; same idempotency key = done; never overwritten. */
  APPEND_ONLY: 'APPEND_ONLY',
  /** Controlled latest-authorised-update (announcements), ordered by server version. */
  LATEST_AUTHORIZED: 'LATEST_AUTHORIZED',
  /** Users, roles, permissions, school configuration: devices only download them. */
  SERVER_AUTHORITATIVE: 'SERVER_AUTHORITATIVE',
});

/**
 * Which strategy each entity of the requirements uses. Entities without a handler yet (their module
 * is not built) are listed so the rule is fixed now and tested.
 */
export const ENTITY_STRATEGIES = Object.freeze({
  'test.note': STRATEGIES.VERSION_REVIEW,
  student: STRATEGIES.VERSION_REVIEW,
  guardian: STRATEGIES.VERSION_REVIEW,
  attendance: STRATEGIES.UNIQUE_KEY,
  'exam.mark': STRATEGIES.VERSION_REVIEW,
  'grading.settings': STRATEGIES.SERVER_AUTHORITATIVE,
  'grading.band': STRATEGIES.SERVER_AUTHORITATIVE,
  exam: STRATEGIES.SERVER_AUTHORITATIVE,
  'exam.paper': STRATEGIES.SERVER_AUTHORITATIVE,
  'payment.provisional': STRATEGIES.APPEND_ONLY,
  'announcement.request': STRATEGIES.APPEND_ONLY,
  'library.circulation': STRATEGIES.APPEND_ONLY,
  'library.copy': STRATEGIES.SERVER_AUTHORITATIVE,
  'inventory.movement': STRATEGIES.APPEND_ONLY,
  'inventory.item': STRATEGIES.SERVER_AUTHORITATIVE,
  'finance.settings': STRATEGIES.SERVER_AUTHORITATIVE,
  'payment.method': STRATEGIES.SERVER_AUTHORITATIVE,
  announcement: STRATEGIES.LATEST_AUTHORIZED,
  user: STRATEGIES.SERVER_AUTHORITATIVE,
  role: STRATEGIES.SERVER_AUTHORITATIVE,
  'school.settings': STRATEGIES.SERVER_AUTHORITATIVE,
  'attendance.settings': STRATEGIES.SERVER_AUTHORITATIVE,
  'timetable.settings': STRATEGIES.SERVER_AUTHORITATIVE,
  'timetable.period': STRATEGIES.SERVER_AUTHORITATIVE,
  'timetable.lesson': STRATEGIES.SERVER_AUTHORITATIVE,
  'timetable.substitution': STRATEGIES.SERVER_AUTHORITATIVE,
  'calendar.event': STRATEGIES.SERVER_AUTHORITATIVE,
  'school.branch': STRATEGIES.SERVER_AUTHORITATIVE,
  'school.module': STRATEGIES.SERVER_AUTHORITATIVE,
});

export const DECISION = Object.freeze({
  APPLY: 'APPLY',
  ALREADY_DONE: 'ALREADY_DONE',
  CONFLICT: 'CONFLICT',
  REJECT: 'REJECT',
});

const apply = () => ({ kind: DECISION.APPLY });
const conflict = (reason) => ({ kind: DECISION.CONFLICT, reason });
const reject = (code, message) => ({ kind: DECISION.REJECT, code, message });

/**
 * @param {string} strategy  one of STRATEGIES
 * @param {object} input
 *   op          { opType, baseVersion }
 *   current     the server record for this id, or null
 *   byKey       (UNIQUE_KEY / APPEND_ONLY) the record already holding the business key, or null
 *   sameValue   (UNIQUE_KEY / APPEND_ONLY) whether byKey carries the same value as the op
 */
export function decide(strategy, { op, current = null, byKey = null, sameValue = false }) {
  const { opType } = op;
  switch (strategy) {
    case STRATEGIES.SERVER_AUTHORITATIVE:
      return reject(
        'READ_ONLY',
        'This data is managed by the server and cannot be changed offline',
      );

    case STRATEGIES.APPEND_ONLY:
      if (opType !== 'CREATE') return reject('IMMUTABLE', 'Records of this kind cannot be changed');
      if (byKey) return sameValue ? { kind: DECISION.ALREADY_DONE } : conflict('KEY_REUSED');
      if (current) return reject('ALREADY_EXISTS', 'A record with this id already exists');
      return apply();

    case STRATEGIES.UNIQUE_KEY:
      if (opType === 'CREATE') {
        if (byKey) return sameValue ? { kind: DECISION.ALREADY_DONE } : conflict('DIFFERENT_VALUE');
        if (current) return reject('ALREADY_EXISTS', 'A record with this id already exists');
        return apply();
      }
      return versionReview(op, current);

    case STRATEGIES.LATEST_AUTHORIZED:
      if (opType === 'CREATE') {
        return current ? reject('ALREADY_EXISTS', 'A record with this id already exists') : apply();
      }
      if (!current) return reject('NOT_FOUND', 'The record does not exist');
      // The latest authorised update wins; the server version order decides "latest".
      return apply();

    case STRATEGIES.VERSION_REVIEW:
      if (opType === 'CREATE') {
        return current ? reject('ALREADY_EXISTS', 'A record with this id already exists') : apply();
      }
      return versionReview(op, current);

    default:
      throw new Error(`Unknown sync strategy "${strategy}"`);
  }
}

function versionReview(op, current) {
  if (!current) return reject('NOT_FOUND', 'The record does not exist');
  if (current.archivedAt && op.opType !== 'ARCHIVE') return conflict('ARCHIVED_ON_SERVER');
  if (op.opType === 'ARCHIVE' && current.archivedAt) return { kind: DECISION.ALREADY_DONE };
  if (op.baseVersion !== current.version) return conflict('VERSION_MISMATCH');
  return apply();
}
