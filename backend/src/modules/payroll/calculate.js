/**
 * The whole payroll arithmetic, in whole cents. Pure: the same inputs always give the same payslip.
 * Nothing here knows any tax or statutory rule; every allowance and deduction is one the school
 * configured or entered.
 */
import { fromCents, percentOf, toCents } from '@sms/shared';

/**
 * @param basic    decimal string
 * @param items    [{ name, kind: 'ALLOWANCE'|'DEDUCTION', method: 'FIXED'|'PERCENT_OF_BASIC', value }]
 * @param oneOffs  [{ name, kind, amount }] entered for this period only
 */
export function payslipFor({ basic, items = [], oneOffs = [] }) {
  const base = toCents(basic);
  const lines = [
    ...items.map((i) => ({
      name: i.name,
      kind: i.kind,
      method: i.method,
      value: fromCents(toCents(i.value)),
      amount: fromCents(
        i.method === 'PERCENT_OF_BASIC' ? percentOf(base, String(i.value)) : toCents(i.value),
      ),
    })),
    ...oneOffs.map((o) => ({
      name: o.name,
      kind: o.kind,
      method: 'ONE_OFF',
      value: fromCents(toCents(o.amount)),
      amount: fromCents(toCents(o.amount)),
    })),
  ];
  const total = (kind) =>
    lines.filter((l) => l.kind === kind).reduce((t, l) => t + toCents(l.amount), 0n);
  const allowances = total('ALLOWANCE');
  const deductions = total('DEDUCTION');
  const net = base + allowances - deductions;
  return {
    basic: fromCents(base),
    allowances: fromCents(allowances),
    deductions: fromCents(deductions),
    net: fromCents(net),
    negative: net < 0n,
    lines,
  };
}
