import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/database/tenant.js';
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

describe('inventory, assets and transport', () => {
  let w;
  let admin;
  let keeper;
  let officer;
  let accountant;
  let teacher;
  const fx = {};

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const post = (s, path, body = {}) => w.api().post(`${API}${path}`).set(s.auth).send(body);
  const login = async (email, role) => {
    await w.invite(w.adminA, email, [w.rolesA[role].id], `The ${role}`);
    return w.login(email);
  };
  const asSchool = (fn) => withTenant(w.prisma, w.schoolA, fn);

  beforeAll(async () => {
    w = await buildWorld();
    admin = w.adminA;
    keeper = await login('store@a.example.test', 'STOREKEEPER');
    officer = await login('bus@a.example.test', 'TRANSPORT_OFFICER');
    accountant = await login('money@a.example.test', 'ACCOUNTANT');
    teacher = await w.login('teacher@a.example.test');
  });

  afterAll(() => w?.close());

  describe('inventory', () => {
    const item = async () =>
      ok(await get(keeper, '/inventory/items')).find((i) => i.id === fx.item);

    it('keeps stock equal to its movements and never below zero', async () => {
      const made = ok(
        await post(keeper, '/inventory/items', {
          code: 'CHALK',
          name: 'Chalk',
          unit: 'box',
          minStock: 3,
        }),
        201,
      );
      fx.item = made.id;
      expect(made.onHand).toBe(0);
      ok(await post(keeper, '/inventory/receipts', { itemId: fx.item, quantity: 10 }), 201);
      refused(
        await post(keeper, '/inventory/issues', { itemId: fx.item, quantity: 11 }),
        /Only 10 box/,
      );
      const both = await Promise.all(
        [6, 6].map((quantity) => post(keeper, '/inventory/issues', { itemId: fx.item, quantity })),
      );
      expect(both.map((r) => r.status).sort()).toEqual([201, 422]);
      expect((await item()).onHand).toBe(4);
      ok(await post(keeper, '/inventory/issues', { itemId: fx.item, quantity: 1 }), 201);
      expect((await item()).low).toBe(true);
      const alerts = await w.owner.notification.findMany({ where: { sourceId: fx.item } });
      expect(alerts.length).toBeGreaterThan(0);
    });

    it('refuses to write stock or rewrite history directly', async () => {
      await expect(
        asSchool((tx) =>
          tx.inventoryItem.update({
            where: { schoolId_id: { schoolId: w.schoolA, id: fx.item } },
            data: { onHand: 99 },
          }),
        ),
      ).rejects.toThrow(/stock movement/);
      await expect(w.owner.stockMovement.updateMany({ data: { quantity: 1 } })).rejects.toThrow();
      await expect(asSchool((tx) => tx.stockMovement.deleteMany())).rejects.toThrow();
    });

    it('corrects stock only with permission and against what was seen', async () => {
      const seen = await item();
      const body = {
        itemId: fx.item,
        counted: 7,
        reason: 'Stock take',
        version: seen.version,
      };
      expect((await post(keeper, '/inventory/adjustments', body)).status).toBe(403);
      expect(ok(await post(admin, '/inventory/adjustments', body), 201).quantity).toBe(4);
      expect((await post(admin, '/inventory/adjustments', body)).status).toBe(409);
      const today = new Date().toISOString().slice(0, 10);
      const report = ok(await get(keeper, `/inventory/report?from=${today}&to=${today}`));
      expect(report.items[0]).toMatchObject({
        received: 10,
        issued: 7,
        adjusted: 4,
        onHand: 7,
      });
    });

    it('holds an offline entry that no longer fits', async () => {
      const deviceId = randomUUID();
      ok(await post(keeper, '/sync/devices', { deviceId }));
      const offline = (type, quantity) => ({
        opId: randomUUID(),
        deviceId,
        entityType: 'inventory.movement',
        entityId: randomUUID(),
        opType: 'CREATE',
        payload: {
          type,
          itemId: fx.item,
          quantity,
          onDate: new Date().toISOString().slice(0, 10),
        },
        baseVersion: null,
        createdAtLocal: Date.now(),
      });
      const pushed = ok(
        await w
          .api()
          .post(`${API}/sync/push`)
          .set({ ...keeper.auth, 'X-Device-Id': deviceId })
          .send({ protocolVersion: 1, operations: [offline('ISSUE', 2), offline('ISSUE', 20)] }),
      );
      expect(pushed.results.map((r) => r.status)).toEqual(['APPLIED', 'APPLIED']);
      expect((await item()).onHand).toBe(5);
      const [held] = ok(await get(admin, '/inventory/movements?status=HELD'));
      expect(held.holdReason).toMatch(/Only/);
      const decide = (decision) =>
        post(admin, `/inventory/movements/${held.id}/decide`, {
          version: held.version,
          decision,
        });
      refused(await decide('POST'), /Only/);
      expect(ok(await decide('REJECT')).status).toBe('REJECTED');
      expect((await item()).onHand).toBe(5);
    });
  });

  describe('assets', () => {
    it('keeps a history and freezes a disposed asset', async () => {
      const asset = ok(
        await post(keeper, '/assets', {
          name: 'Projector',
          condition: 'NEW',
          location: 'Room 1',
          cost: '250',
        }),
        201,
      );
      expect(asset.assetNo).toMatch(/^AST-\d{6}$/);
      const act = (s, path, body) => post(s, `/assets/${asset.id}/${path}`, body);
      expect((await act(teacher, 'transfer', { version: 1 })).status).toBe(403);
      const moved = ok(await act(keeper, 'transfer', { version: 1, location: 'Library' }));
      expect(moved.location).toBe('Library');
      expect((await act(keeper, 'transfer', { version: 1, location: 'x' })).status).toBe(409);
      const inRepair = ok(
        await act(keeper, 'maintenance', {
          version: moved.version,
          action: 'START',
          note: 'Lamp',
        }),
      );
      const back = ok(
        await act(keeper, 'maintenance', {
          version: inRepair.version,
          action: 'END',
          note: 'Replaced',
          cost: '20',
        }),
      );
      const disposal = {
        version: back.version,
        method: 'SCRAPPED',
        reason: 'Burnt out',
        onDate: new Date().toISOString().slice(0, 10),
      };
      expect((await act(keeper, 'dispose', disposal)).status).toBe(403);
      expect(ok(await act(admin, 'dispose', disposal)).status).toBe('DISPOSED');
      refused(
        await act(keeper, 'condition', { version: back.version + 1, condition: 'GOOD' }),
        /disposed/,
      );
      const history = ok(await get(keeper, `/assets/${asset.id}/history`));
      expect(history).toHaveLength(5);
      await expect(asSchool((tx) => tx.assetEvent.deleteMany())).rejects.toThrow();
    });
  });

  describe('transport', () => {
    const student = async (firstName) =>
      ok(
        await post(admin, '/students', {
          firstName,
          lastName: 'Rider',
          gender: 'FEMALE',
          dateOfBirth: '2015-01-01',
          admissionDate: '2025-01-01',
        }),
        201,
      ).id;

    it('never seats more students than the vehicle holds', async () => {
      const vehicle = ok(
        await post(officer, '/transport/vehicles', { plate: 'BUS-1', name: 'Bus', capacity: 1 }),
        201,
      );
      const route = ok(
        await post(officer, '/transport/routes', {
          name: 'North',
          vehicleId: vehicle.id,
          fee: '15.00',
        }),
        201,
      );
      refused(
        await post(officer, '/transport/routes', {
          name: 'South',
          vehicleId: vehicle.id,
          fee: '1',
        }),
        /already serves/,
      );
      const pickup = ok(
        await post(officer, `/transport/routes/${route.id}/pickups`, {
          name: 'Market',
          pickupTime: '07:15',
        }),
        201,
      );
      fx.students = [await student('Amina'), await student('Bile')];
      const both = await Promise.all(
        fx.students.map((studentId) =>
          post(officer, '/transport/assignments', { studentId, pickupId: pickup.id }),
        ),
      );
      expect(both.map((r) => r.status).sort()).toEqual([201, 422]);
      const riders = ok(await get(officer, `/transport/routes/${route.id}/students`));
      expect(riders).toHaveLength(1);
    });

    it('bills each rider once a month, by someone allowed to', async () => {
      const year = ok(
        await post(admin, '/academics/years', {
          name: '2026/27',
          startDate: '2026-09-01',
          endDate: '2027-07-31',
        }),
        201,
      );
      const category = ok(
        await post(admin, '/finance/categories', { name: 'Transport', kind: 'TRANSPORT' }),
        201,
      );
      const body = {
        period: new Date().toISOString().slice(0, 7),
        academicYearId: year.id,
        feeCategoryId: category.id,
        dueDate: '2027-07-31',
      };
      expect((await post(officer, '/transport/bill', body)).status).toBe(403);
      expect(ok(await post(accountant, '/transport/bill', body)).created).toBe(1);
      expect(ok(await post(accountant, '/transport/bill', body))).toMatchObject({
        created: 0,
        skipped: 1,
      });
      const invoices = await w.owner.invoice.findMany();
      expect(invoices.map((i) => i.totalAmount.toFixed(2))).toEqual(['15.00']);
    });

    it('tracks vehicle maintenance', async () => {
      const [vehicle] = ok(await get(officer, '/transport/vehicles'));
      const service = ok(
        await post(officer, '/transport/services', {
          vehicleId: vehicle.id,
          title: 'Oil change',
          dueOn: '2026-01-01',
        }),
        201,
      );
      expect(ok(await get(officer, '/transport/services'))[0].overdue).toBe(true);
      ok(
        await post(officer, `/transport/services/${service.id}/done`, {
          version: 1,
          doneOn: '2026-01-02',
          nextDueOn: '2027-01-02',
        }),
      );
      expect(ok(await get(officer, '/transport/services'))).toHaveLength(2);
    });
  });

  it('gives pick-lists of names to those who may not open staff records', async () => {
    for (const [s, path] of [
      [keeper, '/inventory/lookups'],
      [keeper, '/assets/lookups'],
      [officer, '/transport/lookups'],
    ]) {
      expect((await get(s, '/staff')).status).toBe(403);
      expect(Object.keys(ok(await get(s, path)))).toEqual(['staff', 'departments']);
    }
  });

  it('shows another school nothing', async () => {
    for (const path of ['/inventory/items', '/assets', '/transport/routes']) {
      expect(ok(await get(w.adminB, path))).toEqual([]);
    }
  });
});
