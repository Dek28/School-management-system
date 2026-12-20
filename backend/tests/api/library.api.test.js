import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/database/tenant.js';
import { isIsbn } from '../../src/modules/library/library.routes.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const dayOffset = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const refused = (res, pattern) => {
  expect(res.status).toBe(422);
  expect(res.body.error.message).toMatch(pattern);
};

describe('library', () => {
  let w;
  let admin;
  let librarian;
  let teacher;
  let parent;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const put = (s, path, body) => w.api().put(`${API}${path}`).set(s.auth).send(body);
  const lend = (copy, student) =>
    post(librarian, '/library/loans', { copyId: copy.id, studentId: fx.students[student] });
  const copyNow = async (copy) =>
    ok(await get(librarian, `/library/copies/lookup?code=${copy.barcode}`));
  const book = async (title, copies, extra = {}) => {
    const made = ok(await post(librarian, '/library/books', { title, ...extra }), 201);
    const list = ok(
      await post(librarian, `/library/books/${made.id}/copies`, { count: copies, price: '8.00' }),
      201,
    );
    return { ...made, list };
  };
  const giveBack = (loan, body = {}) =>
    post(librarian, `/library/loans/${loan.id}/return`, { version: loan.version, ...body });
  // Time cannot be moved for one request: the owner backdates a loan past the guard triggers.
  const makeOverdue = (loanId, days) =>
    w.owner.$transaction([
      w.owner.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'"),
      w.owner.$executeRawUnsafe(
        `UPDATE library_loans SET loaned_on = CURRENT_DATE - 30, due_on = CURRENT_DATE - ${days}
          WHERE id = '${loanId}'`,
      ),
    ]);

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    await w.invite(admin, 'lib@a.example.test', [w.rolesA.LIBRARIAN.id], 'Lee Brarian');
    librarian = await w.login('lib@a.example.test');
    teacher = await w.login('teacher@a.example.test');
    await w.invite(admin, 'parent@a.example.test', [w.rolesA.PARENT.id], 'Pat Parent');
    parent = await w.login('parent@a.example.test');
    fx.students = [];
    for (let n = 0; n < 4; n += 1) {
      const s = ok(
        await post(admin, '/students', {
          firstName: `Reader${n}`,
          lastName: 'Test',
          dateOfBirth: '2014-03-01',
          gender: 'MALE',
          admissionDate: dayOffset(-100),
        }),
        201,
      );
      fx.students.push(s.id);
    }
    ok(
      await put(librarian, '/library/settings', {
        version: 0,
        loanDays: 14,
        maxLoans: 2,
        maxRenewals: 1,
        finePerDay: '0.25',
      }),
    );
  });

  afterAll(() => w?.close());

  describe('catalogue and copies', () => {
    it('validates ISBN check digits', () => {
      expect(isIsbn('9780306406157')).toBe(true);
      expect(isIsbn('0306406152')).toBe(true);
      expect(isIsbn('9780306406158')).toBe(false);
      expect(isIsbn('12345')).toBe(false);
    });

    it('records each physical copy with its own accession number', async () => {
      const b = await book('Atlas', 3, {
        isbn: '978-0-306-40615-7',
        authors: ['A. Writer', 'B. Writer'],
        publisher: 'Press',
        category: 'Geography',
      });
      expect(b.isbn).toBe('9780306406157');
      expect(b.authors).toEqual(['A. Writer', 'B. Writer']);
      expect(new Set(b.list.map((c) => c.accessionNumber)).size).toBe(3);
      const found = ok(await get(parent, '/library/books?q=writer'));
      expect(found.map((x) => [x.title, x.copies, x.available])).toContainEqual(['Atlas', 3, 3]);
      fx.atlas = b;
      refused(
        await post(librarian, '/library/books', { title: 'Copy', isbn: '9780306406157' }),
        /already has that ISBN/,
      );
      refused(
        await post(librarian, `/library/books/${b.id}/copies`, {
          accessionNumber: b.list[0].accessionNumber,
        }),
        /already used/,
      );
    });

    it('lets only librarians change anything', async () => {
      for (const s of [teacher, parent]) {
        expect((await post(s, '/library/books', { title: 'x' })).status).toBe(403);
        expect((await lend(fx.atlas.list[0], 0).set(s.auth)).status).toBe(403);
        expect((await get(s, '/library/loans')).status).toBe(403);
        expect((await get(s, '/library/fines')).status).toBe(403);
      }
    });
  });

  describe('circulation', () => {
    it('lends a copy to one person at a time and keeps its status in step', async () => {
      const [copy] = fx.atlas.list;
      const loan = ok(await lend(copy, 0), 201);
      expect(loan.dueOn).toBe(dayOffset(14));
      expect((await copyNow(copy)).status).toBe('ON_LOAN');
      refused(await lend(copy, 1), /already on loan to Reader0/);
      // The status cannot be edited around the loan.
      const now = await copyNow(copy);
      refused(
        await put(librarian, `/library/copies/${copy.id}`, {
          version: now.version,
          condition: 'GOOD',
          status: 'AVAILABLE',
        }),
        /only by lending and returning/,
      );
      await expect(
        withTenant(w.prisma, w.schoolA, (tx) =>
          tx.bookCopy.update({ where: { id: copy.id }, data: { status: 'AVAILABLE' } }),
        ),
      ).rejects.toThrow(/match its loans/);
      ok(await giveBack(loan));
      expect((await copyNow(copy)).status).toBe('AVAILABLE');
      refused(
        await giveBack(ok(await get(librarian, '/library/loans?status=RETURNED'))[0]),
        /closed/,
      );
    });

    it('never lets two simultaneous requests take one copy', async () => {
      const [copy] = (await book('Rare', 1)).list;
      const results = await Promise.all([lend(copy, 0), lend(copy, 1)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      const [open] = ok(await get(librarian, `/library/loans?copyId=${copy.id}&status=OPEN`));
      ok(await giveBack(open));
    });

    it('applies the loan limit and renewal rules', async () => {
      const b = await book('Limits', 3);
      const first = ok(await lend(b.list[0], 2), 201);
      const second = ok(await lend(b.list[1], 2), 201);
      refused(await lend(b.list[2], 2), /limit/);
      const renewed = ok(
        await post(librarian, `/library/loans/${first.id}/renew`, { version: first.version }),
      );
      expect(renewed.renewals).toBe(1);
      refused(
        await post(librarian, `/library/loans/${first.id}/renew`, { version: renewed.version }),
        /No renewals/,
      );
      ok(await giveBack(renewed));
      ok(await giveBack(second));
    });

    it('charges an overdue fine per day, once, and blocks further loans', async () => {
      const b = await book('Late', 2);
      const loan = ok(await lend(b.list[0], 3), 201);
      await makeOverdue(loan.id, 4);
      refused(await lend(b.list[1], 3), /overdue/);
      refused(
        await post(librarian, `/library/loans/${loan.id}/renew`, { version: loan.version }),
        /overdue/,
      );
      ok(await giveBack(loan));
      const [fine] = ok(await get(librarian, '/library/fines?status=OPEN'));
      expect([fine.kind, fine.amount]).toEqual(['OVERDUE', '1.00']);
      const settle = (body) =>
        post(librarian, `/library/fines/${fine.id}/settle`, { version: fine.version, ...body });
      refused(await settle({ outcome: 'WAIVED' }), /reason/);
      expect(ok(await settle({ outcome: 'PAID' })).status).toBe('PAID');
      expect((await settle({ outcome: 'PAID' })).status).toBe(409);
      await expect(
        w.owner.libraryFine.update({ where: { id: fine.id }, data: { amount: '0.01' } }),
      ).rejects.toThrow();
    });

    it('handles damaged and lost books', async () => {
      const b = await book('Fragile', 2);
      const damaged = ok(await lend(b.list[0], 3), 201);
      ok(await giveBack(damaged, { damaged: true, damageFee: '2.50' }));
      expect((await copyNow(b.list[0])).condition).toBe('DAMAGED');
      const lost = ok(await lend(b.list[1], 3), 201);
      ok(await post(librarian, `/library/loans/${lost.id}/lost`, { version: lost.version }));
      expect((await copyNow(b.list[1])).status).toBe('LOST');
      refused(await lend(b.list[1], 0), /lost/);
      const fines = ok(await get(librarian, '/library/fines?status=OPEN'));
      expect(fines.map((f) => [f.kind, f.amount]).sort()).toEqual([
        ['DAMAGED', '2.50'],
        ['LOST', '8.00'],
      ]);
    });

    it('keeps a reserved title for the person waiting first', async () => {
      const b = await book('Popular', 1);
      const reserve = (n) =>
        post(librarian, '/library/reservations', { bookId: b.id, studentId: fx.students[n] });
      refused(await reserve(1), /lend it instead/);
      const loan = ok(await lend(b.list[0], 0), 201);
      ok(await reserve(1), 201);
      refused(await reserve(1), /already waiting/);
      refused(
        await post(librarian, `/library/loans/${loan.id}/renew`, { version: loan.version }),
        /waiting/,
      );
      ok(await giveBack(loan));
      refused(await lend(b.list[0], 2), /reserved/);
      ok(await giveBack(ok(await lend(b.list[0], 1), 201)));
      expect(ok(await get(librarian, '/library/reservations'))).toEqual([]);
    });
  });

  describe('offline circulation', () => {
    const device = async () => {
      const deviceId = randomUUID();
      ok(await w.api().post(`${API}/sync/devices`).set(librarian.auth).send({ deviceId }));
      return { deviceId, headers: { ...librarian.auth, 'X-Device-Id': deviceId } };
    };
    const push = async (d, payload, over = {}) => {
      const operation = {
        opId: randomUUID(),
        deviceId: d.deviceId,
        entityType: 'library.circulation',
        entityId: randomUUID(),
        opType: 'CREATE',
        payload,
        baseVersion: null,
        createdAtLocal: Date.now(),
        ...over,
      };
      const res = await w
        .api()
        .post(`${API}/sync/push`)
        .set(d.headers)
        .send({ protocolVersion: 1, operations: [operation] });
      return { operation, result: ok(res).results[0] };
    };
    const loanOp = (copy, n) => ({
      type: 'LOAN',
      copyId: copy.id,
      studentId: fx.students[n],
      onDate: dayOffset(0),
    });

    it('holds a second offline loan of the same copy until a librarian reconciles', async () => {
      const [copy] = (await book('Offline', 1)).list;
      const one = await device();
      const two = await device();
      const first = await push(one, loanOp(copy, 0));
      expect(first.result.serverRecord.status).toBe('APPLIED');
      const second = await push(two, loanOp(copy, 1));
      // Accepted (nothing is lost) but not a loan.
      expect(second.result.status).toBe('APPLIED');
      expect(second.result.serverRecord.status).toBe('NEEDS_REVIEW');
      expect(second.result.serverRecord.problem).toMatch(/already on loan to Reader0/);
      const open = () => get(librarian, `/library/loans?copyId=${copy.id}&status=OPEN`);
      expect(ok(await open()).map((l) => l.borrower)).toEqual(['Reader0 Test']);

      const [held] = ok(await get(librarian, '/library/circulation'));
      const apply = (v) => post(librarian, `/library/circulation/${held.id}/apply`, { version: v });
      refused(await apply(held.version), /already on loan/);
      // The first borrower hands it back; then the held loan can be applied.
      ok(await giveBack(ok(await open())[0]));
      expect(ok(await apply(held.version)).status).toBe('APPLIED');
      expect(ok(await open()).map((l) => l.borrower)).toEqual(['Reader1 Test']);
      expect(ok(await get(librarian, '/library/circulation'))).toEqual([]);
      ok(await giveBack(ok(await open())[0]));
    });

    it('returns a copy, ignores a repeated push and holds what does not fit', async () => {
      const [copy] = (await book('Offline return', 1)).list;
      const d = await device();
      await push(d, loanOp(copy, 2));
      const back = { type: 'RETURN', copyId: copy.id, onDate: dayOffset(0) };
      const sent = await push(d, back);
      expect(sent.result.serverRecord.status).toBe('APPLIED');
      const again = await push(d, back, sent.operation);
      expect(again.result.status).toBe('DUPLICATE');
      expect((await push(d, back)).result.serverRecord.status).toBe('NEEDS_REVIEW');
      const [held] = ok(await get(librarian, '/library/circulation'));
      ok(
        await post(librarian, `/library/circulation/${held.id}/dismiss`, {
          version: held.version,
        }),
      );
      expect((await copyNow(copy)).status).toBe('AVAILABLE');
    });

    it('refuses someone who may not circulate', async () => {
      const deviceId = randomUUID();
      ok(await w.api().post(`${API}/sync/devices`).set(teacher.auth).send({ deviceId }));
      const d = { deviceId, headers: { ...teacher.auth, 'X-Device-Id': deviceId } };
      const [copy] = fx.atlas.list;
      expect((await push(d, loanOp(copy, 0))).result.status).toBe('REJECTED');
    });
  });

  describe('reports, history and isolation', () => {
    it('reports the inventory and shows borrowers only their own history', async () => {
      const r = ok(await get(librarian, '/library/reports'));
      expect(r.copies.LOST).toBe(1);
      expect(r.fines.OPEN.total).toBe('10.50');
      expect(r.popular.length).toBeGreaterThan(0);
      expect(ok(await get(parent, '/library/mine'))).toEqual({ loans: [], fines: [] });
    });

    it('another school sees nothing', async () => {
      const b = w.adminB;
      expect(ok(await get(b, '/library/books'))).toEqual([]);
      expect(ok(await get(b, '/library/loans'))).toEqual([]);
      expect((await get(b, `/library/books/${fx.atlas.id}`)).status).toBe(404);
      const res = await post(b, '/library/loans', {
        copyId: fx.atlas.list[0].id,
        studentId: fx.students[0],
      });
      expect([404, 422]).toContain(res.status);
    });
  });
});
