/**
 * Examination rules shared by the online API and the offline sync: grading configuration, mark
 * validation, mark saving (strict version check, audit) and the calculation of results. Runs
 * inside a tenant transaction.
 */
import { DEFAULT_GRADING, ERROR_CODES, evaluate, markId, positions, roundValue } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { record, ruleViolation } from '../students/core.js';

export const num = (d) => (d === null || d === undefined ? null : Number(d));
export const dayString = (d) => (d ? d.toISOString().slice(0, 10) : null);
const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
export const forbidden = (message) => new ApiError(403, ERROR_CODES.FORBIDDEN, message);
export const versionConflict = () =>
  new ApiError(
    409,
    ERROR_CODES.VERSION_CONFLICT,
    'This record was changed by someone else. Reload and try again.',
  );

// ── Grading configuration ────────────────────────────────────────────────────────────────────
export const presentSettings = (s) => ({
  id: s?.id ?? null,
  passMark: num(s?.passMark) ?? DEFAULT_GRADING.passMark,
  rounding: s?.rounding ?? DEFAULT_GRADING.rounding,
  decimals: s?.decimals ?? DEFAULT_GRADING.decimals,
  rankingEnabled: s?.rankingEnabled ?? DEFAULT_GRADING.rankingEnabled,
  rankingTies: s?.rankingTies ?? DEFAULT_GRADING.rankingTies,
  promotionMinAverage: num(s?.promotionMinAverage) ?? DEFAULT_GRADING.promotionMinAverage,
  promotionMaxFailed: s?.promotionMaxFailed ?? DEFAULT_GRADING.promotionMaxFailed,
  version: s?.version ?? 0,
});
export const presentBand = (b) => ({
  id: b.id,
  letter: b.letter,
  minPercent: num(b.minPercent),
  remark: b.remark,
  version: b.version,
});
export const presentRule = (r) => ({
  id: r.id,
  subjectId: r.subjectId,
  passMark: num(r.passMark),
  inAverage: r.inAverage,
  requiredForPromotion: r.requiredForPromotion,
});

export async function loadGrading(tx, schoolId) {
  const [row, bands, rules] = await Promise.all([
    tx.gradingSettings.findUnique({ where: { schoolId } }),
    tx.gradeBand.findMany({ where: { schoolId }, orderBy: { minPercent: 'desc' } }),
    tx.subjectRule.findMany({ where: { schoolId } }),
  ]);
  const byId = new Map(rules.map((r) => [r.subjectId, presentRule(r)]));
  return {
    row,
    settings: presentSettings(row),
    bands: bands.map(presentBand),
    rules: rules.map(presentRule),
    ruleOf: (subjectId) => byId.get(subjectId) ?? {},
  };
}

/** The name people use for a class: its grade and its own name. */
export const classLabel = (c) => `${c.gradeLevel.name} – ${c.name}`;

// ── Papers and who may enter their marks ─────────────────────────────────────────────────────
export const PAPER_INCLUDE = {
  exam: true,
  class: { select: { id: true, name: true, gradeLevel: { select: { name: true } } } },
  classSubject: { include: { subject: { select: { id: true, name: true, code: true } } } },
  _count: { select: { marks: true } },
};

export async function loadPaper(tx, schoolId, id) {
  const paper = await tx.examPaper.findFirst({ where: { schoolId, id }, include: PAPER_INCLUDE });
  if (!paper) throw notFound('Paper');
  return paper;
}

/** Marks are entered by a teacher of the subject in that class, or the class teacher. */
export async function mayEnter(tx, auth, paper) {
  if (!auth.permissions.has('results.enter') || !auth.membershipId) return false;
  const [assigned, taught] = await Promise.all([
    tx.teacherAssignment.count({
      where: {
        schoolId: auth.schoolId,
        membershipId: auth.membershipId,
        classSubjectId: paper.classSubjectId,
      },
    }),
    tx.schoolClass.count({
      where: { schoolId: auth.schoolId, id: paper.classId, classTeacherId: auth.membershipId },
    }),
  ]);
  return assigned + taught > 0;
}

export async function assertMayEnter(tx, auth, paper) {
  if (!(await mayEnter(tx, auth, paper))) {
    throw forbidden('You may not enter marks for this subject and class');
  }
}

/** Papers a user may open: all for results.read, otherwise those they may enter. */
export async function paperWhere(tx, auth) {
  if (auth.permissions.has('results.read')) return {};
  if (!auth.membershipId) return { id: null };
  return {
    OR: [
      { classSubject: { teachers: { some: { membershipId: auth.membershipId } } } },
      { class: { classTeacherId: auth.membershipId } },
    ],
  };
}

// ── Marks ────────────────────────────────────────────────────────────────────────────────────
const decimalsOf = (n) => (String(n).split('.')[1] ?? '').length;

/** Throws a rule violation naming the problem; null when the mark is acceptable. */
export function checkMark(paper, { status, score }) {
  const max = num(paper.maxMarks);
  if (status === 'SCORED') {
    if (score === null || score === undefined) throw ruleViolation('Enter a mark');
    if (!Number.isFinite(score) || score < 0) throw ruleViolation('A mark cannot be negative');
    if (decimalsOf(score) > 2) throw ruleViolation('A mark has at most two decimal places');
    if (score > max) throw ruleViolation(`A mark cannot be higher than the maximum of ${max}`);
  } else if (score !== null && score !== undefined) {
    throw ruleViolation('An absent or exempt student has no mark');
  }
}

const snapshot = (m) => ({ status: m.status, score: num(m.score), remark: m.remark });

/** Marks may change only while the paper is a draft; the database enforces this as well. */
export function assertDraft(paper) {
  if (paper.status !== 'DRAFT') {
    throw ruleViolation(
      `These marks are ${paper.status.toLowerCase()}. Ask for a correction or have the paper reopened.`,
    );
  }
}

export async function lockMark(tx, id) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
}

/**
 * Creates or changes one student's mark. `version` is the version the caller saw (absent for a
 * new mark). A mark that exists must be changed with its current version.
 */
export async function saveMark(tx, ctx, paper, enrollment, input, { id, version } = {}) {
  const expected = markId(paper.id, enrollment.id);
  if (id && id !== expected)
    throw ruleViolation('The mark id does not match the student and paper');
  assertDraft(paper);
  checkMark(paper, input);
  if (
    enrollment.classId !== paper.classId ||
    enrollment.academicYearId !== paper.exam.academicYearId
  ) {
    throw ruleViolation('The student is not enrolled in the class of this paper');
  }
  await lockMark(tx, expected);
  const current = await tx.mark.findFirst({ where: { schoolId: ctx.auth.schoolId, id: expected } });
  const data = {
    status: input.status,
    score: input.status === 'SCORED' ? input.score : null,
    remark: input.remark ?? null,
    updatedById: ctx.auth.userId,
  };
  if (!current) {
    if (version) throw versionConflict();
    const row = await tx.mark.create({
      data: {
        id: expected,
        schoolId: ctx.auth.schoolId,
        paperId: paper.id,
        enrollmentId: enrollment.id,
        studentId: enrollment.studentId,
        enteredById: ctx.auth.userId,
        ...data,
      },
    });
    await record(tx, ctx.recordCtx, 'mark.entered', 'mark', row, { after: snapshot(row) });
    return row;
  }
  if (version !== current.version) throw versionConflict();
  const same =
    current.status === data.status &&
    num(current.score) === num(data.score) &&
    current.remark === data.remark;
  if (same) return current;
  const row = await tx.mark.update({
    where: { schoolId_id: { schoolId: current.schoolId, id: current.id } },
    data,
  });
  await record(tx, ctx.recordCtx, 'mark.changed', 'mark', row, {
    before: snapshot(current),
    after: snapshot(row),
  });
  return row;
}

export const presentMark = (m) => ({
  id: m.id,
  paperId: m.paperId,
  enrollmentId: m.enrollmentId,
  studentId: m.studentId,
  status: m.status,
  score: num(m.score),
  remark: m.remark,
  version: m.version,
  createdAt: m.createdAt.toISOString(),
  updatedAt: m.updatedAt.toISOString(),
});

export const presentPaper = (p) => ({
  id: p.id,
  examId: p.examId,
  examName: p.exam?.name ?? null,
  examType: p.exam?.type ?? null,
  termId: p.exam?.termId ?? null,
  weight: p.exam ? num(p.exam.weight) : null,
  classId: p.classId,
  className: p.class ? classLabel(p.class) : null,
  classSubjectId: p.classSubjectId,
  subjectId: p.classSubject?.subjectId ?? null,
  subjectName: p.classSubject?.subject?.name ?? null,
  date: dayString(p.date),
  startTime: p.startTime,
  endTime: p.endTime,
  maxMarks: num(p.maxMarks),
  status: p.status,
  publishCount: p.publishCount,
  note: p.note,
  entered: p._count?.marks ?? null,
  submittedAt: p.submittedAt?.toISOString() ?? null,
  reviewedAt: p.reviewedAt?.toISOString() ?? null,
  approvedAt: p.approvedAt?.toISOString() ?? null,
  publishedAt: p.publishedAt?.toISOString() ?? null,
  version: p.version,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

export const presentExam = (e) => ({
  id: e.id,
  academicYearId: e.academicYearId,
  termId: e.termId,
  name: e.name,
  type: e.type,
  weight: num(e.weight),
  version: e.version,
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
});

// ── Results ──────────────────────────────────────────────────────────────────────────────────
/**
 * Calculates the results of a class for a term (or a whole year when `termId` is absent).
 * Only papers that are `statuses` (e.g. APPROVED and PUBLISHED) count; a student with no mark in
 * a paper has it left out (it is reported as missing), never counted as zero.
 */
export async function classResults(tx, schoolId, { classId, yearId, termId, statuses, studentId }) {
  const grading = await loadGrading(tx, schoolId);
  const [subjects, papers, enrollments] = await Promise.all([
    tx.classSubject.findMany({
      where: { schoolId, classId },
      include: { subject: { select: { id: true, name: true, code: true } } },
      orderBy: { subject: { name: 'asc' } },
    }),
    tx.examPaper.findMany({
      where: {
        schoolId,
        classId,
        status: { in: statuses },
        exam: { academicYearId: yearId, ...(termId && { termId }) },
      },
      include: { exam: true },
    }),
    tx.enrollment.findMany({
      where: { schoolId, classId, academicYearId: yearId },
      include: {
        student: { select: { id: true, firstName: true, lastName: true, admissionNo: true } },
      },
    }),
  ]);
  const marks = await tx.mark.findMany({
    where: { schoolId, paperId: { in: papers.map((p) => p.id) } },
  });
  const markOf = new Map(marks.map((m) => [`${m.paperId}:${m.enrollmentId}`, m]));

  const rows = enrollments
    .map((en) => {
      const perSubject = subjects.map((cs) => {
        const mine = papers.filter((p) => p.classSubjectId === cs.id);
        const entries = [];
        const parts = [];
        let missing = 0;
        for (const p of mine) {
          const m = markOf.get(`${p.id}:${en.id}`);
          if (!m) {
            missing += 1;
            parts.push({
              paperId: p.id,
              exam: p.exam.name,
              max: num(p.maxMarks),
              status: 'MISSING',
            });
            continue;
          }
          entries.push({
            status: m.status,
            score: num(m.score),
            max: num(p.maxMarks),
            weight: num(p.exam.weight),
          });
          parts.push({
            paperId: p.id,
            exam: p.exam.name,
            type: p.exam.type,
            max: num(p.maxMarks),
            weight: num(p.exam.weight),
            status: m.status,
            score: num(m.score),
          });
        }
        return { subjectId: cs.subjectId, name: cs.subject.name, entries, parts, missing };
      });
      const result = evaluate(
        perSubject.map((s) => ({ subjectId: s.subjectId, entries: s.entries })),
        grading.settings,
        grading.bands,
        grading.ruleOf,
      );
      return {
        enrollmentId: en.id,
        studentId: en.studentId,
        name: `${en.student.firstName} ${en.student.lastName}`,
        admissionNo: en.student.admissionNo,
        subjects: result.subjects.map((r, i) => ({
          ...r,
          name: perSubject[i].name,
          parts: perSubject[i].parts,
          missing: perSubject[i].missing,
        })),
        average: result.average,
        grade: result.grade,
        failedSubjects: result.failedSubjects,
        promotion: result.promotion,
        position: null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  if (grading.settings.rankingEnabled) {
    const place = positions(
      rows.map((r) => r.average),
      grading.settings.rankingTies,
    );
    rows.forEach((r, i) => (r.position = place[i]));
  }
  return {
    grading,
    subjects: subjects.map((s) => ({ subjectId: s.subjectId, name: s.subject.name })),
    papers: papers.length,
    classSize: rows.length,
    rows: studentId ? rows.filter((r) => r.studentId === studentId) : rows,
  };
}

/** Averages and pass rates of a set of result rows. */
export function summarise(rows, settings) {
  const graded = rows.filter((r) => r.average !== null);
  const mean = graded.length ? graded.reduce((a, r) => a + r.average, 0) / graded.length : null;
  const passed = graded.filter((r) => r.failedSubjects === 0).length;
  const round = (x) => roundValue(x, settings);
  return {
    students: rows.length,
    graded: graded.length,
    average: round(mean),
    highest: graded.length ? Math.max(...graded.map((r) => r.average)) : null,
    lowest: graded.length ? Math.min(...graded.map((r) => r.average)) : null,
    passed,
    failed: graded.length - passed,
    passRate: graded.length ? round((passed / graded.length) * 100) : null,
  };
}
