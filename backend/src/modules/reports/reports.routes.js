/**
 * The reporting centre. Seeing a report needs the permissions of the data in it; taking it out as
 * a file also needs `reports.export`, and every export is written to the audit log.
 */
import { fromCents, sumCents, toCents } from '@sms/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { audit, id, isoDay, notFound } from '../hr/common.js';
import { REPORTS, ROW_LIMIT } from './definitions.js';
import { FORMATS } from './export.js';

const query = z
  .object({
    from: isoDay,
    to: isoDay,
    academicYearId: id,
    termId: id,
    classId: id,
    subjectId: id,
    studentStatus: z.enum(['ACTIVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED']),
    search: z.string().trim().max(80),
    format: z.enum(['json', ...Object.keys(FORMATS)]),
  })
  .partial()
  .strict();

const allowed = (auth, report) => report.needs.every((p) => auth.permissions.has(p));
const forbidden = () => new ApiError(403, 'FORBIDDEN', 'You do not have permission to do this');

function totalsOf(built, rows) {
  if (built.noTotals) return {};
  return Object.fromEntries(
    built.columns
      .filter((c) => c.type === 'money' || c.type === 'count')
      .filter((c) => !built.totalColumns || built.totalColumns.includes(c.key))
      .map((c) => [
        c.key,
        c.type === 'money'
          ? fromCents(sumCents(rows.map((r) => r[c.key])))
          : Number(rows.reduce((t, r) => t + toCents(String(r[c.key] ?? 0)), 0n) / 100n),
      ]),
  );
}

/** Search on reports that did not already narrow their rows in the database. */
const matching = (built, search) => {
  if (!search || built.searched) return built.rows;
  const needle = search.toLowerCase();
  return built.rows.filter((r) =>
    built.columns.some(
      (c) =>
        c.type === 'text' &&
        String(r[c.key] ?? '')
          .toLowerCase()
          .includes(needle),
    ),
  );
};

export async function runReport(req, def, filters) {
  const built = await req.tenant((tx) => def.build(tx, req.auth.schoolId, filters, req));
  const found = matching(built, filters.search);
  const rows = found.slice(0, ROW_LIMIT);
  const truncated = found.length > ROW_LIMIT;
  return {
    key: def.key,
    name: def.name,
    subtitle: built.subtitle ?? null,
    range: built.range ? { from: built.range.from, to: built.range.to } : null,
    currency: built.currency ?? null,
    chart: built.chart ?? null,
    columns: built.columns,
    rows,
    // Totals of a cut-off list would not reconcile, so none are given.
    totals: truncated ? {} : built.totals && !filters.search ? built.totals : totalsOf(built, rows),
    truncated,
    confidential: Boolean(def.confidential),
    generatedAt: new Date().toISOString(),
  };
}

export function createReportRoutes({ authenticate }) {
  const router = Router();
  router.use(authenticate, requireSchool);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  router.get(
    '/',
    handle(async (req, res) =>
      sendOk(
        res,
        REPORTS.filter((r) => allowed(req.auth, r)).map((r) => ({
          key: r.key,
          group: r.group,
          name: r.name,
          filters: r.filters,
        })),
      ),
    ),
  );

  router.get(
    '/:key',
    validate({ params: z.object({ key: z.string().max(40) }).strict(), query }),
    handle(async (req, res) => {
      const def = REPORTS.find((r) => r.key === req.validated.params.key);
      if (!def) throw notFound('Report');
      if (!allowed(req.auth, def)) throw forbidden();
      const { format = 'json', ...filters } = req.validated.query;
      if (format !== 'json' && !req.auth.permissions.has('reports.export')) throw forbidden();
      if (filters.from && filters.to && filters.from > filters.to) {
        throw new ApiError(422, 'BUSINESS_RULE_VIOLATION', 'The period ends before it starts');
      }
      const report = await runReport(req, def, filters);
      if (format === 'json') return sendOk(res, report);

      const school = await req.tenant(async (tx) => {
        await audit(
          tx,
          req,
          'reports.exported',
          'report',
          { id: req.auth.schoolId },
          {
            metadata: { report: def.key, format, rows: report.rows.length, filters },
          },
        );
        return tx.school.findFirst({ where: { id: req.auth.schoolId }, select: { name: true } });
      });
      const bytes = await FORMATS[format].write(report, school?.name ?? 'School');
      res.set({
        'Content-Type': FORMATS[format].type,
        'Content-Disposition': `attachment; filename="${def.key}.${format}"`,
      });
      return res.send(bytes);
    }),
  );

  return router;
}
