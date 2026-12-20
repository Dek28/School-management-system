import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addPeriod } from '../../src/modules/subscriptions/period.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('billing periods', () => {
  it('end the day before the next one starts, also at month ends', () => {
    const end = (start, unit, n) => addPeriod(new Date(start), unit, n).toISOString().slice(0, 10);
    expect(end('2026-03-15', 'MONTHLY')).toBe('2026-04-14');
    expect(end('2026-03-01', 'MONTHLY')).toBe('2026-03-31');
    expect(end('2026-01-31', 'MONTHLY')).toBe('2026-02-28');
    expect(end('2026-05-10', 'ANNUAL')).toBe('2027-05-09');
    expect(end('2026-05-10', 'DAYS', 30)).toBe('2026-06-08');
  });
});

describe('subscriptions and platform administration', () => {
  let w;
  let plans;
  let adminA;

  const get = (s, path) => w.api().get(`${API}${path}`).set(s.auth);
  const send = (method, s, path, body = {}) =>
    w.api()[method](`${API}${path}`).set(s.auth).send(body);
  const post = (s, path, body) => send('post', s, path, body);
  const platform = (path) => get(w.platform, `/platform${path}`);
  const detail = async (school = w.schoolA) =>
    ok(await platform(`/schools/${school}/subscription`));

  /** Replaces school A's subscription, keeping the trial plan unless told otherwise. */
  async function setSubscription(changes) {
    const { record } = await detail();
    return send('put', w.platform, `/platform/schools/${w.schoolA}/subscription`, {
      planId: record.planId,
      cycle: record.cycle,
      startsOn: day(-60),
      endsOn: day(30),
      version: record.version,
      ...changes,
    });
  }
  const invite = (email) =>
    post(adminA, '/users/invite', {
      email,
      fullName: 'Another Person',
      roleIds: [w.rolesA.TEACHER.id],
    });
  const student = (firstName) =>
    post(adminA, '/students', {
      firstName,
      lastName: 'Limit',
      gender: 'MALE',
      dateOfBirth: '2015-01-01',
      admissionDate: day(-10),
    });

  beforeAll(async () => {
    w = await buildWorld();
    adminA = w.adminA;
    plans = Object.fromEntries(ok(await platform('/plans')).map((p) => [p.code, p]));
  }, 120_000);
  afterAll(() => w?.close());

  it('gives a new school a free trial with every module', async () => {
    expect(Object.keys(plans).sort()).toEqual([
      'BASIC',
      'ENTERPRISE',
      'PROFESSIONAL',
      'STANDARD',
      'TRIAL',
    ]);
    const d = await detail();
    expect(d.subscription).toMatchObject({ plan: 'TRIAL', state: 'TRIAL', endsOn: day(29) });
    expect(d.subscription.limits).toEqual({ students: null, users: null, storageMb: null });
    expect(d.administrators[0]).toMatchObject({ email: 'admin@a.example.test', status: 'ACTIVE' });
    expect(d.onboarding.steps.find((s) => s.key === 'activation').done).toBe(true);
    expect(d.usage.users).toBe(2);
  });

  it('keeps platform endpoints and other schools closed to school users', async () => {
    for (const path of ['/platform/plans', '/platform/subscriptions', '/platform/revenue']) {
      expect((await get(adminA, path)).status).toBe(403);
    }
    const teacher = await w.login('teacher@a.example.test');
    expect((await get(teacher, '/subscription')).status).toBe(403);
    // The platform sees counts, not records.
    expect((await get(w.platform, '/students')).status).toBe(403);
  });

  it('closes the modules a school’s plan does not include', async () => {
    expect((await get(adminA, '/finance/invoices')).status).not.toBe(403);
    ok(await setSubscription({ disabledModules: ['finance'] }));
    expect((await get(adminA, '/finance/invoices')).status).toBe(403);
    const me = ok(await get(adminA, '/auth/me'));
    expect(me.permissions.some((p) => p.startsWith('finance.'))).toBe(false);
    expect(me.permissions).toContain('students.read');
    const open = ok(await get(adminA, '/reports'));
    expect(open.some((r) => r.group === 'Financial' && r.key === 'collections')).toBe(false);
    // School B is unaffected.
    expect((await get(w.adminB, '/finance/invoices')).status).not.toBe(403);
    ok(await setSubscription({ disabledModules: [] }));
  });

  it('holds a school to its student and user limits', async () => {
    ok(await setSubscription({ studentLimit: 1, userLimit: 3 }));
    ok(await student('First'), 201);
    const second = await student('Second');
    expect(second.status).toBe(403);
    expect(second.body.error.code).toBe('PLAN_LIMIT_REACHED');

    ok(await invite('third@a.example.test'), 201);
    const fourth = await invite('fourth@a.example.test');
    expect(fourth.status).toBe(403);
    expect(fourth.body.error.code).toBe('PLAN_LIMIT_REACHED');
    const { usage } = ok(await get(adminA, '/subscription'));
    expect(usage).toMatchObject({ students: 1, users: 3 });
    ok(await setSubscription({ studentLimit: null, userLimit: null }));
  });

  it('turns offline work off when the plan says so', async () => {
    ok(await setSubscription({ offlineEnabled: false }));
    const res = await get(adminA, '/sync/conflicts');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OFFLINE_NOT_AVAILABLE');
    ok(await setSubscription({ offlineEnabled: null }));
    expect((await get(adminA, '/sync/conflicts')).status).toBe(200);
  });

  it('allows work during grace, then reading only, and keeps the data', async () => {
    ok(await setSubscription({ endsOn: day(-1) }));
    expect((await detail()).subscription.state).toBe('GRACE');
    ok(await student('Grace'), 201);

    ok(await setSubscription({ endsOn: day(-30) }));
    expect((await detail()).subscription.state).toBe('EXPIRED');
    const blocked = await student('Late');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('SUBSCRIPTION_EXPIRED');
    expect(ok(await get(adminA, '/students')).length).toBeGreaterThan(0);
    ok(await get(adminA, '/reports/population?format=csv').buffer(), 200);
    // Help can still be asked for.
    ok(await post(adminA, '/support/tickets', { subject: 'Renew', body: 'How do we pay?' }), 201);
    expect((await get(w.adminB, '/subscription')).body.data.subscription.state).toBe('TRIAL');
  });

  it('renews only when an invoice is paid in full, and counts the revenue', async () => {
    const path = `/platform/schools/${w.schoolA}/invoices`;
    const body = { planId: plans.BASIC.id, cycle: 'MONTHLY' };
    expect((await post(w.platform, path, body)).status).toBe(422); // no price yet

    ok(
      await send('patch', w.platform, `/platform/plans/${plans.BASIC.id}`, {
        priceMonthly: '25.00',
        version: plans.BASIC.version,
      }),
    );
    const invoice = ok(await post(w.platform, path, body), 201);
    expect(invoice).toMatchObject({ amount: '25', periodStart: `${day(0)}T00:00:00.000Z` });
    expect((await post(w.platform, path, body)).status).toBe(422); // one open invoice

    const pay = (amount) =>
      post(w.platform, `${path}/${invoice.id}/payments`, {
        amount,
        method: 'Bank transfer',
        paidOn: day(0),
      });
    expect((await pay('30.00')).status).toBe(422);
    expect(ok(await pay('10.00'), 201).settled).toBe(false);
    expect((await detail()).subscription.state).toBe('EXPIRED');
    expect((await post(w.platform, `${path}/${invoice.id}/void`)).status).toBe(422);
    expect(ok(await pay('15.00'), 201).settled).toBe(true);

    const d = await detail();
    expect(d.subscription).toMatchObject({ plan: 'BASIC', state: 'ACTIVE', cycle: 'MONTHLY' });
    expect(d.invoices[0].status).toBe('PAID');
    expect((await get(adminA, '/finance/invoices')).status).toBe(403); // Basic has no finance
    ok(await student('Renewed'), 201);

    const revenue = ok(await platform('/revenue'));
    expect(revenue.months).toEqual([
      { month: day(0).slice(0, 7), currency: 'USD', amount: '25.00', payments: 2 },
    ]);
    expect(revenue.outstanding).toEqual([]);
    expect(ok(await get(adminA, '/subscription')).invoices[0].payments).toHaveLength(2);
  });

  it('keeps billing and support inside each school in the database too', async () => {
    // Without a school in the transaction the database returns nothing.
    expect(await w.prisma.schoolSubscription.count()).toBe(0);
    expect(await w.prisma.subscriptionPayment.count()).toBe(0);
    const invoicesB = ok(await get(w.adminB, '/subscription')).invoices;
    expect(invoicesB).toEqual([]);
    expect(ok(await get(w.adminB, '/support/tickets'))).toEqual([]);
  });

  it('lets platform and school talk about a support request', async () => {
    const [ticket] = ok(await platform('/support'));
    expect(ticket.schoolName).toBe('School SCH-A');
    expect((await get(w.adminB, `/support/tickets/${ticket.id}`)).status).toBe(404);
    ok(
      await post(w.platform, `/platform/support/${ticket.id}/messages`, { body: 'Like so.' }),
      201,
    );
    const seen = ok(await get(adminA, `/support/tickets/${ticket.id}`));
    expect(seen.status).toBe('ANSWERED');
    expect(seen.messages.map((m) => m.fromPlatform)).toEqual([false, true]);
    ok(await post(w.platform, `/platform/support/${ticket.id}/close`));
  });

  it('lets a school administrator change branding and settings', async () => {
    const config = ok(await get(adminA, '/school/configuration'));
    const saved = ok(
      await send('patch', adminA, '/school/branding', {
        displayName: 'Sunrise School',
        version: config.branding.version,
      }),
    );
    expect(saved.displayName).toBe('Sunrise School');
    const stale = await send('patch', adminA, '/school/branding', {
      displayName: 'Old',
      version: config.branding.version,
    });
    expect(stale.status).toBe(409);
    ok(
      await send('patch', adminA, '/school/settings', {
        weekStartsOn: 0,
        version: config.settings.version,
      }),
    );
    const teacher = await w.login('teacher@a.example.test');
    expect((await get(teacher, '/school/configuration')).status).toBe(403);
  });

  it('lists schools with their state and records platform changes', async () => {
    const res = await platform('/subscriptions');
    expect(res.body.meta.total).toBe(2);
    expect(ok(res).map((s) => [s.code, s.subscription.state])).toEqual([
      ['SCH-A', 'ACTIVE'],
      ['SCH-B', 'TRIAL'],
    ]);
    const log = ok(await platform('/audit-logs?pageSize=100')).map((r) => r.action);
    expect(log).toEqual(
      expect.arrayContaining(['subscription.saved', 'subscription.payment.recorded']),
    );
  });
});
