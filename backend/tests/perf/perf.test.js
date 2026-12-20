// the security review module measurements. Skipped unless PERF=1:   PERF=1 npx vitest run tests/perf
// Numbers describe this development machine with a Docker PostgreSQL, one process, no network.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL_VERSION } from '@sms/shared';
import { buildWorld } from '../api/world.js';

const API = '/api/v1';
const STUDENTS = 3000;
const results = [];

async function time(label, fn, runs = 5) {
  const samples = [];
  for (let i = 0; i < runs; i += 1) {
    const t = performance.now();
    await fn();
    samples.push(performance.now() - t);
  }
  samples.sort((a, b) => a - b);
  const row = {
    label,
    median: Math.round(samples[Math.floor(runs / 2)]),
    worst: Math.round(samples.at(-1)),
  };
  results.push(row);
  return row;
}

describe.skipIf(!process.env.PERF)('performance', () => {
  let w;
  let get;

  beforeAll(async () => {
    w = await buildWorld();
    get = (path, s = w.adminA) => w.api().get(`${API}${path}`).set(s.auth);
    await w.owner.student.createMany({
      data: Array.from({ length: STUDENTS }, (_, i) => ({
        schoolId: w.schoolA,
        admissionNo: `P${String(i).padStart(5, '0')}`,
        firstName: `First${i}`,
        lastName: `Last${i % 97}`,
        dateOfBirth: new Date('2014-03-01'),
        gender: i % 2 ? 'MALE' : 'FEMALE',
        admissionDate: new Date('2026-01-05'),
      })),
    });
  }, 300_000);

  afterAll(async () => {
    console.log(
      `\nPERF (${STUDENTS} students)\n${results.map((r) => `${r.label.padEnd(46)} median ${String(r.median).padStart(5)} ms   worst ${String(r.worst).padStart(5)} ms`).join('\n')}\n`,
    );
    await w?.close();
  });

  it('lists and searches a large student register', async () => {
    expect(
      (
        await time('GET /students (page of 25)', async () =>
          expect((await get('/students')).status).toBe(200),
        )
      ).median,
    ).toBeLessThan(1000);
    await time('GET /students?pageSize=100&page=20', () => get('/students?pageSize=100&page=20'));
    expect(
      (await time('GET /students?q=Last42 (search)', () => get('/students?q=Last42'))).median,
    ).toBeLessThan(1500);
  });

  it('aggregates for dashboards and reports', async () => {
    await time('GET /dashboard', async () => expect((await get('/dashboard')).status).toBe(200));
    await time('GET /reports/population', async () =>
      expect((await get('/reports/population')).status).toBe(200),
    );
    await time('GET /reports/enrolment-grade', () => get('/reports/enrolment-grade'));
    await time('GET /reports/collections', () => get('/reports/collections'));
  });

  it('synchronises a batch of operations and downloads changes', async () => {
    const deviceId = randomUUID();
    await w.api().post(`${API}/sync/devices`).set(w.adminA.auth).send({ deviceId });
    const headers = { ...w.adminA.auth, 'X-Device-Id': deviceId };
    const ops = () =>
      Array.from({ length: 100 }, () => ({
        opId: randomUUID(),
        deviceId,
        entityType: 'test.note',
        entityId: randomUUID(),
        opType: 'CREATE',
        payload: { text: 'bulk' },
        baseVersion: null,
      }));
    const push = await time(
      'POST /sync/push (100 operations)',
      async () => {
        const res = await w
          .api()
          .post(`${API}/sync/push`)
          .set(headers)
          .send({ protocolVersion: SYNC_PROTOCOL_VERSION, operations: ops() });
        expect(res.body.data.results.every((r) => r.status === 'APPLIED')).toBe(true);
      },
      3,
    );
    results.push({
      label: '  = operations per second',
      median: Math.round(100 / (push.median / 1000)),
      worst: 0,
    });
    await time(
      'GET /sync/pull (500 changes)',
      () => w.api().get(`${API}/sync/pull?limit=500`).set(headers),
      3,
    );
  });

  it('serves many users at once', async () => {
    const started = performance.now();
    const responses = await Promise.all(
      Array.from({ length: 40 }, (_, i) => get(i % 2 ? '/students' : '/dashboard')),
    );
    const total = Math.round(performance.now() - started);
    results.push({
      label: '40 concurrent requests (students/dashboard)',
      median: total,
      worst: total,
    });
    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(total).toBeLessThan(15_000);
  });
});
