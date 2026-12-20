import { ERROR_CODES, checkBands, roundValue } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { onResultsPublished } from '../communication/triggers.js';
import { studentScope } from '../access/studentScope.js';
import { mapDbError } from '../academics/academics.service.js';
import { record, ruleViolation, toDate } from '../students/core.js';
import { buildWorkbook, readWorkbook, safeText } from '../students/xlsx.js';
import {
  PAPER_INCLUDE,
  assertDraft,
  assertMayEnter,
  checkMark,
  classLabel,
  classResults,
  dayString,
  forbidden,
  loadGrading,
  loadPaper,
  mayEnter,
  paperWhere,
  num,
  presentExam,
  presentMark,
  presentPaper,
  saveMark,
  summarise,
  versionConflict,
} from './core.js';

const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
const conflict = (message) => new ApiError(409, ERROR_CODES.CONFLICT, message);
const can = (req, p) => req.auth.permissions.has(p);

/** What each workflow action needs. `from` lists the statuses it may start from. */
const FLOW = {
  submit: { from: ['DRAFT'], to: 'SUBMITTED', perm: () => 'results.submit', entering: true },
  review: { from: ['SUBMITTED'], to: 'REVIEWED', perm: () => 'results.review' },
  approve: { from: ['REVIEWED'], to: 'APPROVED', perm: () => 'results.approve' },
  publish: { from: ['APPROVED'], to: 'PUBLISHED', perm: () => 'results.publish' },
  reject: {
    from: ['SUBMITTED', 'REVIEWED'],
    to: 'DRAFT',
    perm: (from) => (from === 'SUBMITTED' ? 'results.review' : 'results.approve'),
    needsNote: true,
  },
  reopen: {
    from: ['APPROVED', 'PUBLISHED'],
    to: 'DRAFT',
    perm: () => 'results.approve',
    needsNote: true,
  },
  unpublish: {
    from: ['PUBLISHED'],
    to: 'APPROVED',
    perm: () => 'results.publish',
    needsNote: true,
  },
};
const CLEAR = {
  submittedAt: null,
  submittedById: null,
  reviewedAt: null,
  reviewedById: null,
  approvedAt: null,
  approvedById: null,
  publishedAt: null,
  publishedById: null,
};

const STATUS_WORDS = {
  a: 'ABSENT',
  abs: 'ABSENT',
  absent: 'ABSENT',
  e: 'EXEMPT',
  ex: 'EXEMPT',
  exempt: 'EXEMPT',
};

export function createExamsService() {
  const run = (req, fn) =>
    req.tenant(fn).catch((err) => {
      throw mapDbError(err, 'That already exists');
    });
  const rctx = (req) => ({ schoolId: req.auth.schoolId, audit: req.audit });
  const markCtx = (req) => ({ auth: req.auth, recordCtx: rctx(req) });

  async function openPaper(req, tx, id) {
    const paper = await loadPaper(tx, req.auth.schoolId, id);
    const visible = await tx.examPaper.count({
      where: { schoolId: req.auth.schoolId, id, AND: [await paperWhere(tx, req.auth)] },
    });
    if (!visible) throw notFound('Paper');
    return paper;
  }

  // ── Grading ────────────────────────────────────────────────────────────────────────────────
  const getGrading = (req) =>
    run(req, async (tx) => {
      const g = await loadGrading(tx, req.auth.schoolId);
      return { ...g.settings, bands: g.bands, subjectRules: g.rules };
    });

  const saveGrading = (req, body) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const problem = checkBands(body.bands);
      if (problem) throw ruleViolation(problem);
      const before = await loadGrading(tx, schoolId);
      if (before.settings.version !== body.version) throw versionConflict();
      const data = {
        passMark: body.passMark,
        rounding: body.rounding,
        decimals: body.decimals,
        rankingEnabled: body.rankingEnabled,
        rankingTies: body.rankingTies,
        promotionMinAverage: body.promotionMinAverage,
        promotionMaxFailed: body.promotionMaxFailed,
        updatedById: userId,
      };
      if (before.row) {
        await tx.gradingSettings.update({
          where: { schoolId_id: { schoolId, id: before.row.id } },
          data,
        });
      } else {
        await tx.gradingSettings.create({ data: { schoolId, ...data } });
      }
      const subjects = await tx.subject.findMany({
        where: { schoolId, id: { in: body.subjectRules.map((r) => r.subjectId) } },
        select: { id: true },
      });
      if (subjects.length !== body.subjectRules.length) throw notFound('Subject');
      await tx.gradeBand.deleteMany({ where: { schoolId } });
      await tx.gradeBand.createMany({
        data: body.bands.map((b) => ({ schoolId, ...b, updatedById: userId })),
      });
      await tx.subjectRule.deleteMany({ where: { schoolId } });
      await tx.subjectRule.createMany({
        data: body.subjectRules.map((r) => ({ schoolId, ...r, updatedById: userId })),
      });
      const after = await loadGrading(tx, schoolId);
      await record(
        tx,
        rctx(req),
        'grading.updated',
        'grading_settings',
        { id: schoolId },
        {
          before: { ...before.settings, bands: before.bands.length, rules: before.rules.length },
          after: { ...after.settings, bands: after.bands.length, rules: after.rules.length },
        },
      );
      return { ...after.settings, bands: after.bands, subjectRules: after.rules };
    });

  // ── Examinations ───────────────────────────────────────────────────────────────────────────
  async function assertWeights(tx, schoolId, termId, weight, exceptId) {
    const others = await tx.exam.findMany({
      where: { schoolId, termId, ...(exceptId && { id: { not: exceptId } }) },
      select: { weight: true },
    });
    const total = others.reduce((a, e) => a + Number(e.weight), 0) + weight;
    if (total > 100.0001) {
      throw ruleViolation(
        `The weights of this term's examinations would add up to ${Number(total.toFixed(2))}%. They may not exceed 100%.`,
      );
    }
  }

  const listExams = (req, q) =>
    run(req, async (tx) => {
      const rows = await tx.exam.findMany({
        where: { schoolId: req.auth.schoolId, ...q },
        orderBy: [{ createdAt: 'asc' }],
      });
      const totals = new Map();
      for (const e of rows) totals.set(e.termId, (totals.get(e.termId) ?? 0) + Number(e.weight));
      return rows.map((e) => ({ ...presentExam(e), termWeightTotal: totals.get(e.termId) }));
    });

  const createExam = (req, body) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const term = await tx.term.findFirst({
        where: { schoolId, id: body.termId, archivedAt: null },
      });
      if (!term) throw notFound('Term');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`exam-weights:${term.id}`}, 0))`;
      await assertWeights(tx, schoolId, term.id, body.weight);
      const row = await tx.exam.create({
        data: { schoolId, academicYearId: term.academicYearId, ...body, updatedById: userId },
      });
      await record(tx, rctx(req), 'exam.created', 'exam', row, { after: presentExam(row) });
      return presentExam(row);
    });

  const updateExam = (req, id, { version, ...fields }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const current = await tx.exam.findFirst({ where: { schoolId, id } });
      if (!current) throw notFound('Examination');
      if (current.version !== version) throw versionConflict();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`exam-weights:${current.termId}`}, 0))`;
      await assertWeights(tx, schoolId, current.termId, fields.weight, id);
      const published = await tx.examPaper.count({
        where: { schoolId, examId: id, status: { in: ['APPROVED', 'PUBLISHED'] } },
      });
      if (published && Number(current.weight) !== fields.weight) {
        throw ruleViolation(
          'The weight cannot change once results are approved. Reopen them first.',
        );
      }
      const row = await tx.exam.update({
        where: { schoolId_id: { schoolId, id } },
        data: { ...fields, updatedById: userId },
      });
      await record(tx, rctx(req), 'exam.updated', 'exam', row, {
        before: presentExam(current),
        after: presentExam(row),
      });
      return presentExam(row);
    });

  const removeExam = (req, id) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const current = await tx.exam.findFirst({ where: { schoolId, id } });
      if (!current) throw notFound('Examination');
      if (await tx.examPaper.count({ where: { schoolId, examId: id } })) {
        throw ruleViolation('Remove the papers of this examination first.');
      }
      await tx.exam.delete({ where: { schoolId_id: { schoolId, id } } });
      await record(tx, rctx(req), 'exam.deleted', 'exam', current, {
        before: presentExam(current),
      });
      return { id };
    });

  // ── Papers ─────────────────────────────────────────────────────────────────────────────────
  async function assertSchedule(
    tx,
    schoolId,
    exam,
    classId,
    { date, startTime, endTime },
    exceptId,
  ) {
    if (!date) return;
    const term = await tx.term.findFirst({ where: { schoolId, id: exam.termId } });
    const d = date;
    if (d < dayString(term.startDate) || d > dayString(term.endDate)) {
      throw ruleViolation('The date is outside the term of this examination');
    }
    if (!startTime) return;
    const end = endTime ?? '23:59';
    const same = await tx.examPaper.findMany({
      where: { schoolId, classId, date: toDate(date), ...(exceptId && { id: { not: exceptId } }) },
      include: PAPER_INCLUDE,
    });
    const hit = same.find(
      (p) => p.startTime && p.startTime < end && (p.endTime ?? '23:59') > startTime,
    );
    if (hit) {
      throw conflict(
        `${classLabel(hit.class)} already has ${hit.classSubject.subject.name} (${hit.exam.name}) at that time.`,
      );
    }
  }

  const listPapers = (req, q) =>
    run(req, async (tx) => {
      const { examId, classId, termId, status } = q;
      const rows = await tx.examPaper.findMany({
        where: {
          schoolId: req.auth.schoolId,
          ...(examId && { examId }),
          ...(classId && { classId }),
          ...(status && { status }),
          ...(termId && { exam: { termId } }),
          AND: [await paperWhere(tx, req.auth)],
        },
        include: PAPER_INCLUDE,
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      });
      const editable = new Map();
      for (const p of rows) editable.set(p.id, await mayEnter(tx, req.auth, p));
      return rows.map((p) => ({ ...presentPaper(p), canEnter: editable.get(p.id) }));
    });

  const createPapers = (req, examId, body) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const exam = await tx.exam.findFirst({ where: { schoolId, id: examId } });
      if (!exam) throw notFound('Examination');
      const klass = await tx.schoolClass.findFirst({
        where: {
          schoolId,
          id: body.classId,
          academicYearId: exam.academicYearId,
          archivedAt: null,
        },
      });
      if (!klass)
        throw ruleViolation('That class is not part of the academic year of this examination');
      const subjects = await tx.classSubject.findMany({
        where: {
          schoolId,
          classId: klass.id,
          ...(body.classSubjectIds && { id: { in: body.classSubjectIds } }),
        },
      });
      if (!subjects.length) throw ruleViolation('This class has no subjects to examine');
      if (body.classSubjectIds && subjects.length !== body.classSubjectIds.length) {
        throw ruleViolation('A subject does not belong to this class');
      }
      const out = [];
      for (const cs of subjects) {
        const exists = await tx.examPaper.findFirst({
          where: { schoolId, examId, classSubjectId: cs.id },
        });
        if (exists) {
          if (body.classSubjectIds)
            throw conflict('That subject already has a paper in this examination');
          continue;
        }
        await assertSchedule(tx, schoolId, exam, klass.id, body);
        const row = await tx.examPaper.create({
          data: {
            schoolId,
            examId,
            classId: klass.id,
            classSubjectId: cs.id,
            maxMarks: body.maxMarks,
            date: body.date ? toDate(body.date) : null,
            startTime: body.startTime,
            endTime: body.endTime,
            updatedById: userId,
          },
          include: PAPER_INCLUDE,
        });
        await record(tx, rctx(req), 'paper.created', 'exam_paper', row, {
          after: presentPaper(row),
        });
        out.push(presentPaper(row));
      }
      return out;
    });

  const updatePaper = (req, id, { version, ...fields }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const current = await loadPaper(tx, schoolId, id);
      if (current.version !== version) throw versionConflict();
      assertDraft(current);
      await assertSchedule(tx, schoolId, current.exam, current.classId, fields, id);
      const row = await tx.examPaper.update({
        where: { schoolId_id: { schoolId, id } },
        data: {
          maxMarks: fields.maxMarks,
          date: fields.date ? toDate(fields.date) : null,
          startTime: fields.startTime,
          endTime: fields.endTime,
          updatedById: userId,
        },
        include: PAPER_INCLUDE,
      });
      await record(tx, rctx(req), 'paper.updated', 'exam_paper', row, {
        before: presentPaper(current),
        after: presentPaper(row),
      });
      return presentPaper(row);
    });

  const removePaper = (req, id) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const current = await loadPaper(tx, schoolId, id);
      if (current._count.marks)
        throw ruleViolation('This paper already has marks and cannot be removed.');
      await tx.examPaper.delete({ where: { schoolId_id: { schoolId, id } } });
      await record(tx, rctx(req), 'paper.deleted', 'exam_paper', current, {
        before: presentPaper(current),
      });
      return { id };
    });

  // ── Marks ──────────────────────────────────────────────────────────────────────────────────
  async function roster(tx, schoolId, paper) {
    return tx.enrollment.findMany({
      where: {
        schoolId,
        classId: paper.classId,
        academicYearId: paper.exam.academicYearId,
        endDate: null,
      },
      include: { student: { select: { firstName: true, lastName: true, admissionNo: true } } },
    });
  }

  const marksSheet = (req, id) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const paper = await openPaper(req, tx, id);
      const [enrollments, marks, entering] = await Promise.all([
        roster(tx, schoolId, paper),
        tx.mark.findMany({ where: { schoolId, paperId: id } }),
        mayEnter(tx, req.auth, paper),
      ]);
      const byEnrollment = new Map(marks.map((m) => [m.enrollmentId, m]));
      return {
        paper: presentPaper(paper),
        canEnter: entering && paper.status === 'DRAFT',
        students: enrollments
          .map((en) => ({
            enrollmentId: en.id,
            studentId: en.studentId,
            name: `${en.student.firstName} ${en.student.lastName}`,
            admissionNo: en.student.admissionNo,
            mark: byEnrollment.has(en.id) ? presentMark(byEnrollment.get(en.id)) : null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    });

  const saveMarks = (req, id, { entries }) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const paper = await loadPaper(tx, schoolId, id);
      await assertMayEnter(tx, req.auth, paper);
      assertDraft(paper);
      const enrollments = await tx.enrollment.findMany({
        where: { schoolId, id: { in: entries.map((e) => e.enrollmentId) } },
      });
      const byId = new Map(enrollments.map((e) => [e.id, e]));
      const problems = [];
      entries.forEach((e, i) => {
        try {
          if (!byId.has(e.enrollmentId)) throw ruleViolation('Unknown student');
          checkMark(paper, e);
        } catch (err) {
          problems.push({ path: `entries.${i}`, message: err.message });
        }
      });
      if (problems.length) {
        throw new ApiError(422, ERROR_CODES.RULE_VIOLATION, 'Some marks are not valid', problems);
      }
      const saved = [];
      for (const e of entries) {
        const row = await saveMark(tx, markCtx(req), paper, byId.get(e.enrollmentId), e, {
          version: e.version,
        });
        saved.push(presentMark(row));
      }
      return { saved: saved.length, marks: saved };
    });

  function marksTemplate(req, id) {
    return run(req, async (tx) => {
      const paper = await openPaper(req, tx, id);
      const students = await roster(tx, req.auth.schoolId, paper);
      const rows = students
        .sort((a, b) => a.student.firstName.localeCompare(b.student.firstName))
        .map((e) => [
          safeText(e.student.admissionNo),
          safeText(`${e.student.firstName} ${e.student.lastName}`),
          '',
        ]);
      return buildWorkbook([
        {
          name: 'Marks',
          widths: [18, 34, 14],
          rows: [['Admission no', 'Student', `Mark (out of ${num(paper.maxMarks)})`], ...rows],
        },
        {
          name: 'Instructions',
          widths: [20, 80],
          rows: [
            ['Column', 'Rules'],
            ['Admission no', 'Identifies the student. Do not change it.'],
            [
              'Mark',
              `A number from 0 to ${num(paper.maxMarks)}. Write ABSENT or EXEMPT for those students. Leave blank for no mark yet.`,
            ],
          ],
        },
      ]);
    });
  }

  /** Reads an Excel file of marks and says what would be saved; nothing is written. */
  async function importPreview(req, id, buffer) {
    const sheet = await readWorkbook(buffer);
    if (sheet.length < 2) throw ruleViolation('The file has no student rows');
    const header = sheet[0].map((h) =>
      String(h ?? '')
        .toLowerCase()
        .replace(/[^a-z]/g, ''),
    );
    const keyCol = header.findIndex((h) => h.startsWith('admission'));
    const markCol = header.findIndex((h) => h.startsWith('mark'));
    if (keyCol < 0 || markCol < 0)
      throw ruleViolation('The file needs "Admission no" and "Mark" columns');
    if (sheet.length > 501) throw ruleViolation('Import at most 500 rows per file');
    return run(req, async (tx) => {
      const { schoolId } = req.auth;
      const paper = await openPaper(req, tx, id);
      await assertMayEnter(tx, req.auth, paper);
      assertDraft(paper);
      const [enrollments, marks] = await Promise.all([
        roster(tx, schoolId, paper),
        tx.mark.findMany({ where: { schoolId, paperId: id } }),
      ]);
      const byAdmission = new Map(enrollments.map((e) => [e.student.admissionNo.toLowerCase(), e]));
      const markOf = new Map(marks.map((m) => [m.enrollmentId, m]));
      const entries = [];
      const problems = [];
      const seen = new Set();
      sheet.slice(1).forEach((cells, i) => {
        const row = i + 2;
        const key = String(cells[keyCol] ?? '').trim();
        const raw = cells[markCol];
        if (!key && (raw === null || raw === undefined || raw === '')) return;
        const en = byAdmission.get(key.toLowerCase());
        if (!en)
          return problems.push({
            row,
            message: `No student with admission number "${key}" in this class`,
          });
        if (seen.has(en.id)) return problems.push({ row, message: `${key} is listed twice` });
        seen.add(en.id);
        if (raw === null || raw === undefined || String(raw).trim() === '') return; // no mark yet
        let status = 'SCORED';
        let score = null;
        const word = typeof raw === 'string' ? STATUS_WORDS[raw.trim().toLowerCase()] : null;
        if (word) status = word;
        else {
          score = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
          if (!Number.isFinite(score)) {
            return problems.push({ row, message: `"${raw}" is not a mark, ABSENT or EXEMPT` });
          }
        }
        try {
          checkMark(paper, { status, score });
        } catch (err) {
          return problems.push({ row, message: `${key}: ${err.message}` });
        }
        const existing = markOf.get(en.id);
        entries.push({
          enrollmentId: en.id,
          status,
          score,
          remark: existing?.remark ?? null,
          ...(existing && { version: existing.version }),
        });
      });
      return { rows: entries.length, entries, problems };
    });
  }

  // ── Approval workflow ──────────────────────────────────────────────────────────────────────
  const transition = (req, id, { action, version, note }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const flow = FLOW[action];
      const paper = await loadPaper(tx, schoolId, id);
      if (paper.version !== version) throw versionConflict();
      if (!flow.from.includes(paper.status)) {
        throw ruleViolation(`A paper that is ${paper.status.toLowerCase()} cannot be ${action}ed.`);
      }
      if (!can(req, flow.perm(paper.status))) throw forbidden('You may not do this');
      if (flow.entering) await assertMayEnter(tx, req.auth, paper);
      if (flow.needsNote && !note) throw ruleViolation('Give the reason');
      const now = new Date();
      const data = { status: flow.to, note: flow.needsNote ? note : null, updatedById: userId };
      if (flow.to === 'DRAFT') Object.assign(data, CLEAR);
      if (action === 'unpublish') Object.assign(data, { publishedAt: null, publishedById: null });
      if (action === 'submit') {
        const [people, marks] = await Promise.all([
          roster(tx, schoolId, paper),
          tx.mark.findMany({ where: { schoolId, paperId: id }, select: { enrollmentId: true } }),
        ]);
        const have = new Set(marks.map((m) => m.enrollmentId));
        const missing = people.filter((p) => !have.has(p.id));
        if (missing.length) {
          throw ruleViolation(
            `${missing.length} student(s) have no mark yet: ${missing
              .slice(0, 8)
              .map((m) => `${m.student.firstName} ${m.student.lastName}`)
              .join(
                ', ',
              )}${missing.length > 8 ? '…' : ''}. Enter a mark, or mark them absent or exempt.`,
          );
        }
        Object.assign(data, { submittedAt: now, submittedById: userId });
      }
      if (action === 'review') Object.assign(data, { reviewedAt: now, reviewedById: userId });
      if (action === 'approve') {
        const pending = await tx.markCorrection.count({
          where: { schoolId, state: 'PENDING', mark: { paperId: id } },
        });
        if (pending) throw ruleViolation('Decide the pending correction requests first.');
        Object.assign(data, { approvedAt: now, approvedById: userId });
      }
      if (action === 'publish') {
        Object.assign(data, {
          publishedAt: now,
          publishedById: userId,
          publishCount: { increment: 1 },
        });
      }
      const { count } = await tx.examPaper.updateMany({
        where: { schoolId, id, version, status: paper.status },
        data,
      });
      if (count !== 1) throw versionConflict();
      if (action === 'publish') await onResultsPublished(tx, schoolId, id);
      const row = await loadPaper(tx, schoolId, id);
      await record(tx, rctx(req), `paper.${action}`, 'exam_paper', row, {
        before: { status: paper.status },
        after: { status: row.status, note: note ?? null, publishCount: row.publishCount },
      });
      return presentPaper(row);
    });

  // ── Corrections ────────────────────────────────────────────────────────────────────────────
  const presentCorrection = (c) => ({
    id: c.id,
    markId: c.markId,
    paperId: c.mark?.paperId ?? null,
    studentName: c.mark ? `${c.mark.student.firstName} ${c.mark.student.lastName}` : null,
    subjectName: c.mark?.paper.classSubject.subject.name ?? null,
    examName: c.mark?.paper.exam.name ?? null,
    current: c.mark ? { status: c.mark.status, score: num(c.mark.score) } : null,
    newStatus: c.newStatus,
    newScore: num(c.newScore),
    newRemark: c.newRemark,
    reason: c.reason,
    state: c.state,
    requestedById: c.requestedById,
    decidedAt: c.decidedAt?.toISOString() ?? null,
    decisionNote: c.decisionNote,
    version: c.version,
    createdAt: c.createdAt.toISOString(),
  });
  const CORRECTION_INCLUDE = {
    mark: {
      include: {
        student: { select: { firstName: true, lastName: true } },
        paper: { include: { exam: true, classSubject: { include: { subject: true } } } },
      },
    },
  };

  const requestCorrection = (req, body) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const mark = await tx.mark.findFirst({ where: { schoolId, id: body.markId } });
      if (!mark) throw notFound('Mark');
      const paper = await loadPaper(tx, schoolId, mark.paperId);
      await assertMayEnter(tx, req.auth, paper);
      if (paper.status === 'DRAFT')
        throw ruleViolation('The paper is still a draft. Change the mark directly.');
      checkMark(paper, { status: body.status, score: body.score });
      if (
        mark.status === body.status &&
        num(mark.score) === (body.status === 'SCORED' ? body.score : null) &&
        mark.remark === body.remark
      ) {
        throw ruleViolation('This is the same as the mark already recorded');
      }
      if (
        await tx.markCorrection.count({ where: { schoolId, markId: mark.id, state: 'PENDING' } })
      ) {
        throw conflict('There is already a pending correction request for this mark');
      }
      const row = await tx.markCorrection.create({
        data: {
          schoolId,
          markId: mark.id,
          newStatus: body.status,
          newScore: body.status === 'SCORED' ? body.score : null,
          newRemark: body.remark,
          reason: body.reason,
          requestedById: userId,
          updatedById: userId,
        },
        include: CORRECTION_INCLUDE,
      });
      await record(tx, rctx(req), 'correction.requested', 'mark_correction', row, {
        after: { status: body.status, score: body.score, reason: body.reason },
      });
      return presentCorrection(row);
    });

  const listCorrections = (req, q) =>
    run(req, async (tx) => {
      const reviewer = can(req, 'results.approve') || can(req, 'results.read');
      const rows = await tx.markCorrection.findMany({
        where: {
          schoolId: req.auth.schoolId,
          ...(q.state && { state: q.state }),
          ...(q.paperId && { mark: { paperId: q.paperId } }),
          ...(!reviewer && { requestedById: req.auth.userId }),
        },
        include: CORRECTION_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return rows.map(presentCorrection);
    });

  const decideCorrection = (req, id, { version, approve, note }) =>
    run(req, async (tx) => {
      const { schoolId, userId } = req.auth;
      const c = await tx.markCorrection.findFirst({
        where: { schoolId, id },
        include: CORRECTION_INCLUDE,
      });
      if (!c) throw notFound('Correction request');
      if (c.version !== version) throw versionConflict();
      if (c.state !== 'PENDING') throw ruleViolation('This request was already decided');
      if (c.requestedById === userId)
        throw forbidden('You cannot decide your own correction request');
      if (!approve && !note) throw ruleViolation('Give the reason for refusing');
      if (approve) {
        const paper = await loadPaper(tx, schoolId, c.mark.paperId);
        checkMark(paper, { status: c.newStatus, score: num(c.newScore) });
        await tx.$executeRaw`SELECT set_config('app.mark_correction', 'on', true)`;
        const after = await tx.mark.update({
          where: { schoolId_id: { schoolId, id: c.markId } },
          data: {
            status: c.newStatus,
            score: c.newScore,
            remark: c.newRemark,
            updatedById: userId,
          },
        });
        if (paper.status === 'PUBLISHED') {
          await tx.examPaper.update({
            where: { schoolId_id: { schoolId, id: paper.id } },
            data: {
              publishCount: { increment: 1 },
              publishedAt: new Date(),
              publishedById: userId,
            },
          });
        }
        await record(tx, rctx(req), 'mark.corrected', 'mark', after, {
          before: { status: c.mark.status, score: num(c.mark.score), remark: c.mark.remark },
          after: { status: after.status, score: num(after.score), remark: after.remark },
        });
      }
      const row = await tx.markCorrection.update({
        where: { schoolId_id: { schoolId, id } },
        data: {
          state: approve ? 'APPROVED' : 'REJECTED',
          decidedAt: new Date(),
          decidedById: userId,
          decisionNote: note,
          updatedById: userId,
        },
        include: CORRECTION_INCLUDE,
      });
      await record(
        tx,
        rctx(req),
        approve ? 'correction.approved' : 'correction.rejected',
        'mark_correction',
        row,
      );
      return presentCorrection(row);
    });

  // ── Reports ────────────────────────────────────────────────────────────────────────────────
  const OFFICIAL = ['APPROVED', 'PUBLISHED'];

  /** Staff see approved and published results; a parent only the published results of own children. */
  async function reportAccess(tx, req, studentId) {
    if (can(req, 'results.read')) return OFFICIAL;
    if (can(req, 'results.view.own')) {
      const scope = await studentScope(tx, req.auth);
      if (scope.studentIds?.includes(studentId)) return ['PUBLISHED'];
    }
    throw notFound('Student');
  }

  async function yearAndTerm(tx, schoolId, { academicYearId, termId }) {
    if (termId) {
      const term = await tx.term.findFirst({ where: { schoolId, id: termId } });
      if (!term) throw notFound('Term');
      return { yearId: term.academicYearId, term };
    }
    const year = await tx.academicYear.findFirst({
      where: { schoolId, ...(academicYearId ? { id: academicYearId } : { status: 'ACTIVE' }) },
    });
    if (!year) throw ruleViolation('There is no academic year to report on');
    return { yearId: year.id, term: null };
  }

  const reportCard = (req, studentId, scope) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const statuses = await reportAccess(tx, req, studentId);
      const { yearId, term } = await yearAndTerm(tx, schoolId, scope);
      const en = await tx.enrollment.findFirst({
        where: { schoolId, studentId, academicYearId: yearId },
        orderBy: { startDate: 'desc' },
        include: {
          class: { select: { id: true, name: true, gradeLevel: { select: { name: true } } } },
        },
      });
      if (!en) throw notFound('Enrollment for that year');
      const [res, year, student] = await Promise.all([
        classResults(tx, schoolId, { classId: en.classId, yearId, termId: term?.id, statuses }),
        tx.academicYear.findFirst({ where: { schoolId, id: yearId } }),
        tx.student.findFirst({ where: { schoolId, id: studentId } }),
      ]);
      const row = res.rows.find((r) => r.studentId === studentId);
      return {
        student: {
          id: studentId,
          name: `${student.firstName} ${student.lastName}`,
          admissionNo: student.admissionNo,
        },
        class: { id: en.class.id, name: classLabel(en.class) },
        year: { id: year.id, name: year.name },
        term: term ? { id: term.id, name: term.name } : null,
        grading: { passMark: res.grading.settings.passMark, bands: res.grading.bands },
        classSize: res.classSize,
        classAverage: summarise(res.rows, res.grading.settings).average,
        rankingEnabled: res.grading.settings.rankingEnabled,
        result: row,
      };
    });

  const progressReport = (req, studentId, scope) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const statuses = await reportAccess(tx, req, studentId);
      const { yearId } = await yearAndTerm(tx, schoolId, scope);
      const en = await tx.enrollment.findFirst({
        where: { schoolId, studentId, academicYearId: yearId },
        orderBy: { startDate: 'desc' },
      });
      if (!en) throw notFound('Enrollment for that year');
      const terms = await tx.term.findMany({
        where: { schoolId, academicYearId: yearId, archivedAt: null },
        orderBy: { sequence: 'asc' },
      });
      const out = [];
      for (const t of terms) {
        const res = await classResults(tx, schoolId, {
          classId: en.classId,
          yearId,
          termId: t.id,
          statuses,
          studentId,
        });
        const r = res.rows[0];
        out.push({
          termId: t.id,
          term: t.name,
          average: r?.average ?? null,
          grade: r?.grade ?? null,
          position: r?.position ?? null,
          failedSubjects: r?.failedSubjects ?? null,
        });
      }
      const change = out
        .filter((t) => t.average !== null)
        .map((t, i, a) => ({
          ...t,
          change: i ? Number((t.average - a[i - 1].average).toFixed(2)) : null,
        }));
      return { studentId, terms: out, changes: change };
    });

  const transcript = (req, studentId) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const statuses = await reportAccess(tx, req, studentId);
      const [student, enrollments] = await Promise.all([
        tx.student.findFirst({ where: { schoolId, id: studentId } }),
        tx.enrollment.findMany({
          where: { schoolId, studentId },
          orderBy: { startDate: 'asc' },
          include: {
            class: { select: { name: true, gradeLevel: { select: { name: true } } } },
            academicYear: { select: { name: true } },
          },
        }),
      ]);
      const years = [];
      const seen = new Set();
      for (const en of enrollments) {
        if (seen.has(en.academicYearId)) continue;
        seen.add(en.academicYearId);
        const res = await classResults(tx, schoolId, {
          classId: en.classId,
          yearId: en.academicYearId,
          statuses,
          studentId,
        });
        const r = res.rows[0];
        if (!r || res.papers === 0) continue;
        years.push({
          year: en.academicYear.name,
          class: classLabel(en.class),
          subjects: r.subjects
            .filter((s) => s.percent !== null)
            .map((s) => ({
              name: s.name,
              percent: s.percent,
              grade: s.grade?.letter ?? null,
              passed: s.passed,
            })),
          average: r.average,
          grade: r.grade?.letter ?? null,
          promotion: r.promotion,
        });
      }
      return {
        student: {
          id: studentId,
          name: `${student.firstName} ${student.lastName}`,
          admissionNo: student.admissionNo,
        },
        years,
      };
    });

  async function classContext(tx, schoolId, { classId, termId }) {
    const klass = await tx.schoolClass.findFirst({
      where: { schoolId, id: classId },
      include: { gradeLevel: { select: { name: true } } },
    });
    if (!klass) throw notFound('Class');
    const term = termId ? await tx.term.findFirst({ where: { schoolId, id: termId } }) : null;
    if (termId && !term) throw notFound('Term');
    if (term && term.academicYearId !== klass.academicYearId) {
      throw ruleViolation('That term is not in the academic year of the class');
    }
    return { klass, term };
  }

  const classReport = (req, q) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const { klass, term } = await classContext(tx, schoolId, q);
      const res = await classResults(tx, schoolId, {
        classId: klass.id,
        yearId: klass.academicYearId,
        termId: term?.id,
        statuses: OFFICIAL,
      });
      return {
        class: { id: klass.id, name: classLabel(klass) },
        term: term ? { id: term.id, name: term.name } : null,
        subjects: res.subjects,
        rankingEnabled: res.grading.settings.rankingEnabled,
        rows: res.rows,
        summary: summarise(res.rows, res.grading.settings),
      };
    });

  function classSheetWorkbook(data) {
    const header = [
      'Position',
      'Admission no',
      'Student',
      ...data.subjects.map((s) => safeText(s.name)),
      'Average',
      'Grade',
      'Failed subjects',
      'Promotion',
    ];
    const rows = data.rows.map((r) => [
      r.position ?? '',
      safeText(r.admissionNo),
      safeText(r.name),
      ...r.subjects.map((s) => s.percent ?? ''),
      r.average ?? '',
      r.grade?.letter ?? '',
      r.failedSubjects,
      r.promotion === null ? '' : r.promotion ? 'Promote' : 'Hold back',
    ]);
    return buildWorkbook([
      {
        name: 'Class results',
        widths: [10, 16, 30, ...data.subjects.map(() => 14), 10, 8, 10, 12],
        rows: [header, ...rows],
      },
    ]);
  }

  const subjectPerformance = (req, q) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const { klass, term } = await classContext(tx, schoolId, q);
      const res = await classResults(tx, schoolId, {
        classId: klass.id,
        yearId: klass.academicYearId,
        termId: term?.id,
        statuses: OFFICIAL,
      });
      const subjects = res.subjects.map((s) => {
        const cells = res.rows
          .map((r) => r.subjects.find((x) => x.subjectId === s.subjectId))
          .filter((c) => c && c.percent !== null);
        const values = cells.map((c) => c.percent);
        const passed = cells.filter((c) => c.passed).length;
        const dist = {};
        for (const c of cells)
          dist[c.grade?.letter ?? '—'] = (dist[c.grade?.letter ?? '—'] ?? 0) + 1;
        const round = (x) => roundValue(x, res.grading.settings);
        return {
          subjectId: s.subjectId,
          name: s.name,
          graded: cells.length,
          average: values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null,
          highest: values.length ? Math.max(...values) : null,
          lowest: values.length ? Math.min(...values) : null,
          passed,
          failed: cells.length - passed,
          passRate: cells.length ? round((passed / cells.length) * 100) : null,
          grades: dist,
        };
      });
      return {
        class: { id: klass.id, name: classLabel(klass) },
        term: term ? { id: term.id, name: term.name } : null,
        subjects,
      };
    });

  const examSummary = (req, examId) =>
    run(req, async (tx) => {
      const { schoolId } = req.auth;
      const exam = await tx.exam.findFirst({ where: { schoolId, id: examId } });
      if (!exam) throw notFound('Examination');
      const grading = await loadGrading(tx, schoolId);
      const papers = await tx.examPaper.findMany({
        where: { schoolId, examId },
        include: { ...PAPER_INCLUDE, marks: true },
        orderBy: [{ class: { name: 'asc' } }, { createdAt: 'asc' }],
      });
      return {
        exam: presentExam(exam),
        papers: papers.map((p) => {
          const scored = p.marks.filter((m) => m.status === 'SCORED');
          const max = num(p.maxMarks);
          const pcts = scored.map((m) => (Number(m.score) / max) * 100);
          const pass =
            grading.rules.find((r) => r.subjectId === p.classSubject.subjectId)?.passMark ??
            grading.settings.passMark;
          return {
            ...presentPaper(p),
            scored: scored.length,
            absent: p.marks.filter((m) => m.status === 'ABSENT').length,
            exempt: p.marks.filter((m) => m.status === 'EXEMPT').length,
            averagePercent: pcts.length
              ? Number((pcts.reduce((a, b) => a + b, 0) / pcts.length).toFixed(2))
              : null,
            highest: scored.length ? Math.max(...scored.map((m) => Number(m.score))) : null,
            lowest: scored.length ? Math.min(...scored.map((m) => Number(m.score))) : null,
            passRate: pcts.length
              ? Number(((pcts.filter((x) => x >= pass).length / pcts.length) * 100).toFixed(2))
              : null,
          };
        }),
      };
    });

  // ── Who may see which paper and mark offline (used by the sync handlers) ──────────────────
  return {
    getGrading,
    saveGrading,
    listExams,
    createExam,
    updateExam,
    removeExam,
    listPapers,
    createPapers,
    updatePaper,
    removePaper,
    marksSheet,
    saveMarks,
    marksTemplate,
    importPreview,
    transition,
    requestCorrection,
    listCorrections,
    decideCorrection,
    reportCard,
    progressReport,
    transcript,
    classReport,
    classSheetWorkbook,
    subjectPerformance,
    examSummary,
  };
}
