import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/database/tenant.js';
import { leaveDays } from '../../src/modules/hr/hr.routes.js';
import { payslipFor } from '../../src/modules/payroll/calculate.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const refused = (res, pattern) => {
  expect(res.status).toBe(422);
  expect(res.body.error.message).toMatch(pattern);
};

describe('payroll arithmetic', () => {
  it('is exact to the cent and repeatable', () => {
    const input = {
      basic: '1000.10',
      items: [
        { name: 'Housing', kind: 'ALLOWANCE', method: 'PERCENT_OF_BASIC', value: '12.50' },
        { name: 'Fund', kind: 'DEDUCTION', method: 'FIXED', value: '0.10' },
      ],
      oneOffs: [{ name: 'Unpaid day', kind: 'DEDUCTION', amount: '33.34' }],
    };
    const slip = payslipFor(input);
    // 12.5% of 1000.10 = 125.0125 → 125.01
    expect([slip.allowances, slip.deductions, slip.net]).toEqual(['125.01', '33.44', '1091.67']);
    expect(payslipFor(input)).toEqual(slip);
    expect(payslipFor({ basic: '1', oneOffs: [{ kind: 'DEDUCTION', amount: '2' }] }).negative).toBe(
      true,
    );
  });

  it('counts leave days without the weekly days off', () => {
    // 2027-01-01 is a Friday.
    expect(leaveDays('2027-01-01', '2027-01-07', [])).toBe(7);
    expect(leaveDays('2027-01-01', '2027-01-07', [5])).toBe(6);
    expect(leaveDays('2027-01-01', '2027-01-01', [5])).toBe(0);
  });
});

describe('human resources and payroll', () => {
  let w;
  let admin;
  let hr;
  let principal;
  let accountant;
  let teacher;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${API}${path}`).set(s.auth).send(body);
  const login = async (email, role, fullName) => {
    const member = await w.invite(w.adminA, email, [w.rolesA[role].id], fullName);
    return { ...(await w.login(email)), memberId: member.id };
  };
  const newStaff = async (firstName) =>
    ok(
      await post(admin, '/staff', {
        firstName,
        lastName: 'Staff',
        gender: 'FEMALE',
        category: 'TEACHER',
        employmentDate: '2025-01-01',
      }),
      201,
    ).id;
  const asSchool = (fn) => withTenant(w.prisma, w.schoolA, fn);

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    hr = await login('hr@a.example.test', 'HR_OFFICER', 'Hana HR');
    principal = await login('head@a.example.test', 'PRINCIPAL', 'Pia Principal');
    accountant = await login('pay@a.example.test', 'ACCOUNTANT', 'Ali Accounts');
    teacher = await w.login('teacher@a.example.test');
    const users = ok(await get(admin, '/users?pageSize=50'));
    fx.asha = await newStaff('Asha');
    fx.badr = await newStaff('Badr');
    fx.nopay = await newStaff('Caasho');
    ok(
      await post(admin, `/staff/${fx.asha}/account`, {
        mode: 'link',
        membershipId: users.find((u) => u.email === 'teacher@a.example.test').id,
      }),
    );
  });

  afterAll(() => w?.close());

  describe('positions and leave', () => {
    it('assigns a job position', async () => {
      const p = ok(await post(hr, '/hr/positions', { title: 'Head of science' }), 201);
      ok(await post(hr, `/hr/positions/${p.id}/assign`, { staffId: fx.asha }));
      const [listed] = ok(await get(hr, '/hr/positions'));
      expect(listed.holders.map((h) => h.name)).toEqual(['Asha Staff']);
      refused(await post(hr, '/hr/positions', { title: 'Head of science' }), /already exists/);
      expect((await post(teacher, '/hr/positions', { title: 'x' })).status).toBe(403);
    });

    it('lets staff request their own leave and someone else approve it', async () => {
      ok(await put(hr, '/hr/settings', { version: 0, weekendDays: [5] }));
      const type = ok(
        await post(hr, '/hr/leave/types', { name: 'Annual', annualDays: 10, paid: true }),
        201,
      );
      fx.annual = type.id;
      const ask = (startDate, endDate) =>
        post(teacher, '/hr/me/leave', { leaveTypeId: type.id, startDate, endDate });
      // Fri 2027-03-05 is not counted: 6 days.
      const first = ok(await ask('2027-03-01', '2027-03-07'), 201);
      expect(first.days).toBe(6);
      refused(await ask('2027-03-07', '2027-03-08'), /overlaps/);
      refused(await ask('2027-04-01', '2027-04-07'), /Only 4 day/);
      refused(await ask('2027-12-30', '2028-01-02'), /per calendar year/);

      const decide = (s, r, decision = 'APPROVE') =>
        post(s, `/hr/leave/requests/${r.id}/decide`, { version: r.version, decision });
      expect((await decide(teacher, first)).status).toBe(403);
      expect(ok(await decide(principal, first)).status).toBe('APPROVED');
      expect((await decide(principal, first)).status).toBe(409);
      const [balance] = ok(await get(hr, `/hr/leave/balances?staffId=${fx.asha}&year=2027`));
      expect([balance.entitlement, balance.used, balance.remaining]).toEqual([10, 6, 4]);

      ok(
        await post(hr, '/hr/leave/adjustments', {
          staffId: fx.asha,
          leaveTypeId: type.id,
          year: 2027,
          days: 3,
          reason: 'Carried over',
        }),
        201,
      );
      const second = ok(await ask('2027-04-01', '2027-04-07'), 201);
      ok(
        await post(teacher, `/hr/leave/requests/${second.id}/cancel`, { version: second.version }),
      );
    });

    it('stops HR from approving a request it made', async () => {
      const made = ok(
        await post(hr, '/hr/leave/requests', {
          staffId: fx.badr,
          leaveTypeId: fx.annual,
          startDate: '2027-05-02',
          endDate: '2027-05-03',
        }),
        201,
      );
      refused(
        await post(hr, `/hr/leave/requests/${made.id}/decide`, {
          version: made.version,
          decision: 'APPROVE',
        }),
        /Someone else/,
      );
    });

    it('shows a person only their own leave', async () => {
      const mine = ok(await get(teacher, '/hr/me'));
      expect(mine.staff.name).toBe('Asha Staff');
      expect(mine.requests.every((r) => r.staffId === fx.asha)).toBe(true);
      expect((await get(teacher, '/hr/leave/requests')).status).toBe(403);
    });
  });

  describe('payroll', () => {
    const run = async (s = admin) => ok(await get(s, `/payroll/runs/${fx.run}`));
    const step = async (s, action, body) => {
      const current = await run();
      return post(s, `/payroll/runs/${fx.run}/${action}`, body ?? { version: current.version });
    };

    it('is closed to everyone without payroll permission', async () => {
      for (const path of ['/payroll/runs', '/payroll/salaries', '/payroll/components']) {
        expect((await get(teacher, path)).status).toBe(403);
      }
      expect((await post(accountant, '/payroll/runs', { month: '2026-11' })).status).toBe(403);
    });

    it('calculates from configured salaries, allowances and deductions', async () => {
      const component = async (body) => ok(await post(hr, '/payroll/components', body), 201).id;
      const housing = await component({
        name: 'Housing',
        kind: 'ALLOWANCE',
        method: 'PERCENT_OF_BASIC',
        value: '10',
      });
      const fund = await component({
        name: 'Staff fund',
        kind: 'DEDUCTION',
        method: 'FIXED',
        value: '5',
      });
      const structure = ok(
        await post(hr, '/payroll/structures', { name: 'Teaching', componentIds: [housing, fund] }),
        201,
      );
      const salary = (staffId, basic, effectiveFrom) =>
        post(hr, '/payroll/salaries', {
          staffId,
          basic,
          effectiveFrom,
          structureId: structure.id,
        });
      ok(await salary(fx.asha, '400', '2025-01-01'), 201);
      ok(await salary(fx.badr, '300', '2025-01-01'), 201);
      // A later raise does not apply to November.
      ok(await salary(fx.badr, '900', '2026-12-01'), 201);
      refused(await salary(fx.badr, '1', '2026-12-01'), /already exists/);

      const made = ok(await post(hr, '/payroll/runs', { month: '2026-11' }), 201);
      fx.run = made.id;
      expect(made.periodEnd).toBe('2026-11-30');
      expect(made.payslips.map((p) => [p.staffName, p.net])).toEqual([
        ['Asha Staff', '435.00'],
        ['Badr Staff', '325.00'],
      ]);
      expect(made.net).toBe('760.00');
      expect(made.warnings.join()).toMatch(/Caasho Staff: no salary/);
      refused(await post(hr, '/payroll/runs', { month: '2026-11' }), /already a payroll/);

      const changed = ok(
        await post(hr, `/payroll/runs/${fx.run}/inputs`, {
          staffId: fx.asha,
          name: 'Unpaid leave',
          kind: 'DEDUCTION',
          amount: '35.50',
        }),
      );
      expect(changed.payslips[0].net).toBe('399.50');
      const again = ok(await step(hr, 'recalculate'));
      expect(again.payslips[0].net).toBe('399.50');
    });

    it('needs a second person to approve and freezes what was approved', async () => {
      // HR has no approval permission; a calculator who has it still cannot self-approve.
      expect((await step(hr, 'approve')).status).toBe(403);
      ok(await step(admin, 'recalculate'));
      refused(await step(admin, 'approve'), /Someone other/);
      expect(ok(await step(principal, 'approve')).status).toBe('APPROVED');
      refused(await step(hr, 'recalculate'), /Only a draft/);
      await expect(
        asSchool((tx) => tx.payslip.deleteMany({ where: { runId: fx.run } })),
      ).rejects.toThrow(/draft/);
      expect(ok(await step(principal, 'finalize')).status).toBe('FINALIZED');
      refused(await step(principal, 'reopen'), /Only a approved/);
      await expect(
        w.owner.payrollRun.update({ where: { id: fx.run }, data: { status: 'DRAFT' } }),
      ).rejects.toThrow(/finalized/);
      await expect(
        w.owner.payslip.updateMany({ where: { runId: fx.run }, data: { net: '1' } }),
      ).rejects.toThrow();
    });

    it('records payments that never exceed the net pay', async () => {
      const [asha] = (await run()).payslips;
      const pay = (amount, extra = {}) =>
        post(accountant, `/payroll/payslips/${asha.id}/payments`, {
          amount,
          method: 'CASH',
          paidOn: '2026-12-01',
          ...extra,
        });
      expect(ok(await pay('200')).paid).toBe('200.00');
      const both = await Promise.all([pay('150'), pay('150')]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 422]);
      refused(await pay('-10'), /why/);
      expect(ok(await pay('-10', { reason: 'Counted twice' })).paid).toBe('340.00');
      await expect(
        asSchool((tx) => tx.salaryPayment.updateMany({ data: { amount: '1' } })),
      ).rejects.toThrow();
    });

    it('reports totals and shows each person only their own final payslips', async () => {
      const report = ok(await get(accountant, `/payroll/runs/${fx.run}/report`));
      expect([report.totals.net, report.totals.paid]).toEqual(['724.50', '340.00']);
      expect(report.lines).toContainEqual({ kind: 'ALLOWANCE', name: 'Housing', total: '70.00' });
      const mine = ok(await get(teacher, '/payroll/me'));
      expect(mine.map((p) => p.staffName)).toEqual(['Asha Staff']);
      expect(ok(await get(principal, '/payroll/me'))).toEqual([]);
    });

    it('keeps amounts out of the audit log', async () => {
      const rows = await w.owner.auditLog.findMany({
        where: { action: { startsWith: 'payroll.' } },
      });
      expect(rows.length).toBeGreaterThan(5);
      expect(JSON.stringify(rows)).not.toMatch(/"(basic|net|amount)"/);
    });

    it('is invisible to another school', async () => {
      const other = w.adminB;
      expect(ok(await get(other, '/payroll/runs'))).toEqual([]);
      expect(ok(await get(other, '/payroll/salaries'))).toEqual([]);
      expect((await get(other, `/payroll/runs/${fx.run}`)).status).toBe(404);
    });
  });
});
