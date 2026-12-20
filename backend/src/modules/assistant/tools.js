// The only things the assistant can do. Each tool is a plain backend function that checks the
// caller's own permissions, reads through the caller's own school transaction, returns the least
// data that answers the question, and only ever reads. There is no tool that writes.
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError.js';
import { REPORTS } from '../reports/definitions.js';
import { runReport } from '../reports/reports.routes.js';
import { attentionOf } from './attention.js';

// Reports that count groups (a grade, a month, a method). Everything that lists people — students,
// teachers, payslips, statements, outstanding balances — is left out on purpose.
export const AGGREGATE_REPORTS = Object.freeze([
  'enrolment-grade',
  'enrolment-class',
  'enrolment-trend',
  'attendance-trend',
  'class-performance',
  'subject-performance',
  'promotions',
  'collections',
  'income',
  'expenses',
  'methods',
  'population',
  'staff',
  'capacity',
  'library',
  'inventory',
  'transport',
]);

const ROWS_FOR_MODEL = 40;
const MIN_GROUP = 5;
// Figures about how well a group did say too much about a group of one or two children.
const SMALL_GROUP_HIDDEN = ['average', 'highest', 'lowest'];

/** Replaces control and line-separator characters. Line breaks stay only when asked for. */
export function stripControl(text, keepBreaks = false) {
  let out = '';
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    const control = c < 32 || (c >= 127 && c <= 159) || c === 0x2028 || c === 0x2029;
    out += control && !(keepBreaks && (c === 10 || c === 9)) ? ' ' : ch;
  }
  return out;
}

/** Free text typed by school staff is cut down so that it cannot carry instructions of any size. */
export const plain = (value, max = 60) =>
  stripControl(value).replace(/\s+/g, ' ').trim().slice(0, max);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const id = z.string().uuid();
const reportArgs = z
  .object({
    key: z.enum(AGGREGATE_REPORTS),
    from: day.optional(),
    to: day.optional(),
    academicYearId: id.optional(),
    termId: id.optional(),
    classId: id.optional(),
    subjectId: id.optional(),
  })
  .strict();

const may = (auth, report) => report.needs.every((p) => auth.permissions.has(p));
const aggregateReports = (auth) =>
  REPORTS.filter((r) => AGGREGATE_REPORTS.includes(r.key) && may(auth, r));

export function forModel(report) {
  const columns = report.columns.map((c) => ({ key: c.key, label: plain(c.label), type: c.type }));
  const hasGroupSize = report.columns.some((c) => c.key === 'students');
  const rows = report.rows.slice(0, ROWS_FOR_MODEL).map((row) => {
    const out = {};
    let hidden = false;
    for (const c of report.columns) {
      let v = row[c.key];
      if (hasGroupSize && SMALL_GROUP_HIDDEN.includes(c.key) && Number(row.students) < MIN_GROUP) {
        v = null;
        hidden = true;
      }
      out[c.key] = typeof v === 'string' ? plain(v) : (v ?? null);
    }
    return hidden ? { ...out, note: `fewer than ${MIN_GROUP} students: results hidden` } : out;
  });
  return {
    report: plain(report.name),
    period: report.range ?? undefined,
    currency: report.currency ?? undefined,
    columns,
    rows,
    rowsShown: rows.length,
    rowsInReport: report.rows.length,
    totals: report.totals,
    generatedAt: report.generatedAt,
  };
}

export const TOOLS = Object.freeze([
  {
    name: 'list_reports',
    description:
      'Lists the school figures this user may ask about (reports), with the filters each takes.',
    parameters: { type: 'object', properties: {} },
    args: z.object({}).strict(),
    available: () => true,
    async run({ req }) {
      return {
        reports: aggregateReports(req.auth).map((r) => ({
          key: r.key,
          name: r.name,
          filters: r.filters,
        })),
      };
    },
  },
  {
    name: 'get_report',
    description:
      'Reads one school report as totals and groups (never individual students or staff). Use list_reports for the keys. Dates are YYYY-MM-DD.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', enum: AGGREGATE_REPORTS },
        from: { type: 'string', description: 'Start date, YYYY-MM-DD' },
        to: { type: 'string', description: 'End date, YYYY-MM-DD' },
        academicYearId: { type: 'string' },
        termId: { type: 'string' },
        classId: { type: 'string' },
        subjectId: { type: 'string' },
      },
      required: ['key'],
    },
    args: reportArgs,
    available: (auth) => aggregateReports(auth).length > 0,
    async run({ req, args }) {
      const { key, ...filters } = args;
      const def = REPORTS.find((r) => r.key === key);
      if (!may(req.auth, def))
        throw new ApiError(403, 'FORBIDDEN', 'This user may not read that report');
      if (filters.from && filters.to && filters.from > filters.to) {
        throw new ApiError(422, 'BUSINESS_RULE_VIOLATION', 'The period ends before it starts');
      }
      return forModel(await runReport(req, def, filters));
    },
  },
  {
    name: 'attention_summary',
    description:
      'Counts of things that may need an administrator to look (rule-based flags, for a person to review). Gives numbers only.',
    parameters: { type: 'object', properties: {} },
    args: z.object({}).strict(),
    available: () => true,
    async run({ req }) {
      return {
        flags: (await attentionOf(req)).map(({ key, label, count }) => ({ key, label, count })),
      };
    },
  },
]);

export const toolsFor = (auth) => TOOLS.filter((t) => t.available(auth));
