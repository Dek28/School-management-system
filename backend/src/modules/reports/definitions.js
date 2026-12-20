/**
 * Every report of the reporting centre: who may see it, which filters it takes, and how its rows
 * are read from the records. Counting and averaging happen in the database. Raw queries run inside
 * the tenant transaction (row-level security) and also name the school themselves.
 */
import { Prisma } from '@prisma/client';
import { fromCents, toCents } from '@sms/shared';
import { ruleViolation, toDate, today } from '../students/core.js';
import { createFinanceReports } from '../finance/finance.reports.js';
import { currencyOf } from '../finance/core.js';

export const ROW_LIMIT = 5000;

const day = (d) => d?.toISOString().slice(0, 10) ?? '';
const uuid = (v) => Prisma.sql`${v}::uuid`;
const and = (value, sql) => (value ? sql : Prisma.empty);
const fullName = (s) => [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ');
const title = (code) => (code ? code[0] + code.slice(1).toLowerCase().replaceAll('_', ' ') : '');
const cols = (...list) => list.map(([key, label, type = 'text']) => ({ key, label, type }));
const percent = (part, whole) => (whole ? Math.round((part * 1000) / whole) / 10 : null);
const contains = (text) => ({ contains: text, mode: 'insensitive' });

/** The year asked for, else the active one, else the newest. */
async function yearOf(tx, schoolId, id) {
  const year = id
    ? await tx.academicYear.findFirst({ where: { schoolId, id } })
    : ((await tx.academicYear.findFirst({ where: { schoolId, status: 'ACTIVE' } })) ??
      (await tx.academicYear.findFirst({ where: { schoolId }, orderBy: { startDate: 'desc' } })));
  if (!year) throw ruleViolation('There is no school year to report on');
  return year;
}

/** The dates asked for, else the chosen term, else this month. */
async function rangeOf(tx, schoolId, q) {
  const term = q.termId ? await tx.term.findFirst({ where: { schoolId, id: q.termId } }) : null;
  const to = q.to ?? (term ? day(term.endDate) : today());
  const from = q.from ?? (term ? day(term.startDate) : `${to.slice(0, 7)}-01`);
  if (from > to) throw ruleViolation('The period ends before it starts');
  return { from, to, gte: toDate(from), lte: toDate(to) };
}

// ── Academic ─────────────────────────────────────────────────────────────────────────────────

async function enrolmentList(tx, schoolId, q) {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  const rows = await tx.enrollment.findMany({
    where: {
      schoolId,
      academicYearId: year.id,
      endDate: null,
      ...(q.classId && { classId: q.classId }),
      student: {
        archivedAt: null,
        ...(q.studentStatus && { status: q.studentStatus }),
        ...(q.search && {
          OR: [
            { firstName: contains(q.search) },
            { lastName: contains(q.search) },
            { admissionNo: contains(q.search) },
          ],
        }),
      },
    },
    include: { student: true, class: { include: { gradeLevel: true } } },
    orderBy: [{ class: { name: 'asc' } }, { student: { firstName: 'asc' } }, { id: 'asc' }],
    take: ROW_LIMIT + 1,
  });
  return {
    subtitle: year.name,
    searched: true,
    columns: cols(
      ['admissionNo', 'Admission no.'],
      ['name', 'Student'],
      ['gender', 'Gender'],
      ['grade', 'Grade'],
      ['class', 'Class'],
      ['status', 'Status'],
    ),
    rows: rows.map((e) => ({
      admissionNo: e.student.admissionNo,
      name: fullName(e.student),
      gender: title(e.student.gender),
      grade: e.class.gradeLevel.name,
      class: e.class.name,
      status: title(e.student.status),
    })),
  };
}

/** Current enrolments of one year, counted by gender within a grouping. */
const genderCount = (tx, schoolId, year, q, label) => tx.$queryRaw`
  SELECT ${label} AS label,
         count(*) FILTER (WHERE s.gender = 'FEMALE')::int AS female,
         count(*) FILTER (WHERE s.gender = 'MALE')::int AS male,
         count(*) FILTER (WHERE s.gender NOT IN ('FEMALE', 'MALE'))::int AS other,
         count(*)::int AS total
    FROM enrollments e
    JOIN students s ON s.school_id = e.school_id AND s.id = e.student_id
    JOIN classes c ON c.school_id = e.school_id AND c.id = e.class_id
    JOIN grade_levels g ON g.school_id = c.school_id AND g.id = c.grade_level_id
   WHERE e.school_id = ${uuid(schoolId)} AND e.academic_year_id = ${uuid(year.id)}
     AND e.end_date IS NULL AND s.archived_at IS NULL
     ${and(q.classId, Prisma.sql`AND e.class_id = ${uuid(q.classId)}`)}
   GROUP BY 1 ORDER BY min(g.sequence), 1`;

const genderColumns = (first) =>
  cols(
    ['label', first],
    ['female', 'Female', 'count'],
    ['male', 'Male', 'count'],
    ['other', 'Other', 'count'],
    ['total', 'Total', 'count'],
  );

const enrolmentBy = (first, label) => async (tx, schoolId, q) => {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  return {
    subtitle: year.name,
    chart: { x: 'label', y: 'total' },
    columns: genderColumns(first),
    rows: await genderCount(tx, schoolId, year, q, label),
  };
};

async function enrolmentTrend(tx, schoolId) {
  const rows = await tx.$queryRaw`
    SELECT y.name AS label, count(DISTINCT e.student_id)::int AS students,
           count(DISTINCT e.student_id) FILTER (WHERE e.entry_type IN ('NEW', 'TRANSFER_IN'))::int AS joined
      FROM academic_years y
      LEFT JOIN enrollments e ON e.school_id = y.school_id AND e.academic_year_id = y.id
     WHERE y.school_id = ${uuid(schoolId)}
     GROUP BY y.id, y.name, y.start_date ORDER BY y.start_date`;
  return {
    chart: { x: 'label', y: 'students' },
    columns: cols(
      ['label', 'School year'],
      ['students', 'Students', 'count'],
      ['joined', 'Of which new', 'count'],
    ),
    rows,
    noTotals: true,
  };
}

async function attendanceTrend(tx, schoolId, q) {
  const r = await rangeOf(tx, schoolId, q);
  const rows = await tx.$queryRaw`
    SELECT to_char(a.date, 'YYYY-MM') AS label,
           count(*) FILTER (WHERE a.status = 'PRESENT')::int AS present,
           count(*) FILTER (WHERE a.status = 'LATE')::int AS late,
           count(*) FILTER (WHERE a.status = 'ABSENT')::int AS absent,
           count(*) FILTER (WHERE a.status = 'EXCUSED')::int AS excused
      FROM student_attendance a
     WHERE a.school_id = ${uuid(schoolId)} AND a.date BETWEEN ${r.from}::date AND ${r.to}::date
       ${and(q.classId, Prisma.sql`AND a.class_id = ${uuid(q.classId)}`)}
     GROUP BY 1 ORDER BY 1`;
  return {
    range: r,
    chart: { x: 'label', y: 'rate' },
    columns: cols(
      ['label', 'Month'],
      ['present', 'Present', 'count'],
      ['late', 'Late', 'count'],
      ['absent', 'Absent', 'count'],
      ['excused', 'Excused', 'count'],
      ['rate', 'Attended %', 'percent'],
    ),
    rows: rows.map((x) => ({
      ...x,
      rate: percent(x.present + x.late, x.present + x.late + x.absent + x.excused),
    })),
  };
}

/** Published, scored marks only; absent and exempt students are not averaged. */
const marksWhere = (schoolId, year, q) => Prisma.sql`
  m.school_id = ${uuid(schoolId)} AND m.status = 'SCORED' AND p.status = 'PUBLISHED'
  AND x.academic_year_id = ${uuid(year.id)}
  ${and(q.termId, Prisma.sql`AND x.term_id = ${uuid(q.termId)}`)}
  ${and(q.classId, Prisma.sql`AND p.class_id = ${uuid(q.classId)}`)}
  ${and(q.subjectId, Prisma.sql`AND cs.subject_id = ${uuid(q.subjectId)}`)}`;

const MARK_JOINS = Prisma.sql`
  FROM marks m
  JOIN exam_papers p ON p.school_id = m.school_id AND p.id = m.paper_id
  JOIN exams x ON x.school_id = p.school_id AND x.id = p.exam_id
  JOIN class_subjects cs ON cs.school_id = p.school_id AND cs.id = p.class_subject_id
  JOIN subjects su ON su.school_id = cs.school_id AND su.id = cs.subject_id
  JOIN classes c ON c.school_id = p.school_id AND c.id = p.class_id
  JOIN students s ON s.school_id = m.school_id AND s.id = m.student_id`;

const averages = (first, label) => async (tx, schoolId, q) => {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  const rows = await tx.$queryRaw`
    SELECT ${label} AS label, count(DISTINCT m.student_id)::int AS students,
           count(*)::int AS marks,
           round(avg(m.score * 100 / p.max_marks), 1)::float AS average,
           round(max(m.score * 100 / p.max_marks), 1)::float AS highest,
           round(min(m.score * 100 / p.max_marks), 1)::float AS lowest
    ${MARK_JOINS}
    WHERE ${marksWhere(schoolId, year, q)}
    GROUP BY 1 ORDER BY 1`;
  return {
    subtitle: `${year.name} · published results`,
    chart: { x: 'label', y: 'average' },
    columns: cols(
      ['label', first],
      ['students', 'Students', 'count'],
      ['marks', 'Marks', 'count'],
      ['average', 'Average %', 'percent'],
      ['highest', 'Highest %', 'percent'],
      ['lowest', 'Lowest %', 'percent'],
    ),
    rows,
    noTotals: true,
  };
};

async function examResults(tx, schoolId, q) {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  const like = `%${(q.search ?? '').replace(/[\\%_]/g, '\\$&')}%`;
  const rows = await tx.$queryRaw`
    SELECT s.admission_no AS "admissionNo",
           concat_ws(' ', s.first_name, s.other_names, s.last_name) AS name,
           c.name AS class, x.name AS exam, su.name AS subject,
           m.score::float AS score, p.max_marks::float AS "outOf",
           round(m.score * 100 / p.max_marks, 1)::float AS percent
    ${MARK_JOINS}
    WHERE ${marksWhere(schoolId, year, q)}
      ${and(
        q.search,
        Prisma.sql`AND (s.admission_no ILIKE ${like} OR concat_ws(' ', s.first_name, s.other_names, s.last_name) ILIKE ${like})`,
      )}
    ORDER BY c.name, name, x.name, su.name, m.id LIMIT ${ROW_LIMIT + 1}`;
  return {
    subtitle: `${year.name} · published results`,
    searched: true,
    noTotals: true,
    columns: cols(
      ['admissionNo', 'Admission no.'],
      ['name', 'Student'],
      ['class', 'Class'],
      ['exam', 'Examination'],
      ['subject', 'Subject'],
      ['score', 'Score', 'number'],
      ['outOf', 'Out of', 'number'],
      ['percent', '%', 'percent'],
    ),
    rows,
  };
}

async function promotions(tx, schoolId, q) {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  const rows = await tx.$queryRaw`
    SELECT c.name AS label,
           count(*) FILTER (WHERE e.outcome = 'PROMOTED')::int AS promoted,
           count(*) FILTER (WHERE e.outcome = 'REPEATED')::int AS repeated,
           count(*) FILTER (WHERE e.outcome = 'GRADUATED')::int AS graduated,
           count(*) FILTER (WHERE e.outcome IN ('TRANSFERRED_OUT', 'WITHDRAWN'))::int AS "left",
           count(*) FILTER (WHERE e.outcome IS NULL)::int AS open
      FROM enrollments e
      JOIN classes c ON c.school_id = e.school_id AND c.id = e.class_id
     WHERE e.school_id = ${uuid(schoolId)} AND e.academic_year_id = ${uuid(year.id)}
       AND e.outcome IS DISTINCT FROM 'CLASS_TRANSFER'
       ${and(q.classId, Prisma.sql`AND e.class_id = ${uuid(q.classId)}`)}
     GROUP BY 1 ORDER BY 1`;
  return {
    subtitle: year.name,
    columns: cols(
      ['label', 'Class'],
      ['promoted', 'Promoted', 'count'],
      ['repeated', 'Repeating', 'count'],
      ['graduated', 'Graduated', 'count'],
      ['left', 'Left', 'count'],
      ['open', 'Not yet decided', 'count'],
    ),
    rows,
  };
}

async function graduations(tx, schoolId, q) {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  const rows = await tx.enrollment.findMany({
    where: {
      schoolId,
      academicYearId: year.id,
      outcome: 'GRADUATED',
      ...(q.classId && { classId: q.classId }),
    },
    include: { student: true, class: true },
    orderBy: [{ class: { name: 'asc' } }, { student: { firstName: 'asc' } }],
    take: ROW_LIMIT + 1,
  });
  return {
    subtitle: year.name,
    columns: cols(
      ['admissionNo', 'Admission no.'],
      ['name', 'Student'],
      ['class', 'Class'],
      ['date', 'Date'],
    ),
    rows: rows.map((e) => ({
      admissionNo: e.student.admissionNo,
      name: fullName(e.student),
      class: e.class.name,
      date: day(e.endDate),
    })),
  };
}

// ── Financial: the finance module's own figures, so the two can never disagree. ───────────────
const finance = createFinanceReports();
const fromFinance = (name, chart) => async (_tx, _schoolId, q, req) => {
  const data = await finance.report(req, name, q);
  return {
    ...(data.from && { range: { from: data.from, to: data.to } }),
    ...(chart && { chart }),
    columns: data.columns,
    rows: data.rows,
    totals: data.totals,
    currency: data.currency,
  };
};

async function studentStatement(tx, schoolId, q) {
  if (!q.search) throw ruleViolation('Type the admission number to see a statement');
  const student = await tx.student.findFirst({
    where: { schoolId, admissionNo: { equals: q.search, mode: 'insensitive' } },
  });
  if (!student) throw ruleViolation('No student has that admission number');
  const [invoices, payments] = await Promise.all([
    tx.invoice.findMany({ where: { schoolId, studentId: student.id, status: 'ISSUED' } }),
    tx.payment.findMany({
      where: { schoolId, studentId: student.id, status: 'CONFIRMED' },
      include: { refunds: true, method: true },
    }),
  ]);
  const lines = [
    ...invoices.map((i) => ({
      date: day(i.issueDate),
      what: 'Invoice',
      reference: i.number,
      cents: toCents(i.totalAmount),
    })),
    ...payments.map((p) => ({
      date: day(p.paidOn),
      what: `Payment (${p.method.name})`,
      reference: p.receiptNumber ?? '',
      cents: -toCents(p.amount),
    })),
    ...payments.flatMap((p) =>
      p.refunds.map((r) => ({
        date: day(r.createdAt),
        what: 'Refund',
        reference: p.receiptNumber ?? '',
        cents: toCents(r.amount),
      })),
    ),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.what.localeCompare(b.what));
  let balance = 0n;
  const rows = lines.map(({ cents, ...line }) => {
    balance += cents;
    return {
      ...line,
      charged: cents > 0n ? fromCents(cents) : '0.00',
      paid: cents < 0n ? fromCents(-cents) : '0.00',
      balance: fromCents(balance),
    };
  });
  return {
    subtitle: `${fullName(student)} (${student.admissionNo})`,
    searched: true,
    currency: await currencyOf(tx, schoolId),
    columns: cols(
      ['date', 'Date'],
      ['what', 'Entry'],
      ['reference', 'Reference'],
      ['charged', 'Charged', 'money'],
      ['paid', 'Paid', 'money'],
      ['balance', 'Balance', 'money'],
    ),
    rows,
    // A running balance must not be added up.
    totalColumns: ['charged', 'paid'],
  };
}

async function payrollSummary(tx, schoolId, q) {
  const r = await rangeOf(tx, schoolId, { ...q, from: q.from ?? `${today().slice(0, 4)}-01-01` });
  const rows = await tx.$queryRaw`
    SELECT to_char(r.period_start, 'YYYY-MM') AS label, count(p.id)::int AS staff,
           coalesce(sum(p.basic), 0)::text AS basic,
           coalesce(sum(p.allowances), 0)::text AS allowances,
           coalesce(sum(p.deductions), 0)::text AS deductions,
           coalesce(sum(p.net), 0)::text AS net,
           coalesce(sum((SELECT sum(y.amount) FROM salary_payments y
                          WHERE y.school_id = p.school_id AND y.payslip_id = p.id)), 0)::text AS paid
      FROM payroll_runs r
      JOIN payslips p ON p.school_id = r.school_id AND p.run_id = r.id
     WHERE r.school_id = ${uuid(schoolId)} AND r.status = 'FINALIZED'
       AND r.period_start BETWEEN ${r.from}::date AND ${r.to}::date
     GROUP BY 1 ORDER BY 1`;
  const money = ['basic', 'allowances', 'deductions', 'net', 'paid'];
  return {
    range: r,
    subtitle: 'Finalised payrolls',
    currency: await currencyOf(tx, schoolId),
    chart: { x: 'label', y: 'net' },
    columns: cols(
      ['label', 'Month'],
      ['staff', 'Payslips', 'count'],
      ['basic', 'Basic', 'money'],
      ['allowances', 'Allowances', 'money'],
      ['deductions', 'Deductions', 'money'],
      ['net', 'Net', 'money'],
      ['paid', 'Paid', 'money'],
    ),
    rows: rows.map((x) => ({
      ...x,
      ...Object.fromEntries(money.map((k) => [k, fromCents(toCents(x[k]))])),
    })),
  };
}

// ── Administrative ───────────────────────────────────────────────────────────────────────────
async function population(tx, schoolId) {
  const [students, staff] = await Promise.all([
    tx.student.groupBy({ by: ['status'], where: { schoolId, archivedAt: null }, _count: true }),
    tx.staffMember.groupBy({ by: ['status'], where: { schoolId, archivedAt: null }, _count: true }),
  ]);
  const part = (group, list) =>
    list.map((x) => ({ group, status: title(x.status), people: x._count }));
  return {
    columns: cols(['group', 'Group'], ['status', 'Status'], ['people', 'People', 'count']),
    rows: [...part('Students', students), ...part('Staff', staff)],
    noTotals: true,
  };
}

async function staffDistribution(tx, schoolId) {
  const rows = await tx.$queryRaw`
    SELECT coalesce(d.name, 'No department') AS label, s.category,
           count(*) FILTER (WHERE s.gender = 'FEMALE')::int AS female,
           count(*) FILTER (WHERE s.gender = 'MALE')::int AS male,
           count(*)::int AS total
      FROM staff_members s
      LEFT JOIN departments d ON d.school_id = s.school_id AND d.id = s.department_id
     WHERE s.school_id = ${uuid(schoolId)} AND s.archived_at IS NULL
       AND s.status NOT IN ('RESIGNED', 'TERMINATED', 'RETIRED')
     GROUP BY 1, 2 ORDER BY 1, 2`;
  return {
    columns: cols(
      ['label', 'Department'],
      ['category', 'Category'],
      ['female', 'Female', 'count'],
      ['male', 'Male', 'count'],
      ['total', 'Total', 'count'],
    ),
    rows: rows.map((x) => ({ ...x, category: title(x.category) })),
  };
}

async function teacherWorkload(tx, schoolId, q) {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  const rows = await tx.$queryRaw`
    SELECT u.full_name AS label,
           count(DISTINCT cs.class_id)::int AS classes,
           count(DISTINCT cs.subject_id)::int AS subjects,
           coalesce(max(t.lessons), 0)::int AS lessons
      FROM teacher_assignments a
      JOIN class_subjects cs ON cs.school_id = a.school_id AND cs.id = a.class_subject_id
      JOIN classes c ON c.school_id = cs.school_id AND c.id = cs.class_id
      JOIN school_memberships m ON m.school_id = a.school_id AND m.id = a.membership_id
      JOIN users u ON u.id = m.user_id
      LEFT JOIN (SELECT teacher_id, count(*) AS lessons FROM timetable_entries
                  WHERE school_id = ${uuid(schoolId)} AND academic_year_id = ${uuid(year.id)}
                  GROUP BY teacher_id) t ON t.teacher_id = a.membership_id
     WHERE a.school_id = ${uuid(schoolId)} AND c.academic_year_id = ${uuid(year.id)}
     GROUP BY a.membership_id, u.full_name ORDER BY u.full_name`;
  return {
    subtitle: year.name,
    chart: { x: 'label', y: 'lessons' },
    columns: cols(
      ['label', 'Teacher'],
      ['classes', 'Classes', 'count'],
      ['subjects', 'Subjects', 'count'],
      ['lessons', 'Lessons a week', 'count'],
    ),
    rows,
    noTotals: true,
  };
}

async function classCapacity(tx, schoolId, q) {
  const year = await yearOf(tx, schoolId, q.academicYearId);
  const classes = await tx.schoolClass.findMany({
    where: { schoolId, academicYearId: year.id, archivedAt: null },
    include: { enrollments: { where: { endDate: null }, select: { id: true } } },
    orderBy: { name: 'asc' },
  });
  return {
    subtitle: year.name,
    chart: { x: 'label', y: 'enrolled' },
    columns: cols(
      ['label', 'Class'],
      ['capacity', 'Capacity', 'count'],
      ['enrolled', 'Enrolled', 'count'],
      ['free', 'Free places', 'number'],
      ['used', 'Used %', 'percent'],
    ),
    rows: classes.map((c) => ({
      label: c.name,
      capacity: c.capacity ?? 0,
      enrolled: c.enrollments.length,
      free: c.capacity === null ? null : c.capacity - c.enrollments.length,
      used: percent(c.enrollments.length, c.capacity),
    })),
  };
}

async function libraryUse(tx, schoolId, q) {
  const r = await rangeOf(tx, schoolId, q);
  const rows = await tx.$queryRaw`
    SELECT b.title AS label,
           count(DISTINCT c.id)::int AS copies,
           count(DISTINCT c.id) FILTER (WHERE c.status = 'ON_LOAN')::int AS "onLoan",
           count(l.id)::int AS loans
      FROM books b
      JOIN book_copies c ON c.school_id = b.school_id AND c.book_id = b.id
      LEFT JOIN library_loans l ON l.school_id = c.school_id AND l.copy_id = c.id
           AND l.loaned_on BETWEEN ${r.from}::date AND ${r.to}::date
     WHERE b.school_id = ${uuid(schoolId)}
     GROUP BY b.id, b.title ORDER BY loans DESC, b.title LIMIT ${ROW_LIMIT + 1}`;
  return {
    range: r,
    chart: { x: 'label', y: 'loans' },
    columns: cols(
      ['label', 'Title'],
      ['copies', 'Copies', 'count'],
      ['onLoan', 'Out now', 'count'],
      ['loans', 'Loans in period', 'count'],
    ),
    rows,
  };
}

async function inventoryStatus(tx, schoolId) {
  const items = await tx.inventoryItem.findMany({
    where: { schoolId, archivedAt: null },
    include: { category: true },
    orderBy: { name: 'asc' },
    take: ROW_LIMIT + 1,
  });
  return {
    columns: cols(
      ['code', 'Code'],
      ['name', 'Item'],
      ['category', 'Category'],
      ['unit', 'Unit'],
      ['onHand', 'In stock', 'number'],
      ['minStock', 'Minimum', 'number'],
      ['state', 'State'],
    ),
    noTotals: true,
    rows: items.map((i) => ({
      code: i.code,
      name: i.name,
      category: i.category?.name ?? '',
      unit: i.unit,
      onHand: i.onHand,
      minStock: i.minStock,
      state: i.minStock > 0 && i.onHand <= i.minStock ? 'Low' : 'OK',
    })),
  };
}

async function transportUse(tx, schoolId) {
  const routes = await tx.transportRoute.findMany({
    where: { schoolId, archivedAt: null },
    include: {
      vehicle: true,
      transportAssignmentRoute: { where: { endDate: null }, select: { id: true } },
    },
    orderBy: { name: 'asc' },
  });
  return {
    chart: { x: 'label', y: 'riders' },
    columns: cols(
      ['label', 'Route'],
      ['vehicle', 'Vehicle'],
      ['seats', 'Seats', 'count'],
      ['riders', 'Riders', 'count'],
      ['used', 'Used %', 'percent'],
    ),
    rows: routes.map((x) => ({
      label: x.name,
      vehicle: x.vehicle?.plate ?? '',
      seats: x.vehicle?.capacity ?? 0,
      riders: x.transportAssignmentRoute.length,
      used: percent(x.transportAssignmentRoute.length, x.vehicle?.capacity),
    })),
  };
}

// ── The catalogue ────────────────────────────────────────────────────────────────────────────
const YEAR = 'academicYearId';
const PERIOD = ['from', 'to'];
const MARK_FILTERS = [YEAR, 'termId', 'classId', 'subjectId'];
const STUDENTS = ['students.read.all'];
const RESULTS = ['results.read', 'students.read.all'];
const MONEY = ['finance.reports.read'];

/** `confidential` reports are never kept on a device. */
const def = (key, group, name, needs, filters, build, extra = {}) => ({
  key,
  group,
  name,
  needs,
  filters,
  build,
  ...extra,
});
const fin = (key, name, filters, source, chart) =>
  def(key, 'Financial', name, MONEY, filters, fromFinance(source, chart), { confidential: true });

export const REPORTS = Object.freeze([
  def(
    'enrolment',
    'Academic',
    'Student enrolment',
    STUDENTS,
    [YEAR, 'classId', 'studentStatus', 'search'],
    enrolmentList,
  ),
  def(
    'enrolment-grade',
    'Academic',
    'Enrolment by grade and gender',
    STUDENTS,
    [YEAR],
    enrolmentBy('Grade', Prisma.sql`g.name`),
  ),
  def(
    'enrolment-class',
    'Academic',
    'Enrolment by class and gender',
    STUDENTS,
    [YEAR, 'classId'],
    enrolmentBy('Class', Prisma.sql`c.name`),
  ),
  def('enrolment-trend', 'Academic', 'Enrolment trend', STUDENTS, [], enrolmentTrend),
  def(
    'attendance-trend',
    'Academic',
    'Attendance trend',
    ['attendance.review'],
    [...PERIOD, 'termId', 'classId'],
    attendanceTrend,
  ),
  def(
    'class-performance',
    'Academic',
    'Academic performance by class',
    RESULTS,
    MARK_FILTERS,
    averages('Class', Prisma.sql`c.name`),
  ),
  def(
    'subject-performance',
    'Academic',
    'Subject performance',
    RESULTS,
    MARK_FILTERS,
    averages('Subject', Prisma.sql`su.name`),
  ),
  def(
    'exam-results',
    'Academic',
    'Examination results',
    RESULTS,
    [...MARK_FILTERS, 'search'],
    examResults,
  ),
  def('promotions', 'Academic', 'Promotions', STUDENTS, [YEAR, 'classId'], promotions),
  def('graduations', 'Academic', 'Graduations', STUDENTS, [YEAR, 'classId'], graduations),

  fin('collections', 'Fee collection', PERIOD, 'collections', { x: 'label', y: 'total' }),
  fin('outstanding', 'Outstanding fees', [], 'outstanding'),
  fin('income', 'Income and expenses', PERIOD, 'income', { x: 'label', y: 'net' }),
  fin('expenses', 'Expenses by category', PERIOD, 'expenses', { x: 'label', y: 'total' }),
  fin('methods', 'Payment methods', PERIOD, 'methods', { x: 'label', y: 'total' }),
  fin('discounts', 'Discounts and waivers', [YEAR], 'discounts'),
  fin('scholarships', 'Scholarships', [YEAR], 'scholarships'),
  def(
    'statement',
    'Financial',
    'Student financial statement',
    MONEY,
    ['search'],
    studentStatement,
    { confidential: true },
  ),
  def('payroll', 'Financial', 'Payroll summary', ['payroll.read'], PERIOD, payrollSummary, {
    confidential: true,
  }),

  def(
    'population',
    'Administrative',
    'School population',
    ['students.read.all', 'staff.read'],
    [],
    population,
  ),
  def('staff', 'Administrative', 'Staff distribution', ['staff.read'], [], staffDistribution),
  def(
    'workload',
    'Administrative',
    'Teacher workload',
    ['staff.read', 'academics.read'],
    [YEAR],
    teacherWorkload,
  ),
  def(
    'capacity',
    'Administrative',
    'Class capacity',
    ['academics.read', 'students.read.all'],
    [YEAR],
    classCapacity,
  ),
  def('library', 'Administrative', 'Library use', ['library.manage'], [...PERIOD], libraryUse),
  def('inventory', 'Administrative', 'Inventory status', ['inventory.read'], [], inventoryStatus),
  def('transport', 'Administrative', 'Transport use', ['transport.read'], [], transportUse),
]);
