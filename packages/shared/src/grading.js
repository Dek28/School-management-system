// Grading rules shared by the server and the offline app. A school configures every value used
// here; the defaults below only seed a new school and are not a universal grading system.

export const EXAM_TYPES = Object.freeze([
  'QUIZ',
  'ASSIGNMENT',
  'CONTINUOUS',
  'MIDTERM',
  'FINAL',
  'SUPPLEMENTARY',
]);
export const PAPER_STATUSES = Object.freeze([
  'DRAFT',
  'SUBMITTED',
  'REVIEWED',
  'APPROVED',
  'PUBLISHED',
]);
export const MARK_STATUSES = Object.freeze(['SCORED', 'ABSENT', 'EXEMPT']);
export const ROUNDINGS = Object.freeze(['NEAREST', 'UP', 'DOWN', 'NONE']);

export const DEFAULT_GRADING = Object.freeze({
  passMark: 50,
  rounding: 'NEAREST',
  decimals: 1,
  rankingEnabled: false,
  rankingTies: 'SHARE',
  promotionMinAverage: 50,
  promotionMaxFailed: 2,
});

/** Rounds a percentage by the school's rule. Float noise is removed first (0.1 + 0.2 → 0.3). */
export function roundValue(x, { rounding = 'NEAREST', decimals = 1 } = {}) {
  if (x === null || x === undefined || Number.isNaN(x)) return null;
  if (rounding === 'NONE') return Number(x.toPrecision(12));
  const scale = 10 ** decimals;
  const v = Number((x * scale).toPrecision(12));
  const r = { NEAREST: Math.round, UP: Math.ceil, DOWN: Math.floor }[rounding](v);
  return r / scale;
}

/** The band with the highest starting percentage not above the value, e.g. A from 80. */
export function gradeFor(percent, bands) {
  if (percent === null || percent === undefined) return null;
  const hit = [...bands]
    .sort((a, b) => b.minPercent - a.minPercent)
    .find((b) => percent >= b.minPercent);
  return hit ? { letter: hit.letter, remark: hit.remark ?? null } : null;
}

/**
 * One subject's percentage from its assessments: Σ(score ÷ max × weight) ÷ Σ weight, as a
 * percentage. Absent counts as zero; exempt assessments are left out. Null when nothing counts.
 * entries: [{ status, score, max, weight }]
 */
export function subjectPercent(entries) {
  let weight = 0;
  let earned = 0;
  for (const e of entries) {
    if (e.status === 'EXEMPT') continue;
    weight += e.weight;
    earned += (e.status === 'SCORED' ? e.score / e.max : 0) * e.weight;
  }
  return weight > 0 ? (earned / weight) * 100 : null;
}

/**
 * Grades a student's subjects and sums up the term or year.
 *  subjects: [{ subjectId, entries }]   ruleOf(subjectId) → { passMark?, inAverage, requiredForPromotion }
 */
export function evaluate(subjects, settings, bands, ruleOf = () => ({})) {
  const round = (x) => roundValue(x, settings);
  const rows = subjects.map((s) => {
    const rule = { inAverage: true, requiredForPromotion: true, ...ruleOf(s.subjectId) };
    const percent = round(subjectPercent(s.entries));
    const passMark = rule.passMark ?? settings.passMark;
    return {
      subjectId: s.subjectId,
      percent,
      grade: gradeFor(percent, bands),
      passMark,
      passed: percent === null ? null : percent >= passMark,
      inAverage: rule.inAverage,
      requiredForPromotion: rule.requiredForPromotion,
    };
  });
  const counted = rows.filter((r) => r.inAverage && r.percent !== null);
  const average = counted.length
    ? round(counted.reduce((a, r) => a + r.percent, 0) / counted.length)
    : null;
  const failed = rows.filter((r) => r.passed === false);
  const failedRequired = failed.filter((r) => r.requiredForPromotion).length;
  return {
    subjects: rows,
    average,
    grade: gradeFor(average, bands),
    failedSubjects: failed.length,
    promotion:
      average === null
        ? null
        : average >= settings.promotionMinAverage && failedRequired <= settings.promotionMaxFailed,
  };
}

/** Class positions by average. SHARE: 1, 2, 2, 4. DENSE: 1, 2, 2, 3. Null averages get none. */
export function positions(averages, ties = 'SHARE') {
  const ranked = averages
    .map((a, i) => ({ a, i }))
    .filter((x) => x.a !== null)
    .sort((x, y) => y.a - x.a);
  const out = averages.map(() => null);
  let position = 0;
  ranked.forEach((x, n) => {
    if (n === 0 || x.a !== ranked[n - 1].a) position = ties === 'DENSE' ? position + 1 : n + 1;
    out[x.i] = position;
  });
  return out;
}

/** Bands must start at 0, and every starting percentage and letter must be unique. */
export function checkBands(bands) {
  if (!bands.length) return 'Add at least one grade';
  if (new Set(bands.map((b) => b.minPercent)).size !== bands.length) {
    return 'Two grades start at the same percentage';
  }
  if (new Set(bands.map((b) => b.letter.toUpperCase())).size !== bands.length) {
    return 'A grade letter is used twice';
  }
  if (!bands.some((b) => b.minPercent === 0)) {
    return 'One grade must start at 0%, so every score has a grade';
  }
  return null;
}

const FNV_OFFSET = 0x6c62272e07bb014262b821756295c58dn;
const FNV_PRIME = 0x0000000001000000000000000000013bn;
const MASK = (1n << 128n) - 1n;

/**
 * The id of a student's mark in a paper, derived from the pair (paper, enrollment) like the
 * attendance id, so a second device entering the same mark reaches the same record.
 */
export function markId(paperId, enrollmentId) {
  let hash = FNV_OFFSET;
  for (const ch of `mark:${paperId.toLowerCase()}:${enrollmentId.toLowerCase()}`) {
    hash = ((hash ^ BigInt(ch.charCodeAt(0))) * FNV_PRIME) & MASK;
  }
  const h = hash.toString(16).padStart(32, '0');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20)}`;
}
