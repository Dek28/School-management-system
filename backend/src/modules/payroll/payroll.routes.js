/**
 * Salaries, payroll runs, payslips and payments. Online only: nothing here is ever downloaded for
 * offline use. Amounts stay out of the audit log; the records themselves are the history and the
 * database refuses to rewrite them.
 */
import { fromCents, toCents } from '@sms/shared';
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { currencyOf } from '../finance/core.js';
import { LEFT } from '../staff/staff.validation.js';
import { ruleViolation, toDate, today } from '../students/core.js';
import {
  amount,
  audit,
  day,
  id,
  idParams,
  isoDay,
  lock,
  name,
  notFound,
  optional,
  personName,
  schoolRouter,
  stale,
  versionBody,
} from '../hr/common.js';
import { payslipFor } from './calculate.js';

const KINDS = ['ALLOWANCE', 'DEDUCTION'];
const money = (v) => fromCents(toCents(v));

const componentBody = z
  .object({
    name: name(80),
    kind: z.enum(KINDS),
    method: z.enum(['FIXED', 'PERCENT_OF_BASIC']),
    value: amount,
  })
  .strict()
  .refine(
    (v) => v.method !== 'PERCENT_OF_BASIC' || toCents(v.value) <= 10000n,
    'A percentage cannot exceed 100',
  );
const structureBody = z.object({ name: name(80), componentIds: z.array(id).max(20) }).strict();
const salaryBody = z
  .object({ staffId: id, basic: amount, structureId: id.nullish(), effectiveFrom: isoDay })
  .strict();
const runBody = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).strict();
const inputBody = z.object({ staffId: id, name: name(80), kind: z.enum(KINDS), amount }).strict();
const paymentBody = z
  .object({
    amount: z.string().regex(/^-?\d{1,10}(\.\d{1,2})?$/),
    method: z.enum(['CASH', 'BANK', 'MOBILE_MONEY', 'OTHER']),
    reference: optional(80),
    reason: optional(200),
    paidOn: isoDay,
  })
  .strict();

const presentRun = (r, slips = []) => ({
  id: r.id,
  periodStart: day(r.periodStart),
  periodEnd: day(r.periodEnd),
  currency: r.currency,
  status: r.status,
  calculatedById: r.calculatedById,
  calculatedAt: r.calculatedAt.toISOString(),
  approvedAt: r.approvedAt?.toISOString() ?? null,
  finalizedAt: r.finalizedAt?.toISOString() ?? null,
  version: r.version,
  employees: slips.length,
  net: fromCents(slips.reduce((t, s) => t + toCents(s.net), 0n)),
});
const paidOf = (slip) => slip.salaryPaymentPayslip.reduce((t, p) => t + toCents(p.amount), 0n);
const presentSlip = (s) => ({
  id: s.id,
  runId: s.runId,
  staffId: s.staffId,
  employeeNo: s.employeeNo,
  staffName: s.staffName,
  department: s.department,
  basic: money(s.basic),
  allowances: money(s.allowances),
  deductions: money(s.deductions),
  net: money(s.net),
  lines: s.lines,
  paid: fromCents(paidOf(s)),
  payments: s.salaryPaymentPayslip.map((p) => ({
    id: p.id,
    amount: money(p.amount),
    method: p.method,
    reference: p.reference,
    reason: p.reason,
    paidOn: day(p.paidOn),
  })),
});
const SLIP_INCLUDE = { salaryPaymentPayslip: { orderBy: { createdAt: 'asc' } } };

/** Rebuilds every payslip of a draft from current salaries, components and one-off items. */
async function calculate(tx, schoolId, run) {
  const [staff, salaries, structures, components, inputs] = await Promise.all([
    tx.staffMember.findMany({
      where: {
        schoolId,
        archivedAt: null,
        employmentDate: { lte: run.periodEnd },
        OR: [{ status: { notIn: LEFT } }, { statusChangedAt: { gte: run.periodStart } }],
      },
      include: { department: true },
      orderBy: { employeeNo: 'asc' },
    }),
    tx.staffSalary.findMany({
      where: { schoolId, effectiveFrom: { lte: run.periodEnd } },
      orderBy: { effectiveFrom: 'desc' },
    }),
    tx.salaryStructure.findMany({ where: { schoolId } }),
    tx.payComponent.findMany({ where: { schoolId, archivedAt: null } }),
    tx.payrollInput.findMany({
      where: { schoolId, runId: run.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const warnings = [];
  const slips = [];
  for (const s of staff) {
    const who = personName(s);
    const salary = salaries.find((x) => x.staffId === s.id);
    if (!salary) {
      warnings.push(`${who}: no salary is set, so there is no payslip`);
      continue;
    }
    if (s.status !== 'ACTIVE') {
      warnings.push(`${who}: status is ${s.status}; the full salary is calculated`);
    }
    if (s.employmentDate > run.periodStart) {
      warnings.push(`${who}: joined during the period; nothing is pro-rated`);
    }
    const ids = structures.find((x) => x.id === salary.structureId)?.items ?? [];
    const { negative, ...slip } = payslipFor({
      basic: String(salary.basic),
      items: ids
        .map((componentId) => components.find((c) => c.id === componentId))
        .filter(Boolean)
        .map((c) => ({ name: c.name, kind: c.kind, method: c.method, value: String(c.value) })),
      oneOffs: inputs
        .filter((i) => i.staffId === s.id)
        .map((i) => ({ name: i.name, kind: i.kind, amount: String(i.amount) })),
    });
    if (negative) throw ruleViolation(`${who}: deductions are larger than the pay`);
    slips.push({
      schoolId,
      runId: run.id,
      staffId: s.id,
      employeeNo: s.employeeNo,
      staffName: who,
      department: s.department?.name ?? null,
      ...slip,
    });
  }
  await tx.payslip.deleteMany({ where: { schoolId, runId: run.id } });
  if (slips.length) await tx.payslip.createMany({ data: slips });
  return warnings;
}

export function createPayrollRoutes({ authenticate }) {
  const { router, send } = schoolRouter(authenticate);
  const read = [requirePermission('payroll.read')];
  const prepare = [requirePermission('payroll.prepare')];
  const approve = [requirePermission('payroll.approve')];
  const pay = [requirePermission('payroll.pay')];

  // ── Rules ──────────────────────────────────────────────────────────────────────────────────
  send('get', '/components', read, {}, async (tx, req) => {
    const rows = await tx.payComponent.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      method: c.method,
      value: money(c.value),
      version: c.version,
    }));
  });
  send(
    'post',
    '/components',
    prepare,
    { body: componentBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const data = req.validated.body;
      if (await tx.payComponent.findFirst({ where: { schoolId, name: data.name } })) {
        throw ruleViolation('A component with that name already exists');
      }
      const row = await tx.payComponent.create({ data: { schoolId, ...data } });
      await audit(tx, req, 'payroll.component.created', 'pay_component', row);
      return { id: row.id, ...data };
    },
    201,
  );
  const archiving = { params: idParams, body: versionBody };
  send('post', '/components/:id/archive', prepare, archiving, async (tx, req) => {
    const where = { schoolId: req.auth.schoolId, id: req.validated.params.id };
    const { count } = await tx.payComponent.updateMany({
      where: { ...where, version: req.validated.body.version },
      data: { archivedAt: new Date(), version: { increment: 1 } },
    });
    if (!count) throw stale();
    await audit(tx, req, 'payroll.component.archived', 'pay_component', { id: where.id });
    return { archived: true };
  });
  send('get', '/structures', read, {}, async (tx, req) => {
    const rows = await tx.salaryStructure.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((s) => ({ id: s.id, name: s.name, componentIds: s.items }));
  });
  send(
    'post',
    '/structures',
    prepare,
    { body: structureBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const { name: title, componentIds } = req.validated.body;
      const ids = [...new Set(componentIds)];
      const found = await tx.payComponent.count({
        where: { schoolId, id: { in: ids }, archivedAt: null },
      });
      if (found !== ids.length) throw ruleViolation('An allowance or deduction does not exist');
      if (await tx.salaryStructure.findFirst({ where: { schoolId, name: title } })) {
        throw ruleViolation('A structure with that name already exists');
      }
      const row = await tx.salaryStructure.create({
        data: { schoolId, name: title, items: ids },
      });
      await audit(tx, req, 'payroll.structure.created', 'salary_structure', row);
      return { id: row.id, name: title, componentIds: ids };
    },
    201,
  );

  // ── Salaries (history: a change is a new record) ───────────────────────────────────────────
  send('get', '/salaries', read, {}, async (tx, req) => {
    const rows = await tx.staffSalary.findMany({
      where: { schoolId: req.auth.schoolId },
      include: { staff: true, structure: true },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      staffId: r.staffId,
      staffName: personName(r.staff),
      basic: money(r.basic),
      structureId: r.structureId,
      structure: r.structure?.name ?? null,
      effectiveFrom: day(r.effectiveFrom),
    }));
  });
  send(
    'post',
    '/salaries',
    prepare,
    { body: salaryBody },
    async (tx, req) => {
      const { schoolId, userId } = req.auth;
      const { staffId, basic, structureId, effectiveFrom } = req.validated.body;
      const staff = await tx.staffMember.findFirst({
        where: { schoolId, id: staffId, archivedAt: null },
      });
      if (!staff) throw ruleViolation('That staff member does not exist');
      if (structureId) {
        const found = await tx.salaryStructure.findFirst({
          where: { schoolId, id: structureId },
        });
        if (!found) throw ruleViolation('That structure does not exist');
      }
      const from = toDate(effectiveFrom);
      if (await tx.staffSalary.findFirst({ where: { schoolId, staffId, effectiveFrom: from } })) {
        throw ruleViolation('A salary from that date already exists');
      }
      const row = await tx.staffSalary.create({
        data: {
          schoolId,
          staffId,
          basic,
          structureId: structureId ?? null,
          effectiveFrom: from,
          createdById: userId,
        },
      });
      await audit(tx, req, 'payroll.salary.set', 'staff_salary', row, {
        metadata: { staffId, effectiveFrom },
      });
      return { id: row.id };
    },
    201,
  );

  // ── Runs ───────────────────────────────────────────────────────────────────────────────────
  const loadRun = async (tx, req, expected) => {
    const run = await tx.payrollRun.findFirst({
      where: { schoolId: req.auth.schoolId, id: req.validated.params.id },
    });
    if (!run) throw notFound('Payroll');
    if (expected !== undefined && run.version !== expected) throw stale();
    return run;
  };
  const full = async (tx, req, run, warnings) => {
    const { schoolId } = req.auth;
    const [slips, inputs] = await Promise.all([
      tx.payslip.findMany({
        where: { schoolId, runId: run.id },
        include: SLIP_INCLUDE,
        orderBy: { employeeNo: 'asc' },
      }),
      tx.payrollInput.findMany({
        where: { schoolId, runId: run.id },
        include: { staff: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return {
      ...presentRun(run, slips),
      payslips: slips.map(presentSlip),
      inputs: inputs.map((i) => ({
        id: i.id,
        staffId: i.staffId,
        staffName: personName(i.staff),
        name: i.name,
        kind: i.kind,
        amount: money(i.amount),
      })),
      ...(warnings && { warnings }),
    };
  };

  send('get', '/runs', read, {}, async (tx, req) => {
    const runs = await tx.payrollRun.findMany({
      where: { schoolId: req.auth.schoolId },
      include: { payslipRun: { select: { net: true } } },
      orderBy: [{ periodStart: 'desc' }, { createdAt: 'desc' }],
      take: 60,
    });
    return runs.map((r) => presentRun(r, r.payslipRun));
  });
  send('get', '/runs/:id', read, { params: idParams }, async (tx, req) =>
    full(tx, req, await loadRun(tx, req)),
  );
  send(
    'post',
    '/runs',
    prepare,
    { body: runBody },
    async (tx, req) => {
      const { schoolId, userId } = req.auth;
      const [year, month] = req.validated.body.month.split('-').map(Number);
      const periodStart = new Date(Date.UTC(year, month - 1, 1));
      await lock(tx, `payroll:${schoolId}`);
      const existing = await tx.payrollRun.findFirst({
        where: { schoolId, periodStart, status: { not: 'CANCELLED' } },
      });
      if (existing) throw ruleViolation('There is already a payroll for that month');
      const run = await tx.payrollRun.create({
        data: {
          schoolId,
          periodStart,
          periodEnd: new Date(Date.UTC(year, month, 0)),
          currency: await currencyOf(tx, schoolId),
          calculatedById: userId,
        },
      });
      const warnings = await calculate(tx, schoolId, run);
      await audit(tx, req, 'payroll.run.calculated', 'payroll_run', run);
      return full(tx, req, run, warnings);
    },
    201,
  );

  /** Moves a run on, only from the expected status and version. */
  const move = async (tx, req, run, from, data) => {
    if (run.status !== from)
      throw ruleViolation(`Only a ${from.toLowerCase()} payroll can do this`);
    const { schoolId } = req.auth;
    return tx.payrollRun.update({
      where: { schoolId_id: { schoolId, id: run.id } },
      data: { ...data, version: { increment: 1 } },
    });
  };

  /** Recalculating makes the caller its preparer. */
  const redo = async (tx, req, run) => {
    const saved = await move(tx, req, run, 'DRAFT', {
      calculatedById: req.auth.userId,
      calculatedAt: new Date(),
    });
    return full(tx, req, saved, await calculate(tx, req.auth.schoolId, saved));
  };
  const changing = { params: idParams, body: versionBody };
  send('post', '/runs/:id/recalculate', prepare, changing, async (tx, req) => {
    const run = await loadRun(tx, req, req.validated.body.version);
    const result = await redo(tx, req, run);
    await audit(tx, req, 'payroll.run.calculated', 'payroll_run', run);
    return result;
  });

  const adding = { params: idParams, body: inputBody };
  send('post', '/runs/:id/inputs', prepare, adding, async (tx, req) => {
    const { schoolId, userId } = req.auth;
    const run = await loadRun(tx, req);
    if (run.status !== 'DRAFT') throw ruleViolation('Only a draft payroll can be changed');
    const data = req.validated.body;
    const staff = await tx.staffMember.findFirst({ where: { schoolId, id: data.staffId } });
    if (!staff) throw ruleViolation('That staff member does not exist');
    if (toCents(data.amount) <= 0n) throw ruleViolation('Enter an amount above zero');
    const row = await tx.payrollInput.create({
      data: { schoolId, runId: run.id, ...data, createdById: userId },
    });
    await audit(tx, req, 'payroll.input.added', 'payroll_input', row, {
      metadata: { staffId: data.staffId },
    });
    return redo(tx, req, run);
  });
  const inputParams = { params: z.object({ id, inputId: id }).strict() };
  send('delete', '/runs/:id/inputs/:inputId', prepare, inputParams, async (tx, req) => {
    const { schoolId } = req.auth;
    const run = await loadRun(tx, req);
    if (run.status !== 'DRAFT') throw ruleViolation('Only a draft payroll can be changed');
    const where = { schoolId, runId: run.id, id: req.validated.params.inputId };
    const { count } = await tx.payrollInput.deleteMany({ where });
    if (!count) throw notFound('Item');
    await audit(tx, req, 'payroll.input.removed', 'payroll_input', { id: where.id });
    return redo(tx, req, run);
  });

  send('post', '/runs/:id/approve', approve, changing, async (tx, req) => {
    const run = await loadRun(tx, req, req.validated.body.version);
    if (run.calculatedById === req.auth.userId) {
      throw ruleViolation('Someone other than the person who calculated it must approve');
    }
    const count = await tx.payslip.count({
      where: { schoolId: req.auth.schoolId, runId: run.id },
    });
    if (!count) throw ruleViolation('There are no payslips to approve');
    const saved = await move(tx, req, run, 'DRAFT', {
      status: 'APPROVED',
      approvedById: req.auth.userId,
      approvedAt: new Date(),
    });
    await audit(tx, req, 'payroll.run.approved', 'payroll_run', saved);
    return full(tx, req, saved);
  });
  send('post', '/runs/:id/reopen', approve, changing, async (tx, req) => {
    const run = await loadRun(tx, req, req.validated.body.version);
    const saved = await move(tx, req, run, 'APPROVED', {
      status: 'DRAFT',
      approvedById: null,
      approvedAt: null,
    });
    await audit(tx, req, 'payroll.run.reopened', 'payroll_run', saved);
    return full(tx, req, saved);
  });
  send('post', '/runs/:id/finalize', approve, changing, async (tx, req) => {
    const run = await loadRun(tx, req, req.validated.body.version);
    const saved = await move(tx, req, run, 'APPROVED', {
      status: 'FINALIZED',
      finalizedById: req.auth.userId,
      finalizedAt: new Date(),
    });
    await audit(tx, req, 'payroll.run.finalized', 'payroll_run', saved);
    return full(tx, req, saved);
  });
  send('post', '/runs/:id/cancel', prepare, changing, async (tx, req) => {
    const run = await loadRun(tx, req, req.validated.body.version);
    const saved = await move(tx, req, run, 'DRAFT', { status: 'CANCELLED' });
    await audit(tx, req, 'payroll.run.cancelled', 'payroll_run', saved);
    return full(tx, req, saved);
  });

  // ── Payments and reports ───────────────────────────────────────────────────────────────────
  const paying = { params: idParams, body: paymentBody };
  send('post', '/payslips/:id/payments', pay, paying, async (tx, req) => {
    const { schoolId, userId } = req.auth;
    const data = req.validated.body;
    await lock(tx, `payslip:${req.validated.params.id}`);
    const slip = await tx.payslip.findFirst({
      where: { schoolId, id: req.validated.params.id },
      include: { ...SLIP_INCLUDE, run: true },
    });
    if (!slip) throw notFound('Payslip');
    if (slip.run.status !== 'FINALIZED') {
      throw ruleViolation('Only finalised payroll can be paid');
    }
    const cents = toCents(data.amount);
    const after = paidOf(slip) + cents;
    if (cents === 0n) throw ruleViolation('Enter an amount');
    if (cents < 0n && !data.reason) throw ruleViolation('Say why the payment is taken back');
    if (after < 0n || after > toCents(slip.net)) {
      throw ruleViolation('Payments must stay between zero and the net pay');
    }
    if (data.paidOn > today()) throw ruleViolation('The payment date is in the future');
    const row = await tx.salaryPayment.create({
      data: {
        schoolId,
        payslipId: slip.id,
        ...data,
        paidOn: toDate(data.paidOn),
        recordedById: userId,
      },
    });
    await audit(tx, req, 'payroll.payment.recorded', 'salary_payment', row, {
      metadata: { payslipId: slip.id },
    });
    return presentSlip(
      await tx.payslip.findFirst({ where: { schoolId, id: slip.id }, include: SLIP_INCLUDE }),
    );
  });

  send('get', '/runs/:id/report', read, { params: idParams }, async (tx, req) => {
    const run = await loadRun(tx, req);
    const slips = await tx.payslip.findMany({
      where: { schoolId: req.auth.schoolId, runId: run.id },
      include: SLIP_INCLUDE,
    });
    const sum = (rows, field) => fromCents(rows.reduce((t, s) => t + toCents(s[field]), 0n));
    const totals = (rows) => ({
      employees: rows.length,
      basic: sum(rows, 'basic'),
      allowances: sum(rows, 'allowances'),
      deductions: sum(rows, 'deductions'),
      net: sum(rows, 'net'),
      paid: fromCents(rows.reduce((t, s) => t + paidOf(s), 0n)),
    });
    const byLine = new Map();
    for (const s of slips) {
      for (const l of s.lines) {
        const key = `${l.kind}|${l.name}`;
        byLine.set(key, (byLine.get(key) ?? 0n) + toCents(l.amount));
      }
    }
    const departments = [...new Set(slips.map((s) => s.department ?? 'No department'))].sort();
    return {
      run: presentRun(run, slips),
      totals: totals(slips),
      departments: departments.map((d) => ({
        department: d,
        ...totals(slips.filter((s) => (s.department ?? 'No department') === d)),
      })),
      lines: [...byLine].map(([key, cents]) => {
        const [kind, label] = key.split('|');
        return { kind, name: label, total: fromCents(cents) };
      }),
    };
  });

  /** A person's own finalised payslips; needs no payroll permission. */
  send('get', '/me', [], {}, async (tx, req) => {
    const { schoolId, membershipId } = req.auth;
    const slips = await tx.payslip.findMany({
      where: { schoolId, staff: { membershipId }, run: { status: 'FINALIZED' } },
      include: { ...SLIP_INCLUDE, run: true },
      orderBy: { run: { periodStart: 'desc' } },
      take: 36,
    });
    return slips.map((s) => ({
      ...presentSlip(s),
      periodStart: day(s.run.periodStart),
      currency: s.run.currency,
    }));
  });

  return router;
}
