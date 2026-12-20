import { markId } from '@sms/shared';
import { createRepository } from '../../offline/repository.js';
import { fullNameOf } from '../students/common.js';

/**
 * Examinations from what this device holds. Marks are saved here with a queued operation, so
 * entry works the same with or without a connection; the server checks them when they arrive.
 */
export async function readExams(db) {
  const config = await db.schoolConfig.toArray();
  const of = (type) => config.filter((c) => c.entityType === type);
  const grades = new Map(of('academic.grade').map((g) => [g.id, g]));
  const classes = of('academic.class')
    .map((c) => ({
      id: c.id,
      name: `${grades.get(c.gradeLevelId)?.name ?? ''} – ${c.name}`,
      academicYearId: c.academicYearId,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const subjects = new Map(of('academic.subject').map((s) => [s.id, s.name]));
  const terms = of('academic.term').sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  return {
    classes,
    terms,
    subjects: [...subjects].map(([id, name]) => ({ id, name })),
    classSubjects: of('academic.class_subject').map((cs) => ({
      ...cs,
      subjectName: subjects.get(cs.subjectId) ?? '',
    })),
    exams: of('exam'),
    papers: of('exam.paper').sort(
      (a, b) =>
        a.className.localeCompare(b.className) ||
        a.subjectName.localeCompare(b.subjectName) ||
        a.examName.localeCompare(b.examName),
    ),
  };
}

/** The class list of a paper with each student's mark, as this device knows it. */
export async function readMarks(db, paper) {
  const [enrollments, marks, ops] = await Promise.all([
    db.enrollments.where('classId').equals(paper.classId).toArray(),
    db.examResults.toArray(),
    db.outbox.where('entityType').equals('exam.mark').toArray(),
  ]);
  const current = enrollments.filter((e) => !e.endDate);
  const students = new Map(
    (await db.students.bulkGet(current.map((e) => e.studentId)))
      .filter((s) => s && !s.archivedAt)
      .map((s) => [s.id, s]),
  );
  const byEnrollment = new Map(
    marks.filter((m) => m.paperId === paper.id).map((m) => [m.enrollmentId, m]),
  );
  const errors = new Map(ops.filter((o) => o.lastError).map((o) => [o.entityId, o.lastError]));
  return current
    .filter((e) => students.has(e.studentId))
    .map((e) => {
      const s = students.get(e.studentId);
      const mark = byEnrollment.get(e.id) ?? null;
      return {
        enrollmentId: e.id,
        studentId: s.id,
        fullName: fullNameOf(s),
        admissionNo: s.admissionNo ?? '',
        mark,
        error: mark ? (errors.get(mark.id) ?? null) : null,
      };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** Why a typed mark cannot be accepted, or null. The server checks the same rules again. */
export function markProblem(maxMarks, { status, score }) {
  if (status !== 'SCORED') return null;
  const n = Number(score);
  if (score === '' || score === null || !Number.isFinite(n)) return 'Enter a mark';
  if (n < 0) return 'A mark cannot be negative';
  if (n > maxMarks) return `The maximum is ${maxMarks}`;
  if ((String(score).split('.')[1] ?? '').length > 2) return 'At most two decimal places';
  return null;
}

/**
 * Saves the marks that differ from what is stored: all or none. `marks`:
 * [{ enrollmentId, studentId, status, score, remark }]. Returns how many changed.
 */
export async function saveMarks(db, deviceId, paper, marks) {
  for (const m of marks) {
    const problem = markProblem(paper.maxMarks, m);
    if (problem) throw new Error(problem);
  }
  const repo = createRepository(db, { table: 'examResults', entityType: 'exam.mark', deviceId });
  return db.transaction('rw', db.examResults, db.outbox, async () => {
    let changed = 0;
    for (const m of marks) {
      const id = markId(paper.id, m.enrollmentId);
      const score = m.status === 'SCORED' ? Number(m.score) : null;
      const remark = m.remark?.trim() || null;
      const existing = await repo.get(id);
      if (!existing) {
        await repo.create({
          id,
          paperId: paper.id,
          enrollmentId: m.enrollmentId,
          studentId: m.studentId,
          status: m.status,
          score,
          remark,
        });
      } else if (
        existing.status !== m.status ||
        (existing.score ?? null) !== score ||
        (existing.remark ?? null) !== remark
      ) {
        await repo.update({ id, status: m.status, score, remark });
      } else {
        continue;
      }
      changed += 1;
    }
    return changed;
  });
}
