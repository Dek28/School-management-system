import { randomUUID } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL_VERSION } from '@sms/shared';
import { createApp } from '../../src/app.js';
import { createRelayAgent } from '../../src/modules/localserver/agent.js';
import { backoffSeconds } from '../../src/modules/localserver/outbox.js';
import {
  generateIdentity,
  newEnrolmentToken,
  signRequest,
  verifySignature,
} from '../../src/modules/localserver/identity.js';
import { buildWorld } from './world.js';

const API = '/api/v1';
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

describe('school server identity and relay (cloud side)', () => {
  let w;
  let teacherUserId;
  let adminBUserId;
  let server; // { id, keys }

  const post = (path, body, headers = {}) => w.api().post(`${API}${path}`).set(headers).send(body);

  /** A request signed the way a school server signs it. */
  function signed(method, path, body, over = {}) {
    const keys = over.keys ?? server.keys;
    const text = body === undefined ? '' : JSON.stringify(body);
    const s = signRequest({
      privateKey: keys.privateKey,
      method,
      path: `${API}${path}`,
      body: text,
      ...(over.timestamp && { timestamp: over.timestamp }),
      ...(over.nonce && { nonce: over.nonce }),
    });
    const verb = method.toLowerCase();
    const agent = w.api();
    const req = agent[verb](`${API}${path}`).set({
      ...XRW,
      'X-Server-Id': over.id ?? server.id,
      'X-Server-Timestamp': s.timestamp,
      'X-Server-Nonce': s.nonce,
      'X-Server-Signature': s.signature,
      'X-Schema-Version': String(over.schema ?? 1),
    });
    return body === undefined ? req : req.send(over.sendInstead ?? body);
  }

  const note = (userId, fields = {}) => ({
    userId,
    op: {
      opId: randomUUID(),
      deviceId: randomUUID(),
      entityType: 'test.note',
      entityId: randomUUID(),
      opType: 'CREATE',
      payload: { text: 'written at school' },
      baseVersion: null,
      ...fields,
    },
  });
  const relay = (items, over) =>
    signed('POST', '/server-sync/push', { protocolVersion: 1, items }, over);

  beforeAll(async () => {
    w = await buildWorld();
    teacherUserId = (await w.owner.user.findUnique({ where: { email: 'teacher@a.example.test' } }))
      .id;
    adminBUserId = (await w.owner.user.findUnique({ where: { email: 'admin@b.example.test' } })).id;
  }, 120_000);
  afterAll(() => w?.close());

  it('lets only an administrator register a server, and shows the token once', async () => {
    const teacher = await w.login('teacher@a.example.test');
    expect((await w.api().get(`${API}/local-servers`).set(teacher.auth)).status).toBe(403);
    expect((await post('/local-servers', { name: 'Main office' }, teacher.auth)).status).toBe(403);

    const made = ok(await post('/local-servers', { name: 'Main office' }, w.adminA.auth), 201);
    expect(made.token).toMatch(/^srv_/);
    expect(made.server.status).toBe('PENDING');
    const listed = ok(await w.api().get(`${API}/local-servers`).set(w.adminA.auth));
    expect(JSON.stringify(listed)).not.toContain(made.token);
    const stored = await w.owner.localServer.findUnique({ where: { id: made.server.id } });
    expect(stored.enrolTokenHash).not.toContain('srv_');
    // Another school sees nothing of it.
    expect(ok(await w.api().get(`${API}/local-servers`).set(w.adminB.auth))).toEqual([]);

    // Enrol: bad key, wrong token, then the real one.
    const keys = generateIdentity();
    const body = { token: made.token, publicKey: keys.publicKey, schemaVersion: 1 };
    expect((await post('/server-sync/enrol', { ...body, publicKey: 'A'.repeat(60) })).status).toBe(
      422,
    );
    expect(
      (await post('/server-sync/enrol', { ...body, token: newEnrolmentToken().token })).status,
    ).toBe(403);
    const done = ok(await post('/server-sync/enrol', body));
    expect(done).toMatchObject({ schoolId: w.schoolA, serverId: made.server.id });
    // The token is spent.
    expect(
      (await post('/server-sync/enrol', { ...body, publicKey: generateIdentity().publicKey }))
        .status,
    ).toBe(403);
    server = { id: made.server.id, keys };
    const audit = await w.owner.auditLog.findMany({ where: { action: { startsWith: 'server.' } } });
    expect(audit.map((a) => a.action).sort()).toEqual(['server.created', 'server.enrolled']);
    expect(JSON.stringify(audit)).not.toContain(made.token);
  });

  it('refuses an expired enrolment token', async () => {
    const made = ok(await post('/local-servers', { name: 'Late' }, w.adminA.auth), 201);
    await w.owner.localServer.update({
      where: { id: made.server.id },
      data: { enrolExpiresAt: new Date(Date.now() - 1000) },
    });
    const res = await post('/server-sync/enrol', {
      token: made.token,
      publicKey: generateIdentity().publicKey,
      schemaVersion: 1,
    });
    expect(res.status).toBe(403);
  });

  it('accepts a correctly signed request and refuses everything else the same way', async () => {
    const hello = ok(await signed('GET', '/server-sync/handshake'));
    expect(hello).toMatchObject({ compatible: true, schoolId: w.schoolA });

    const messages = new Set();
    const bad = [
      await w.api().get(`${API}/server-sync/handshake`).set(XRW), // not signed
      await signed('GET', '/server-sync/handshake', undefined, { keys: generateIdentity() }), // wrong key
      await signed('GET', '/server-sync/handshake', undefined, { id: randomUUID() }), // unknown server
      await signed('GET', '/server-sync/handshake', undefined, {
        timestamp: Date.now() - 3_600_000,
      }), // too old
      await signed(
        'POST',
        '/server-sync/push',
        { protocolVersion: 1, items: [note(teacherUserId)] },
        {
          sendInstead: { protocolVersion: 1, items: [note(adminBUserId)] }, // body changed after signing
        },
      ),
    ];
    for (const res of bad) {
      expect(res.status).toBe(401);
      messages.add(res.body.error.code + res.body.error.message);
    }
    expect(messages.size).toBe(1);

    // The same signed request cannot be played twice.
    const nonce = 'n'.repeat(24);
    expect((await signed('GET', '/server-sync/handshake', undefined, { nonce })).status).toBe(200);
    expect((await signed('GET', '/server-sync/handshake', undefined, { nonce })).status).toBe(401);
  });

  it('applies relayed operations with the original user’s own rights, once', async () => {
    const first = note(teacherUserId);
    const res = ok(await relay([first]));
    expect(res.results[0]).toMatchObject({ opId: first.op.opId, status: 'APPLIED' });
    const row = await w.owner.syncTestNote.findFirst({ where: { id: first.op.entityId } });
    expect(row).toMatchObject({ schoolId: w.schoolA, text: 'written at school' });

    // Sent again (the acknowledgement was lost): acknowledged, not applied twice.
    const again = ok(await relay([first]));
    expect(again.results[0].status).toBe('DUPLICATE');
    expect(await w.owner.syncTestNote.count({ where: { id: first.op.entityId } })).toBe(1);

    // A newer version from someone with an old base is held as a conflict, not overwritten.
    const clash = {
      ...first,
      op: {
        ...first.op,
        opId: randomUUID(),
        opType: 'UPDATE',
        payload: { text: 'other' },
        baseVersion: 0,
      },
    };
    expect(ok(await relay([clash])).results[0].status).toBe('CONFLICT');
    expect((await w.owner.syncTestNote.findFirst({ where: { id: first.op.entityId } })).text).toBe(
      'written at school',
    );

    const log = await w.owner.auditLog.findMany({ where: { action: 'server.relayed' } });
    expect(log.length).toBeGreaterThanOrEqual(3);
    const counted = await w.owner.localServer.findUnique({ where: { id: server.id } });
    expect(counted.relayedTotal).toBe(2); // APPLIED + DUPLICATE
  });

  it('refuses operations of people who are not members, of other schools, or in another school', async () => {
    const stranger = note(randomUUID());
    const otherSchoolUser = note(adminBUserId);
    const wrongSchool = note(teacherUserId, { schoolId: w.schoolB });
    const out = ok(await relay([stranger, otherSchoolUser, wrongSchool])).results;
    expect(out[0]).toMatchObject({ status: 'REJECTED', code: 'USER_NOT_AUTHORISED' });
    expect(out[1]).toMatchObject({ status: 'REJECTED', code: 'USER_NOT_AUTHORISED' });
    expect(out[2]).toMatchObject({ status: 'REJECTED', code: 'WRONG_SCHOOL' });
    expect(
      await w.owner.syncTestNote.count({
        where: {
          id: { in: [stranger.op.entityId, otherSchoolUser.op.entityId, wrongSchool.op.entityId] },
        },
      }),
    ).toBe(0);
  });

  it('re-checks the user at the cloud: a suspended user’s queued work is refused', async () => {
    await w.owner.user.update({ where: { id: teacherUserId }, data: { status: 'SUSPENDED' } });
    const item = note(teacherUserId);
    expect(ok(await relay([item])).results[0]).toMatchObject({
      status: 'REJECTED',
      code: 'USER_NOT_AUTHORISED',
    });
    await w.owner.user.update({ where: { id: teacherUserId }, data: { status: 'ACTIVE' } });
  });

  it('refuses a server that is too old, and reports it at the handshake', async () => {
    const hello = ok(await signed('GET', '/server-sync/handshake', undefined, { schema: 0 }));
    expect(hello.compatible).toBe(false);
    const res = await relay([note(teacherUserId)], { schema: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SCHEMA_INCOMPATIBLE');
    expect(
      ok(await signed('GET', '/server-sync/handshake', undefined, { schema: 1 })).compatible,
    ).toBe(true);
  });

  it('stops a removed server straight away', async () => {
    const listed = ok(await w.api().get(`${API}/local-servers`).set(w.adminA.auth));
    const current = listed.find((s) => s.id === server.id);
    // A stale page cannot remove it by accident.
    expect(
      (
        await post(
          `/local-servers/${server.id}/revoke`,
          { version: current.version + 5 },
          w.adminA.auth,
        )
      ).status,
    ).toBe(409);
    // Another school cannot remove it.
    expect(
      (
        await post(
          `/local-servers/${server.id}/revoke`,
          { version: current.version },
          w.adminB.auth,
        )
      ).status,
    ).toBe(404);
    ok(
      await post(`/local-servers/${server.id}/revoke`, { version: current.version }, w.adminA.auth),
    );
    expect((await signed('GET', '/server-sync/handshake')).status).toBe(401);
    expect((await relay([note(teacherUserId)])).status).toBe(401);
  });

  it('plans backoff: 5 s, 15 s, 45 s … never more than 15 minutes', () => {
    const fixed = () => 0.5; // no jitter
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => backoffSeconds(n, fixed))).toEqual([
      5, 15, 45, 135, 405, 900, 900, 900,
    ]);
  });
});

describe('school server (local side)', () => {
  let w;
  let cloudApp;
  let identity;
  let clock;
  let deviceId;
  let adminUserId;

  const localPush = (auth, ops) =>
    w
      .api()
      .post(`${API}/sync/push`)
      .set({ ...auth, 'X-Device-Id': deviceId })
      .send({ protocolVersion: SYNC_PROTOCOL_VERSION, operations: ops });
  const op = (fields = {}) => ({
    opId: randomUUID(),
    deviceId,
    entityType: 'test.note',
    entityId: randomUUID(),
    opType: 'CREATE',
    payload: { text: 'during the outage' },
    baseVersion: null,
    ...fields,
  });
  const outbox = () => w.owner.relayOutbox.findMany({ orderBy: { id: 'asc' } });

  /** Routes the agent's requests into a cloud-mode copy of the app. */
  const toCloud = (calls) => async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, init });
    const req = request(cloudApp)[init.method.toLowerCase()](path).set(init.headers);
    const res = await (init.body ? req.send(JSON.parse(init.body)) : req);
    return { ok: res.status < 400, status: res.status, json: async () => res.body };
  };

  beforeAll(async () => {
    w = await buildWorld({ DEPLOYMENT_MODE: 'local' });
    cloudApp = createApp({
      env: { ...w.env, DEPLOYMENT_MODE: 'cloud' },
      logger: pino({ level: 'silent' }),
      prisma: w.prisma,
      mailer: w.mailer,
      aiProvider: null,
    });
    adminUserId = (await w.owner.user.findUnique({ where: { email: 'admin@a.example.test' } })).id;
    deviceId = randomUUID();
    ok(await w.api().post(`${API}/sync/devices`).set(w.adminA.auth).send({ deviceId }));

    const keys = generateIdentity();
    const registered = await w.owner.localServer.create({
      data: {
        schoolId: w.schoolA,
        name: 'Office',
        status: 'ACTIVE',
        publicKey: keys.publicKey,
        schemaVersion: 1,
      },
    });
    identity = {
      cloudUrl: 'http://cloud.test',
      serverId: registered.id,
      schoolId: w.schoolA,
      privateKey: keys.privateKey,
      publicKey: keys.publicKey,
    };
    clock = new Date();
  }, 120_000);
  afterAll(() => w?.close());

  it('does not offer cloud-only screens in local mode', async () => {
    expect((await w.api().get(`${API}/local-servers`).set(w.adminA.auth)).status).toBe(404);
    expect((await w.api().get(`${API}/server-sync/handshake`)).status).toBe(404);
  });

  it('queues exactly what it applied, in the same transaction', async () => {
    const a = op();
    const b = op({ payload: { text: '' } }); // refused: empty text
    const res = ok(await localPush(w.adminA.auth, [a, b]));
    expect(res.results.map((r) => r.status)).toEqual(['APPLIED', 'REJECTED']);
    // A resend is DUPLICATE and adds nothing.
    ok(await localPush(w.adminA.auth, [a]));
    const rows = await outbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ opId: a.opId, status: 'PENDING', userId: expect.any(String) });
    expect(rows[0].payload.payload.text).toBe('during the outage');

    const status = ok(await w.api().get(`${API}/server/status`).set(w.adminA.auth));
    expect(status).toMatchObject({ mode: 'local', outbox: { PENDING: 1, ACKED: 0 } });
    expect(
      (
        await w
          .api()
          .get(`${API}/server/status`)
          .set((await w.login('teacher@a.example.test')).auth)
      ).status,
    ).toBe(403);
  });

  it('keeps the work and retries later when the cloud cannot be reached', async () => {
    const agent = createRelayAgent({
      prisma: w.prisma,
      identity,
      now: () => clock,
      random: () => 0.5,
      fetchImpl: async () => {
        throw new Error('network down');
      },
    });
    expect(await agent.runOnce()).toEqual({ ok: false, reason: 'OFFLINE' });
    const status = ok(await w.api().get(`${API}/server/status`).set(w.adminA.auth));
    expect(status.lastError).toMatch(/could not be reached/);
    expect(status.outbox.PENDING).toBe(1);
  });

  /** A queued operation the cloud has never seen (as if this server had applied it alone). */
  async function queueUnseen(fields = {}, userId) {
    const o = op(fields);
    await w.owner.relayOutbox.create({
      data: { schoolId: w.schoolA, opId: o.opId, userId: userId ?? adminUserId, payload: o },
    });
    return o;
  }

  it('delivers to the cloud when it is back, records the acknowledgement, and does not repeat', async () => {
    clock = new Date(Date.now() + 3_600_000); // past the retry delay set while offline
    const fresh = await queueUnseen();
    const calls = [];
    const agent = createRelayAgent({
      prisma: w.prisma,
      identity,
      now: () => clock,
      fetchImpl: toCloud(calls),
    });
    // Two are waiting: one the cloud already has (applied earlier), and one it has never seen.
    expect(await agent.runOnce()).toEqual({ ok: true, sent: 2 });
    const rows = await outbox();
    expect(rows.map((r) => r.status)).toEqual(['ACKED', 'ACKED']);
    expect(rows.map((r) => r.result.status)).toEqual(['DUPLICATE', 'APPLIED']);
    expect(rows.every((r) => r.ackedAt && r.lastError === null)).toBe(true);
    expect(await w.owner.syncTestNote.count({ where: { id: fresh.entityId } })).toBe(1);

    // Every request was signed, and the signature checks out against the public key.
    for (const c of calls) {
      const h = c.init.headers;
      expect(
        verifySignature({
          publicKey: identity.publicKey,
          signature: h['X-Server-Signature'],
          method: c.init.method,
          path: c.path,
          timestamp: h['X-Server-Timestamp'],
          nonce: h['X-Server-Nonce'],
          body: c.init.body ?? '',
        }),
      ).toBe(true);
      expect(c.init.body ?? '').not.toContain(identity.privateKey);
    }
    calls.length = 0;
    expect(await agent.runOnce()).toEqual({ ok: true, sent: 0 });
    expect(calls.map((c) => c.path)).toEqual([`${API}/server-sync/handshake`]);
  });

  it('keeps conflicts and refusals visible instead of dropping them', async () => {
    const good = await queueUnseen();
    // A change to that note based on an old version, and work by someone who is no longer a member.
    await queueUnseen({
      entityId: good.entityId,
      opType: 'UPDATE',
      payload: { text: 'x' },
      baseVersion: 0,
    });
    await queueUnseen({}, randomUUID());
    const before = (await outbox()).length;

    const agent = createRelayAgent({
      prisma: w.prisma,
      identity,
      now: () => clock,
      fetchImpl: toCloud([]),
    });
    await agent.runOnce();
    const rows = (await outbox()).slice(before - 3);
    expect(rows.map((r) => r.status)).toEqual(['ACKED', 'CONFLICT', 'REJECTED']);
    expect(rows[2].lastError).toMatch(/no longer an active member/);
    const listed = ok(await w.api().get(`${API}/server/outbox?status=CONFLICT`).set(w.adminA.auth));
    expect(listed).toHaveLength(1);
  });

  it('postpones with a growing delay when the cloud answers "try later"', async () => {
    const a = await queueUnseen();
    const busy = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ success: false, error: { code: 'BUSY', message: 'busy' } }),
    });
    const agent = createRelayAgent({
      prisma: w.prisma,
      identity,
      now: () => clock,
      random: () => 0.5,
      fetchImpl: busy,
    });
    expect(await agent.runOnce()).toEqual({ ok: false, reason: 'OFFLINE' });
    // The handshake failed first, so nothing was marked; use a cloud that greets then fails.
    let greeted = false;
    const flaky = async (url) => {
      if (!greeted) {
        greeted = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { compatible: true, cloudSchemaVersion: 1 },
          }),
        };
      }
      return busy(url);
    };
    const agent2 = createRelayAgent({
      prisma: w.prisma,
      identity,
      now: () => clock,
      random: () => 0.5,
      fetchImpl: flaky,
    });
    await agent2.runOnce();
    const row = await w.owner.relayOutbox.findUnique({
      where: { schoolId_opId: { schoolId: w.schoolA, opId: a.opId } },
    });
    expect(row.status).toBe('PENDING');
    expect(row.attempts).toBe(1);
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(clock.getTime() + 4000);
    // Not due yet: a run before the delay sends nothing.
    greeted = false;
    expect(await agent2.runOnce()).toEqual({ ok: true, sent: 0 });
  });

  it('does not send anything to a cloud that says this server is too old', async () => {
    const calls = [];
    const old = async (url) => {
      calls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { compatible: false, cloudSchemaVersion: 9 } }),
      };
    };
    const agent = createRelayAgent({
      prisma: w.prisma,
      identity,
      now: () => clock,
      fetchImpl: old,
    });
    expect(await agent.runOnce()).toEqual({ ok: false, reason: 'SCHEMA_INCOMPATIBLE' });
    expect(calls).toHaveLength(1);
    const status = ok(await w.api().get(`${API}/server/status`).set(w.adminA.auth));
    expect(status.lastError).toMatch(/update it/);
  });
});
