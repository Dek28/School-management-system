/**
 * Financial reports. Every figure is added up in BigInt cents from the recorded rows, so a report
 * reconciles exactly with the invoices, payments and expenses behind it. "Money received" means
 * confirmed payments only: pending, rejected and reversed ones are not income.
 */
import { formatMoney, fromCents, sumCents, toCents } from '@sms/shared';
import { mapDbError } from '../academics/academics.service.js';
import { today, toDate } from '../students/core.js';
import { buildWorkbook, safeText } from '../students/xlsx.js';
import { balanceCents, currencyOf, dayString, studentName } from './core.js';

/** The Monday of the week, the month, or the day itself. */
export function periodOf(date, group) {
  if (group === 'month') return date.slice(0, 7);
  if (group === 'week') {
    const d = toDate(date);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return dayString(d);
  }
  return date;
}

/** Adds `cents` into named columns of the row for `key`. */
function tally() {
  const rows = new Map();
  return {
    add(key, label, amounts) {
      const row = rows.get(key) ?? { key, label };
      for (const [column, cents] of Object.entries(amounts)) {
        row[column] = (row[column] ?? 0n) + cents;
      }
      rows.set(key, row);
    },
    rows: () => [...rows.values()].sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export function createFinanceReports() {
  async function range(q) {
    const to = q.to ?? today();
    const from = q.from ?? `${to.slice(0, 7)}-01`;
    return { from, to, gte: toDate(from), lte: toDate(to) };
  }

  const confirmed = (tx, schoolId, r) =>
    tx.payment.findMany({
      where: { schoolId, status: 'CONFIRMED', paidOn: { gte: r.gte, lte: r.lte } },
      include: { method: true },
    });

  const refundsIn = (tx, schoolId, r) =>
    tx.refund.findMany({
      where: {
        schoolId,
        createdAt: { gte: r.gte, lt: new Date(r.lte.getTime() + 86_400_000) },
      },
      include: { method: true },
    });

  const yearFilter = async (tx, schoolId, academicYearId) => {
    if (academicYearId) return academicYearId;
    const year = await tx.academicYear.findFirst({ where: { schoolId, status: 'ACTIVE' } });
    return year?.id;
  };

  const builders = {
    async collections(tx, schoolId, q) {
      const r = await range(q);
      const t = tally();
      for (const p of await confirmed(tx, schoolId, r)) {
        const key = periodOf(dayString(p.paidOn), q.group);
        const cents = toCents(p.amount);
        const column =
          { CASH: 'cash', BANK: 'bank', MOBILE_MONEY: 'mobile' }[p.method.kind] ?? 'other';
        t.add(key, key, {
          cash: 0n,
          bank: 0n,
          mobile: 0n,
          other: 0n,
          total: cents,
          [column]: cents,
        });
      }
      return {
        range: r,
        columns: [
          ['label', q.group === 'week' ? 'Week starting' : q.group === 'month' ? 'Month' : 'Date'],
          ['cash', 'Cash', 'money'],
          ['bank', 'Bank', 'money'],
          ['mobile', 'Mobile money', 'money'],
          ['other', 'Other', 'money'],
          ['total', 'Total', 'money'],
        ],
        rows: t.rows(),
      };
    },

    async methods(tx, schoolId, q) {
      const r = await range(q);
      const t = tally();
      for (const p of await confirmed(tx, schoolId, r)) {
        t.add(p.method.name, p.method.name, { count: 1n, total: toCents(p.amount) });
      }
      return {
        range: r,
        columns: [
          ['label', 'Payment method'],
          ['count', 'Payments', 'count'],
          ['total', 'Received (recorded manually)', 'money'],
        ],
        rows: t.rows(),
      };
    },

    async outstanding(tx, schoolId) {
      const invoices = await tx.invoice.findMany({
        where: { schoolId, status: 'ISSUED' },
        include: { student: true },
      });
      const t = tally();
      for (const i of invoices) {
        const balance = balanceCents(i);
        if (balance <= 0n) continue;
        const overdue = dayString(i.dueDate) < today() ? balance : 0n;
        t.add(i.studentId, `${studentName(i.student)} (${i.student.admissionNo})`, {
          invoices: 1n,
          balance,
          overdue,
        });
      }
      return {
        columns: [
          ['label', 'Student'],
          ['invoices', 'Open invoices', 'count'],
          ['balance', 'Outstanding', 'money'],
          ['overdue', 'Of which overdue', 'money'],
        ],
        rows: t.rows().sort((a, b) => a.label.localeCompare(b.label)),
      };
    },

    async income(tx, schoolId, q) {
      const r = await range(q);
      const t = tally();
      const add = (date, column, cents) => {
        const key = periodOf(date, q.group);
        t.add(key, key, {
          received: 0n,
          refunded: 0n,
          expenses: 0n,
          net: column === 'received' ? cents : -cents,
          [column]: cents,
        });
      };
      for (const p of await confirmed(tx, schoolId, r))
        add(dayString(p.paidOn), 'received', toCents(p.amount));
      for (const x of await refundsIn(tx, schoolId, r))
        add(dayString(x.createdAt), 'refunded', toCents(x.amount));
      const expenses = await tx.expense.findMany({
        where: { schoolId, status: 'APPROVED', spentOn: { gte: r.gte, lte: r.lte } },
      });
      for (const e of expenses) add(dayString(e.spentOn), 'expenses', toCents(e.amount));
      return {
        range: r,
        columns: [
          ['label', 'Period'],
          ['received', 'Fees received', 'money'],
          ['refunded', 'Refunded', 'money'],
          ['expenses', 'Expenses', 'money'],
          ['net', 'Net', 'money'],
        ],
        rows: t.rows(),
      };
    },

    async expenses(tx, schoolId, q) {
      const r = await range(q);
      const rows = await tx.expense.findMany({
        where: { schoolId, status: 'APPROVED', spentOn: { gte: r.gte, lte: r.lte } },
        include: { category: true },
      });
      const t = tally();
      for (const e of rows) {
        t.add(e.category.name, e.category.name, { count: 1n, total: toCents(e.amount) });
      }
      return {
        range: r,
        columns: [
          ['label', 'Category'],
          ['count', 'Expenses', 'count'],
          ['total', 'Amount', 'money'],
        ],
        rows: t.rows(),
      };
    },

    async expected(tx, schoolId, q) {
      const academicYearId = await yearFilter(tx, schoolId, q.academicYearId);
      const invoices = academicYearId
        ? await tx.invoice.findMany({ where: { schoolId, academicYearId, status: 'ISSUED' } })
        : [];
      const terms = await tx.term.findMany({ where: { schoolId } });
      const names = new Map(terms.map((t) => [t.id, t.name]));
      const t = tally();
      for (const i of invoices) {
        const label = i.termId ? names.get(i.termId) : 'Whole year / one-off';
        t.add(label, label, {
          expected: toCents(i.totalAmount),
          collected: toCents(i.paidAmount),
          outstanding: balanceCents(i),
        });
      }
      return {
        columns: [
          ['label', 'Period'],
          ['expected', 'Expected', 'money'],
          ['collected', 'Collected', 'money'],
          ['outstanding', 'Outstanding', 'money'],
        ],
        rows: t.rows(),
      };
    },

    scholarships: (tx, schoolId, q) => reductions(tx, schoolId, q, ['SCHOLARSHIP']),
    discounts: (tx, schoolId, q) => reductions(tx, schoolId, q, ['DISCOUNT', 'WAIVER']),
  };

  async function reductions(tx, schoolId, q, types) {
    const academicYearId = await yearFilter(tx, schoolId, q.academicYearId);
    const lines = academicYearId
      ? await tx.invoiceLine.findMany({
          where: {
            schoolId,
            lineType: { in: types },
            invoice: { academicYearId, status: 'ISSUED' },
          },
          include: { invoice: { include: { student: true } }, feeCategory: true },
        })
      : [];
    const t = tally();
    for (const l of lines) {
      const s = l.invoice.student;
      const kind = l.lineType[0] + l.lineType.slice(1).toLowerCase();
      const key = `${studentName(s)}|${s.admissionNo}|${l.feeCategory.name}|${kind}`;
      t.add(key, `${studentName(s)} (${s.admissionNo})`, { total: toCents(l.amount) });
      const row = t.rows().find((x) => x.key === key);
      row.category = l.feeCategory.name;
      row.kind = kind;
    }
    return {
      columns: [
        ['label', 'Student'],
        ['category', 'Fee'],
        ['kind', 'Type'],
        ['total', 'Amount', 'money'],
      ],
      rows: t.rows(),
    };
  }

  /** Money columns become strings and are totalled; counts become numbers. */
  function finish(name, currency, { columns, rows, range: r }) {
    const totals = {};
    for (const [key, , type] of columns) {
      if (!type) continue;
      const sum = sumCents(rows.map((row) => fromCents(row[key] ?? 0n)));
      totals[key] = type === 'money' ? fromCents(sum) : Number(sum / 100n);
    }
    return {
      name,
      currency,
      ...(r && { from: r.from, to: r.to }),
      columns: columns.map(([key, label, type]) => ({ key, label, type: type ?? 'text' })),
      rows: rows.map((row) =>
        Object.fromEntries(
          columns.map(([key, , type]) => [
            key,
            type === 'money'
              ? fromCents(row[key] ?? 0n)
              : type === 'count'
                ? Number(row[key] ?? 0n)
                : row[key],
          ]),
        ),
      ),
      totals,
    };
  }

  const report = (req, name, query) =>
    req
      .tenant(async (tx) => {
        const { schoolId } = req.auth;
        const built = await builders[name](tx, schoolId, query);
        return finish(name, await currencyOf(tx, schoolId), built);
      })
      .catch((err) => {
        throw mapDbError(err);
      });

  /** The same figures as a spreadsheet. Amounts are written as text so that nothing is rounded. */
  async function toWorkbook(data) {
    const header = data.columns.map((c) => c.label);
    const cell = (c, v) => (c.type === 'money' ? formatMoney(v) : safeText(String(v ?? '')));
    const body = data.rows.map((row) => data.columns.map((c) => cell(c, row[c.key])));
    const total = data.columns.map((c, i) =>
      i === 0 ? 'Total' : data.totals[c.key] !== undefined ? cell(c, data.totals[c.key]) : '',
    );
    return buildWorkbook([{ name: data.name, rows: [header, ...body, total] }]);
  }

  return { report, toWorkbook };
}
