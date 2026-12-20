import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/database/tenant.js';
import { readWorkbook } from '../../src/modules/students/xlsx.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const iso = (d) => d.toISOString().slice(0, 10);
const dayOffset = (n) => iso(new Date(Date.now() + n * 86_400_000));
const today = dayOffset(0);

describe('finance and school fees', () => {
  let w;
  let admin;
  let accountant;
  let parent;
  let teacher;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${API}${path}`).set(s.auth).send(body);
  const pay = (body, key = randomUUID(), s = accountant) =>
    w.api().post(`${API}/finance/payments`).set(s.auth).set('Idempotency-Key', key).send(body);
  const payment = (studentId, amount, over = {}) => ({
    studentId,
    methodId: fx.cash,
    amount,
    paidOn: today,
    reference: null,
    payerName: null,
    note: null,
    ...over,
  });
  const invoicesOf = async (studentId) =>
    ok(await get(accountant, `/finance/invoices?studentId=${studentId}`));
  const statement = async (studentId, s = accountant) =>
    ok(await get(s, `/finance/students/${studentId}/statement`));
  const asTenant = (fn) => withTenant(w.prisma, w.schoolA, fn);

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    await w.invite(admin, 'cash@a.example.test', [w.rolesA.ACCOUNTANT.id], 'Casey Cashier');
    accountant = await w.login('cash@a.example.test');
    teacher = await w.login('teacher@a.example.test');
    const parentMember = await w.invite(
      admin,
      'parent@a.example.test',
      [w.rolesA.PARENT.id],
      'Pat Parent',
    );
    parent = await w.login('parent@a.example.test');

    const mk = async (path, body) => ok(await post(admin, `/academics${path}`, body), 201);
    fx.year = await mk('/years', {
      name: 'Current',
      startDate: dayOffset(-120),
      endDate: dayOffset(200),
    });
    ok(await post(admin, `/academics/years/${fx.year.id}/activate`, { version: fx.year.version }));
    fx.term = await mk('/terms', {
      academicYearId: fx.year.id,
      name: 'Term 1',
      kind: 'TERM',
      startDate: dayOffset(-100),
      endDate: dayOffset(60),
    });
    const level = await mk('/education-levels', { name: 'Primary', sequence: 1 });
    fx.grade = await mk('/grade-levels', {
      educationLevelId: level.id,
      code: 'G5',
      name: 'Grade 5',
      sequence: 5,
    });
    fx.klass = await mk('/classes', {
      academicYearId: fx.year.id,
      gradeLevelId: fx.grade.id,
      name: 'A',
    });

    fx.students = [];
    for (let n = 1; n <= 3; n += 1) {
      const s = ok(
        await post(admin, '/students', {
          firstName: `Pupil${n}`,
          lastName: `Last${n}`,
          dateOfBirth: `2015-02-0${n}`,
          gender: 'FEMALE',
          admissionDate: dayOffset(-100),
        }),
        201,
      );
      ok(
        await post(admin, `/students/${s.id}/enrollments`, {
          academicYearId: fx.year.id,
          classId: fx.klass.id,
          date: dayOffset(-100),
        }),
        201,
      );
      fx.students.push(s.id);
    }
    const guardian = ok(await post(admin, '/guardians', { fullName: 'Pat Parent' }), 201);
    ok(
      await post(admin, `/guardians/${guardian.id}/account`, {
        mode: 'link',
        membershipId: parentMember.id,
      }),
    );
    ok(
      await post(admin, `/guardians/${guardian.id}/children`, {
        studentId: fx.students[0],
        relationship: 'Mother',
      }),
      201,
    );
    ok(await post(admin, `/guardians/${guardian.id}/children/${fx.students[0]}/verify`));

    const setup = ok(await get(accountant, '/finance/setup'));
    fx.cash = setup.methods.find((m) => m.code === 'CASH').id;
    fx.evc = setup.methods.find((m) => m.code === 'EVC').id;
    const category = async (name, kind) =>
      ok(await post(accountant, '/finance/categories', { name, kind }), 201).id;
    fx.tuition = await category('Tuition', 'TUITION');
    fx.exam = await category('Examination', 'EXAMINATION');
  });

  afterAll(() => w?.close());

  describe('fees and invoices', () => {
    it('offers the usual payment methods and keeps staff without finance access out', async () => {
      const setup = ok(await get(accountant, '/finance/setup'));
      expect(setup.methods.map((m) => m.code).sort()).toEqual([
        'BANK',
        'CASH',
        'EVC',
        'SAHAL',
        'ZAAD',
      ]);
      expect((await get(teacher, '/finance/setup')).status).toBe(403);
      expect((await get(teacher, '/finance/invoices')).status).toBe(403);
      expect((await get(parent, '/finance/invoices')).status).toBe(403);
    });

    it('takes the most specific price and applies scholarships and discounts exactly', async () => {
      const structure = (over) =>
        post(accountant, '/finance/structures', {
          academicYearId: fx.year.id,
          termId: fx.term.id,
          feeCategoryId: fx.tuition,
          ...over,
        });
      ok(await structure({ amount: '80' }), 201);
      ok(await structure({ gradeLevelId: fx.grade.id, amount: '100.10' }), 201);
      ok(await structure({ feeCategoryId: fx.exam, amount: '0.20' }), 201);
      expect((await structure({ amount: '90' })).status).toBe(409);
      expect((await structure({ amount: '1.005' })).status).toBe(422);

      const adjust = (studentId, over) =>
        post(accountant, '/finance/adjustments', {
          studentId,
          academicYearId: fx.year.id,
          feeCategoryId: fx.tuition,
          method: 'PERCENT',
          reason: 'Board decision',
          ...over,
        });
      ok(await adjust(fx.students[1], { kind: 'SCHOLARSHIP', value: '33.33' }), 201);
      ok(await adjust(fx.students[2], { kind: 'WAIVER', value: '100' }), 201);
      ok(await adjust(fx.students[2], { kind: 'DISCOUNT', value: '50' }), 201);
      expect((await adjust(fx.students[0], { kind: 'DISCOUNT', value: '101' })).status).toBe(422);

      const body = {
        academicYearId: fx.year.id,
        termId: fx.term.id,
        classId: fx.klass.id,
        dueDate: dayOffset(30),
      };
      const preview = ok(
        await post(accountant, '/finance/invoices/generate', { ...body, preview: true }),
      );
      expect(preview).toMatchObject({ created: 3, skipped: 0 });
      expect(ok(await get(accountant, '/finance/invoices'))).toEqual([]);

      const done = ok(await post(accountant, '/finance/invoices/generate', body));
      expect(done.total).toBe(preview.total);
      const totals = [];
      for (const id of fx.students) totals.push((await invoicesOf(id))[0].total);
      // 100.10 + 0.20; 100.10 − 33.36 (33.33% rounded to the cent) + 0.20; tuition waived in full.
      expect(totals).toEqual(['100.30', '66.94', '0.20']);
      expect(done.total).toBe('167.44');
    });

    it('never bills the same fee twice', async () => {
      const body = {
        academicYearId: fx.year.id,
        termId: fx.term.id,
        classId: fx.klass.id,
        dueDate: dayOffset(30),
      };
      const [a, b] = await Promise.all([
        post(accountant, '/finance/invoices/generate', body),
        post(accountant, '/finance/invoices/generate', body),
      ]);
      expect(ok(a).created + ok(b).created).toBe(0);
    });
  });

  describe('payments', () => {
    it('records a part payment, issues a receipt and labels it as recorded by hand', async () => {
      const res = await pay(payment(fx.students[0], '40.10'));
      const p = ok(res, 201);
      expect(p).toMatchObject({
        status: 'CONFIRMED',
        verification: 'MANUAL',
        amount: '40.10',
        credit: '0.00',
      });
      expect(p.receiptNumber).toMatch(/^RCP-\d{4}-000001$/);
      const [invoice] = await invoicesOf(fx.students[0]);
      expect(invoice).toMatchObject({ paid: '40.10', balance: '60.20', state: 'PARTIALLY_PAID' });
      fx.first = p;
    });

    it('creates one payment for repeated requests with the same key', async () => {
      const key = randomUUID();
      const body = payment(fx.students[1], '10');
      const results = await Promise.all([pay(body, key), pay(body, key), pay(body, key)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
      expect(new Set(results.map((r) => r.body.data.id)).size).toBe(1);
      expect((await statement(fx.students[1])).payments).toHaveLength(1);
      expect((await pay({ ...body, amount: '11' }, key)).status).toBe(409);
      const noKey = await post(accountant, '/finance/payments', body);
      expect(noKey.status).toBe(422);
    });

    it('requires a unique reference for mobile money', async () => {
      const body = payment(fx.students[1], '5', { methodId: fx.evc });
      expect((await pay(body)).status).toBe(422);
      ok(await pay({ ...body, reference: 'EVC-778' }), 201);
      expect((await pay({ ...body, reference: 'evc-778' })).status).toBe(409);
    });

    it('keeps what is overpaid as credit that can be refunded, never more', async () => {
      const p = ok(await pay(payment(fx.students[2], '1.00')), 201);
      expect(p.credit).toBe('0.80');
      const refund = (amount) =>
        post(accountant, `/finance/payments/${p.id}/refund`, {
          amount,
          methodId: fx.cash,
          reference: null,
          reason: 'Paid too much',
        });
      expect((await refund('0.81')).status).toBe(422);
      expect(ok(await refund('0.80'), 201).credit).toBe('0.00');
      expect(
        (await post(accountant, `/finance/payments/${p.id}/reverse`, { reason: 'Mistake' })).status,
      ).toBe(422);
    });

    it('releases money from an invoice and places it again', async () => {
      const [invoice] = await invoicesOf(fx.students[0]);
      const released = ok(
        await post(accountant, `/finance/payments/${fx.first.id}/release`, {
          invoiceId: invoice.id,
          amount: '0.10',
          reason: 'Placed by mistake',
        }),
      );
      expect(released.credit).toBe('0.10');
      expect((await invoicesOf(fx.students[0]))[0].paid).toBe('40.00');
      const again = ok(await post(accountant, `/finance/payments/${fx.first.id}/allocate`, {}));
      expect(again.credit).toBe('0.00');
      expect((await invoicesOf(fx.students[0]))[0].paid).toBe('40.10');
    });

    it('cannot allocate more than an invoice still needs', async () => {
      const [invoice] = await invoicesOf(fx.students[0]);
      const res = await pay(
        payment(fx.students[0], '90', {
          allocations: [{ invoiceId: invoice.id, amount: '60.21' }],
        }),
      );
      expect(res.status).toBe(422);
      expect((await statement(fx.students[0])).payments).toHaveLength(1);
    });

    it('reverses a payment with a record and never edits or deletes it', async () => {
      const res = await post(accountant, `/finance/payments/${fx.first.id}/reverse`, {
        reason: 'Wrong student',
      });
      const p = ok(res);
      expect(p).toMatchObject({
        status: 'REVERSED',
        amount: '40.10',
        receiptNumber: fx.first.receiptNumber,
      });
      expect(p.reversal.reason).toBe('Wrong student');
      expect((await invoicesOf(fx.students[0]))[0]).toMatchObject({ paid: '0.00' });
      await expect(
        asTenant((tx) => tx.payment.update({ where: { id: p.id }, data: { amount: '1' } })),
      ).rejects.toThrow();
      await expect(asTenant((tx) => tx.payment.delete({ where: { id: p.id } }))).rejects.toThrow();
      await expect(
        asTenant((tx) => tx.paymentAllocation.deleteMany({ where: { paymentId: p.id } })),
      ).rejects.toThrow();
      await expect(
        w.owner.$executeRawUnsafe(`UPDATE payments SET status = 'CONFIRMED' WHERE id = '${p.id}'`),
      ).rejects.toThrow();
    });

    it('protects invoice totals and balances in the database itself', async () => {
      const [invoice] = await invoicesOf(fx.students[0]);
      await expect(
        asTenant((tx) =>
          tx.invoice.update({ where: { id: invoice.id }, data: { paidAmount: '100.30' } }),
        ),
      ).rejects.toThrow();
      await expect(
        asTenant((tx) => tx.invoiceLine.deleteMany({ where: { invoiceId: invoice.id } })),
      ).rejects.toThrow();
    });

    it('adds later reductions as new lines and cancels only unpaid invoices', async () => {
      const [invoice] = await invoicesOf(fx.students[1]);
      const line = (amount) =>
        post(accountant, `/finance/invoices/${invoice.id}/lines`, {
          lineType: 'WAIVER',
          feeCategoryId: fx.tuition,
          amount,
          description: 'Hardship waiver',
        });
      expect((await line('999')).status).toBe(422);
      expect(ok(await line('1.94'), 201).total).toBe('65.00');
      const cancel = async (studentId) => {
        const [i] = await invoicesOf(studentId);
        return post(accountant, `/finance/invoices/${i.id}/cancel`, {
          version: i.version,
          reason: 'Raised in error',
        });
      };
      expect((await cancel(fx.students[1])).status).toBe(422);
      expect(ok(await cancel(fx.students[0])).state).toBe('CANCELLED');
    });

    it('shows a parent only their own child', async () => {
      const mine = ok(await get(parent, '/finance/mine'));
      expect(mine.map((s) => s.student.id)).toEqual([fx.students[0]]);
      expect((await statement(fx.students[0], parent)).totals.outstanding).toBe('0.00');
      expect((await get(parent, `/finance/students/${fx.students[1]}/statement`)).status).toBe(404);
      expect((await pay(payment(fx.students[0], '1'), randomUUID(), parent)).status).toBe(403);
    });

    it('keeps each school’s money to itself', async () => {
      expect(ok(await get(w.adminB, '/finance/payments'))).toEqual([]);
      expect((await get(w.adminB, `/finance/payments/${fx.first.id}`)).status).toBe(404);
    });
  });

  describe('cash sessions', () => {
    it('reconciles the till and requires an explanation for a difference', async () => {
      const session = ok(
        await post(accountant, '/finance/cash-sessions', { openingFloat: '20' }),
        201,
      );
      expect((await post(accountant, '/finance/cash-sessions', { openingFloat: '0' })).status).toBe(
        409,
      );
      ok(await pay(payment(fx.students[1], '7.25')), 201);
      const wrong = ok(await pay(payment(fx.students[1], '3')), 201);
      ok(
        await post(accountant, `/finance/payments/${wrong.id}/reverse`, { reason: 'Typed twice' }),
      );
      const [open] = ok(await get(accountant, '/finance/cash-sessions'));
      expect(open.expected).toBe('27.25');
      const close = (countedAmount, note = null) =>
        post(accountant, `/finance/cash-sessions/${session.id}/close`, {
          version: session.version,
          countedAmount,
          note,
        });
      expect((await close('27')).status).toBe(422);
      expect(ok(await close('27', 'Short by coins'))).toMatchObject({
        expected: '27.25',
        counted: '27.00',
        difference: '-0.25',
      });
    });
  });

  describe('offline cash payments', () => {
    let d;
    async function device(session) {
      const deviceId = randomUUID();
      ok(await post(session, '/sync/devices', { deviceId }));
      return { deviceId, headers: { ...session.auth, 'X-Device-Id': deviceId } };
    }
    const push = async (...operations) =>
      ok(
        await w
          .api()
          .post(`${API}/sync/push`)
          .set(d.headers)
          .send({ protocolVersion: 1, operations }),
      ).results;
    const op = (id, amount, over = {}) => ({
      opId: randomUUID(),
      deviceId: d.deviceId,
      entityType: 'payment.provisional',
      entityId: id,
      opType: 'CREATE',
      payload: {
        studentId: fx.students[1],
        amount,
        paidOn: today,
        provisionalRef: `LOCAL-${id.slice(0, 8)}`,
        payerName: null,
        note: null,
      },
      baseVersion: null,
      createdAtLocal: Date.now(),
      ...over,
    });
    const first = randomUUID();

    beforeAll(async () => {
      d = await device(accountant);
      ok(
        await put(accountant, '/finance/settings', {
          version: 0,
          offlinePaymentsEnabled: true,
          offlinePaymentLimit: '25',
          offlineDailyLimit: null,
          expenseApprovalRequired: true,
          expenseApprovalThreshold: '50',
        }),
      );
    });

    it('arrives as pending, without a receipt and without touching balances', async () => {
      const before = (await statement(fx.students[1])).totals.outstanding;
      const operation = op(first, '12.50');
      const [result] = await push(operation);
      expect(result.status).toBe('APPLIED');
      expect(result.serverRecord).toMatchObject({
        status: 'PENDING_CONFIRMATION',
        receiptNumber: null,
        reviewFlags: [],
      });
      expect((await statement(fx.students[1])).totals.outstanding).toBe(before);
    });

    it('is stored once however often it is sent', async () => {
      const resent = op(first, '12.50');
      const [replay] = await push(resent);
      expect(replay.status).toBe('APPLIED');
      expect((await push(resent))[0].status).toBe('DUPLICATE');
      const [changed] = await push(op(first, '13'));
      expect(changed.status).toBe('CONFLICT');
      const rows = await w.owner.payment.findMany({ where: { id: first } });
      expect(rows.map((r) => r.amount.toString())).toEqual(['12.5']);
    });

    it('flags what a reviewer must look at instead of losing the money', async () => {
      const [result] = await push(op(randomUUID(), '12.50'));
      expect(result.serverRecord.reviewFlags).toContain('POSSIBLE_DUPLICATE');
      const [big] = await push(op(randomUUID(), '500'));
      expect(big.serverRecord.reviewFlags).toEqual(
        expect.arrayContaining(['OVER_LIMIT', 'MORE_THAN_OWED']),
      );
      for (const id of [result.entityId, big.entityId]) {
        const row = ok(await get(accountant, `/finance/payments/${id}`));
        ok(
          await post(accountant, `/finance/payments/${id}/reject`, {
            version: row.version,
            reason: 'Entered twice',
          }),
        );
      }
    });

    it('gets its receipt when confirmed, only once', async () => {
      const row = ok(await get(accountant, `/finance/payments/${first}`));
      const confirm = () =>
        post(accountant, `/finance/payments/${first}/confirm`, { version: row.version });
      const results = await Promise.all([confirm(), confirm()]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const saved = ok(await get(accountant, `/finance/payments/${first}`));
      expect(saved.receiptNumber).toMatch(/^RCP-/);
      expect(saved.allocations).toHaveLength(1);
      const items = ok(
        await w
          .api()
          .get(`${API}/sync/bootstrap`)
          .query({ entityType: 'payment.provisional' })
          .set(d.headers),
      ).items;
      expect(items.find((p) => p.id === first).status).toBe('CONFIRMED');
    });

    it('is refused for someone who may not take payments', async () => {
      const other = await device(teacher);
      const operation = op(randomUUID(), '1', { deviceId: other.deviceId });
      const res = await w
        .api()
        .post(`${API}/sync/push`)
        .set(other.headers)
        .send({ protocolVersion: 1, operations: [operation] });
      expect(ok(res).results[0].status).toBe('REJECTED');
    });
  });

  describe('expenses', () => {
    let category;
    let method;
    beforeAll(async () => {
      category = ok(
        await post(accountant, '/finance/expense-categories', { name: 'Supplies' }),
        201,
      ).id;
      method = fx.cash;
    });
    const record = (amount, s = accountant) =>
      post(s, '/finance/expenses', {
        categoryId: category,
        methodId: method,
        amount,
        spentOn: today,
        payee: 'Stationery shop',
        description: 'Chalk and paper',
        reference: null,
      });
    const decide = (s, e, decision, note = null) =>
      post(s, `/finance/expenses/${e.id}/decision`, { version: e.version, decision, note });

    it('needs a second person above the threshold and voids rather than deletes', async () => {
      expect(ok(await record('49.99'), 201).status).toBe('APPROVED');
      const big = ok(await record('50.01'), 201);
      expect(big.status).toBe('PENDING');
      expect((await decide(accountant, big, 'APPROVE')).status).toBe(403);
      const own = ok(await record('60', admin), 201);
      expect((await decide(admin, own, 'APPROVE')).status).toBe(422);
      const approved = ok(await decide(admin, big, 'APPROVE'));
      expect((await decide(admin, approved, 'VOID')).status).toBe(422);
      expect(ok(await decide(admin, approved, 'VOID', 'Returned goods')).status).toBe('VOID');
    });

    it('stores a supporting document after checking what it really is', async () => {
      const e = ok(await record('10'), 201);
      const upload = (bytes) =>
        w
          .api()
          .put(`${API}/finance/expenses/${e.id}/file?name=bill.pdf`)
          .set(accountant.auth)
          .set('Content-Type', 'application/pdf')
          .send(bytes);
      expect((await upload(Buffer.from('<script>alert(1)</script>'))).status).toBe(422);
      const saved = ok(await upload(Buffer.from('%PDF-1.4 receipt body')));
      expect(saved.files).toEqual([{ id: expect.any(String), name: 'bill.pdf' }]);
      const file = await get(accountant, `/finance/expenses/files/${saved.files[0].id}`);
      expect(file.headers['content-type']).toBe('application/pdf');
    });
  });

  describe('reports', () => {
    const report = async (name, query = '') =>
      ok(await get(accountant, `/finance/reports/${name}${query}`));

    it('reconciles with the recorded payments, invoices and expenses', async () => {
      const payments = await w.owner.payment.findMany({
        where: { schoolId: w.schoolA, status: 'CONFIRMED' },
      });
      const cents = (rows) =>
        rows.reduce((t, r) => t + Math.round(Number(r.amount) * 100), 0) / 100;
      const collections = await report('collections');
      expect(collections.totals.total).toBe(cents(payments).toFixed(2));
      expect((await report('methods')).totals.total).toBe(collections.totals.total);

      const expected = await report('expected');
      const outstanding = await report('outstanding');
      expect(outstanding.totals.balance).toBe(expected.totals.outstanding);

      const income = await report('income', '?group=month');
      expect(income.totals.received).toBe(collections.totals.total);
      expect(income.totals.refunded).toBe('0.80');
      expect(income.totals.expenses).toBe((await report('expenses')).totals.total);

      expect((await report('scholarships')).totals.total).toBe('33.36');
      expect((await report('discounts')).totals.total).toBe('102.04');
    });

    it('exports to Excel for those allowed and refuses everyone else', async () => {
      const res = await get(accountant, '/finance/reports/collections?format=xlsx')
        .buffer(true)
        .parse((r, done) => {
          const parts = [];
          r.on('data', (c) => parts.push(c));
          r.on('end', () => done(null, Buffer.concat(parts)));
        });
      expect(res.status).toBe(200);
      const rows = await readWorkbook(res.body);
      expect(JSON.stringify(rows)).toContain('Mobile money');
      expect((await get(teacher, '/finance/reports/collections')).status).toBe(403);
      expect((await get(parent, '/finance/reports/outstanding')).status).toBe(403);
    });

    it('leaves an audit trail of every money movement', async () => {
      const actions = (
        await w.owner.auditLog.findMany({
          where: { schoolId: w.schoolA },
          select: { action: true },
        })
      ).map((a) => a.action);
      for (const action of [
        'payment.recorded',
        'payment.reversed',
        'payment.refunded',
        'payment.released',
        'payment.confirmed',
        'payment.rejected',
        'invoice.issued',
        'invoice.adjusted',
        'invoice.cancelled',
        'cash_session.closed',
        'expense.void',
      ]) {
        expect(actions).toContain(action);
      }
    });
  });
});
