// The relay agent on a school server: sends operations the server has accepted to the cloud,
// records the cloud's acknowledgements, and retries with a growing delay until the cloud answers.
// It only ever talks outward, so the school server needs no inbound internet access.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withTenant } from '../../database/tenant.js';
import { RELAY_PROTOCOL_VERSION, SCHEMA_VERSION, signRequest } from './identity.js';
import { backoffSeconds } from './outbox.js';

const API = '/api/v1/server-sync';
const BATCH = 25;
const MAX_BATCHES_PER_RUN = 8;
const REQUEST_TIMEOUT_MS = 20_000;

// ── The identity file (written once, by `npm run server:register`) ───────────────────────────
const identityPath = (dir) => join(dir, 'identity.json');

export function saveIdentity(dir, identity) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(identityPath(dir), JSON.stringify(identity, null, 2), { mode: 0o600 });
  try {
    chmodSync(identityPath(dir), 0o600);
  } catch {
    /* Windows ignores file modes; protect the folder with its permissions instead. */
  }
}

export function loadIdentity(dir) {
  if (!existsSync(identityPath(dir))) return null;
  const data = JSON.parse(readFileSync(identityPath(dir), 'utf8'));
  return data.serverId && data.schoolId && data.privateKey && data.cloudUrl ? data : null;
}

const short = (text) => String(text ?? '').slice(0, 300);

export function createRelayAgent({
  prisma,
  logger,
  identity,
  fetchImpl = fetch,
  random = Math.random,
  now = () => new Date(),
}) {
  const base = identity.cloudUrl.replace(/\/+$/, '');
  const tenant = (fn) => withTenant(prisma, identity.schoolId, fn);

  /** A signed request to the cloud. Throws an Error with `.offline` when it cannot be reached. */
  async function call(method, path, body) {
    const text = body === undefined ? '' : JSON.stringify(body);
    const signed = signRequest({ privateKey: identity.privateKey, method, path, body: text });
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          ...(text && { 'Content-Type': 'application/json' }),
          'X-Server-Id': identity.serverId,
          'X-Server-Timestamp': signed.timestamp,
          'X-Server-Nonce': signed.nonce,
          'X-Server-Signature': signed.signature,
          'X-Schema-Version': String(SCHEMA_VERSION),
        },
        body: text || undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      const err = new Error('The cloud could not be reached');
      err.offline = true;
      throw err;
    }
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      /* not JSON */
    }
    if (!res.ok || !payload?.success) {
      const err = new Error(
        payload?.error?.message ?? `The cloud refused the request (${res.status})`,
      );
      err.code = payload?.error?.code ?? 'HTTP_ERROR';
      err.status = res.status;
      // Gateway and server errors are temporary; 4xx answers are not.
      err.offline = res.status >= 500;
      throw err;
    }
    return payload.data;
  }

  const setState = (data) =>
    tenant((tx) =>
      tx.relayState.upsert({
        where: { schoolId: identity.schoolId },
        create: { schoolId: identity.schoolId, ...data },
        update: data,
      }),
    );

  /** Marks queued operations after a failed attempt: try again later, with a growing delay. */
  async function postpone(rows, message) {
    await tenant(async (tx) => {
      for (const r of rows) {
        const attempts = r.attempts + 1;
        await tx.relayOutbox.update({
          where: { id: r.id },
          data: {
            attempts,
            lastError: short(message),
            nextAttemptAt: new Date(now().getTime() + backoffSeconds(attempts, random) * 1000),
          },
        });
      }
    });
  }

  async function sendBatch() {
    const due = await tenant((tx) =>
      tx.relayOutbox.findMany({
        where: { schoolId: identity.schoolId, status: 'PENDING', nextAttemptAt: { lte: now() } },
        orderBy: { id: 'asc' },
        take: BATCH,
      }),
    );
    if (due.length === 0) return 0;

    let answer;
    try {
      answer = await call('POST', `${API}/push`, {
        protocolVersion: RELAY_PROTOCOL_VERSION,
        items: due.map((r) => ({ userId: r.userId, op: r.payload })),
      });
    } catch (err) {
      await postpone(due, err.message);
      throw err;
    }

    const byOp = new Map((answer.results ?? []).map((r) => [r.opId, r]));
    const retry = [];
    await tenant(async (tx) => {
      for (const row of due) {
        const r = byOp.get(row.opId);
        const final =
          r?.status === 'APPLIED' || r?.status === 'DUPLICATE'
            ? 'ACKED'
            : r?.status === 'CONFLICT'
              ? 'CONFLICT'
              : r?.status === 'REJECTED'
                ? 'REJECTED'
                : null;
        if (!final) {
          retry.push({ row, message: r?.message ?? r?.code ?? 'No answer yet' });
          continue;
        }
        await tx.relayOutbox.update({
          where: { id: row.id },
          data: {
            status: final,
            result: r,
            ackedAt: now(),
            lastError: final === 'ACKED' ? null : short(r.message ?? r.code),
          },
        });
      }
    });
    for (const { row, message } of retry) await postpone([row], message);
    return due.length;
  }

  /** One pass: check the cloud agrees on versions, then send everything that is due. */
  async function runOnce() {
    const at = now();
    try {
      const hello = await call('GET', `${API}/handshake`);
      await setState({ lastContactAt: at, cloudSchemaVersion: hello.cloudSchemaVersion });
      if (!hello.compatible) {
        await setState({ lastError: 'This server is too old to synchronise: update it.' });
        return { ok: false, reason: 'SCHEMA_INCOMPATIBLE' };
      }
      let sent = 0;
      for (let i = 0; i < MAX_BATCHES_PER_RUN; i += 1) {
        const n = await sendBatch();
        if (n === 0) break;
        sent += n;
      }
      await setState({ lastSuccessAt: now(), lastError: null });
      return { ok: true, sent };
    } catch (err) {
      logger?.warn(
        { code: err.code, offline: err.offline },
        'relay: cloud not reachable or refused',
      );
      await setState({ lastContactAt: at, lastError: short(err.message) }).catch(() => {});
      return { ok: false, reason: err.offline ? 'OFFLINE' : (err.code ?? 'ERROR') };
    }
  }

  /** Runs `runOnce` on a timer, never overlapping itself. Returns a function that stops it. */
  function start(intervalMs) {
    let stopped = false;
    let timer = null;
    const tick = async () => {
      try {
        await runOnce();
      } finally {
        if (!stopped) timer = setTimeout(tick, intervalMs);
      }
    };
    timer = setTimeout(tick, 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  return { runOnce, start, call };
}

/** Used by the register command: exchange the one-time token for an enrolled identity. */
export async function enrolWithCloud({
  cloudUrl,
  token,
  publicKey,
  appVersion,
  fetchImpl = fetch,
}) {
  const res = await fetchImpl(`${cloudUrl.replace(/\/+$/, '')}${API}/enrol`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ token, publicKey, schemaVersion: SCHEMA_VERSION, appVersion }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.success) {
    throw new Error(payload?.error?.message ?? `Enrolment failed (${res.status})`);
  }
  return payload.data;
}
