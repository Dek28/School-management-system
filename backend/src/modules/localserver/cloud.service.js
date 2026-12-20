// Cloud side of the optional local school server: registering servers, knowing which
// request really came from one, and applying the operations a school server relays.
import { SYNC_PROTOCOL_VERSION } from '@sms/shared';
import { z } from 'zod';
import { withPlatform, withTenant } from '../../database/tenant.js';
import { ApiError } from '../../utils/ApiError.js';
import { auditSchool } from '../audit/audit.service.js';
import {
  MAX_CLOCK_SKEW_MS,
  MIN_SERVER_SCHEMA_VERSION,
  NONCE_KEEP_MS,
  RELAY_PROTOCOL_VERSION,
  SCHEMA_VERSION,
  newEnrolmentToken,
  parsePublicKey,
  sha256Hex,
  verifySignature,
} from './identity.js';

export const ENROL_TOKEN_HOURS = 24;
export const RELAY_MAX_ITEMS = 50;

export const enrolBody = z
  .object({
    token: z.string().min(20).max(100),
    publicKey: z.string().min(40).max(200),
    schemaVersion: z.number().int().positive(),
    appVersion: z.string().max(40).optional(),
  })
  .strict();

export const relayBody = z
  .object({
    protocolVersion: z.number().int().positive(),
    items: z
      .array(z.object({ userId: z.string().uuid(), op: z.record(z.string(), z.unknown()) }).strict())
      .min(1)
      .max(RELAY_MAX_ITEMS),
  })
  .strict();

// One answer for every way a signed request can fail, so nothing is learned by guessing.
const refused = () => new ApiError(401, 'SERVER_AUTH_FAILED', 'This server is not recognised');

const present = (s) => ({
  id: s.id,
  name: s.name,
  status: s.status,
  schemaVersion: s.schemaVersion,
  appVersion: s.appVersion,
  registeredAt: s.registeredAt?.toISOString() ?? null,
  lastSeenAt: s.lastSeenAt?.toISOString() ?? null,
  lastPushAt: s.lastPushAt?.toISOString() ?? null,
  relayedTotal: s.relayedTotal,
  enrolExpiresAt: s.status === 'PENDING' ? (s.enrolExpiresAt?.toISOString() ?? null) : null,
  revokedAt: s.revokedAt?.toISOString() ?? null,
  version: s.version,
});

export function createCloudService({ prisma, authService, syncService, logger }) {
  const note = (tx, req, action, id, metadata) =>
    auditSchool(tx, req.auth.schoolId, {
      action,
      entityType: 'local_server',
      entityId: id,
      metadata,
      ...req.audit,
    });

  // ── Administration (school administrators) ──────────────────────────────────────────────
  async function create(req, { name }) {
    const { token, hash } = newEnrolmentToken();
    const expires = new Date(Date.now() + ENROL_TOKEN_HOURS * 3_600_000);
    const row = await req.tenant(async (tx) => {
      const created = await tx.localServer.create({
        data: {
          schoolId: req.auth.schoolId,
          name,
          enrolTokenHash: hash,
          enrolExpiresAt: expires,
          createdById: req.auth.userId,
        },
      });
      await note(tx, req, 'server.created', created.id, { name });
      return created;
    });
    // The token is shown once; only its hash is stored.
    return { server: present(row), token, expiresAt: expires.toISOString() };
  }

  async function list(req) {
    const rows = await req.tenant((tx) =>
      tx.localServer.findMany({
        where: { schoolId: req.auth.schoolId },
        orderBy: { createdAt: 'desc' },
      }),
    );
    return rows.map(present);
  }

  async function revoke(req, id, { version }) {
    return req.tenant(async (tx) => {
      const found = await tx.localServer.findFirst({ where: { id, schoolId: req.auth.schoolId } });
      if (!found) throw new ApiError(404, 'NOT_FOUND', 'Server not found');
      if (found.version !== version) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'This server was changed by someone else');
      }
      if (found.status === 'REVOKED') return present(found);
      const updated = await tx.localServer.update({
        where: { id },
        data: {
          status: 'REVOKED',
          revokedAt: new Date(),
          revokedById: req.auth.userId,
          // A pending token must not be usable after removal.
          enrolTokenHash: null,
          enrolExpiresAt: null,
          version: { increment: 1 },
        },
      });
      await note(tx, req, 'server.revoked', id, { name: found.name });
      return present(updated);
    });
  }

  // ── Enrolment (the school server, with its one-time token) ───────────────────────────────
  async function enrol({ token, publicKey, schemaVersion, appVersion }, meta = {}) {
    if (!parsePublicKey(publicKey)) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'The public key is not an Ed25519 key');
    }
    const hash = sha256Hex(token);
    const done = await withPlatform(prisma, async (tx) => {
      const server = await tx.localServer.findUnique({ where: { enrolTokenHash: hash } });
      if (
        !server ||
        server.status !== 'PENDING' ||
        !server.enrolExpiresAt ||
        server.enrolExpiresAt <= new Date()
      ) {
        return null;
      }
      // The token is spent by this single conditional update: two servers cannot share it.
      const { count } = await tx.localServer.updateMany({
        where: { id: server.id, status: 'PENDING', enrolTokenHash: hash },
        data: {
          status: 'ACTIVE',
          publicKey,
          schemaVersion,
          appVersion: appVersion ?? null,
          registeredAt: new Date(),
          lastSeenAt: new Date(),
          enrolTokenHash: null,
          enrolExpiresAt: null,
          version: { increment: 1 },
        },
      });
      if (count !== 1) return null;
      const school = await tx.school.findUnique({
        where: { id: server.schoolId },
        select: { id: true, name: true, status: true },
      });
      return { server, school };
    });
    if (!done) throw new ApiError(403, 'ENROL_REFUSED', 'This enrolment token cannot be used');
    await withTenant(prisma, done.server.schoolId, (tx) =>
      auditSchool(tx, done.server.schoolId, {
        action: 'server.enrolled',
        entityType: 'local_server',
        entityId: done.server.id,
        metadata: { name: done.server.name, schemaVersion },
        ip: meta.ip ?? null,
      }),
    );
    return {
      serverId: done.server.id,
      schoolId: done.school.id,
      schoolName: done.school.name,
      protocolVersion: RELAY_PROTOCOL_VERSION,
      cloudSchemaVersion: SCHEMA_VERSION,
    };
  }

  // ── Signed requests ──────────────────────────────────────────────────────────────────────
  /** Express middleware: proves the request is from an active registered server of one school. */
  async function authenticateServer(req, _res, next) {
    try {
      const h = (name) => req.get(name) ?? '';
      const id = h('x-server-id');
      const timestamp = h('x-server-timestamp');
      const nonce = h('x-server-nonce');
      const signature = h('x-server-signature');
      const schemaVersion = Number.parseInt(h('x-schema-version'), 10);
      if (
        !z.string().uuid().safeParse(id).success ||
        !/^\d{10,16}$/.test(timestamp) ||
        !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) ||
        !signature ||
        signature.length > 200
      ) {
        throw refused();
      }
      if (Math.abs(Date.now() - Number(timestamp)) > MAX_CLOCK_SKEW_MS) throw refused();

      const server = await withPlatform(prisma, (tx) =>
        tx.localServer.findUnique({ where: { id } }),
      );
      if (!server || server.status !== 'ACTIVE' || !server.publicKey) throw refused();

      const body = req.body && Object.keys(req.body).length ? JSON.stringify(req.body) : '';
      const valid = verifySignature({
        publicKey: server.publicKey,
        signature,
        method: req.method,
        path: req.originalUrl,
        timestamp,
        nonce,
        body,
      });
      if (!valid) throw refused();

      // A nonce is accepted once; the same signed request cannot be played again.
      const fresh = await withPlatform(prisma, async (tx) => {
        try {
          await tx.localServerNonce.create({ data: { serverId: id, nonce } });
        } catch (err) {
          if (err?.code === 'P2002') return false;
          throw err;
        }
        await tx.localServerNonce.deleteMany({
          where: { seenAt: { lt: new Date(Date.now() - NONCE_KEEP_MS) } },
        });
        await tx.localServer.update({
          where: { id },
          data: {
            lastSeenAt: new Date(),
            ...(Number.isFinite(schemaVersion) && { schemaVersion }),
          },
        });
        return true;
      });
      if (!fresh) throw refused();

      const school = await withTenant(prisma, server.schoolId, (tx) =>
        tx.school.findUnique({ where: { id: server.schoolId }, select: { status: true } }),
      );
      if (school?.status !== 'ACTIVE') {
        throw new ApiError(403, 'SCHOOL_SUSPENDED', 'This school is not active');
      }
      req.server = {
        id,
        schoolId: server.schoolId,
        name: server.name,
        schemaVersion: Number.isFinite(schemaVersion) ? schemaVersion : server.schemaVersion,
      };
      next();
    } catch (err) {
      next(err);
    }
  }

  const compatible = (version) => Number.isFinite(version) && version >= MIN_SERVER_SCHEMA_VERSION;

  const handshake = (server) => ({
    serverId: server.id,
    schoolId: server.schoolId,
    compatible: compatible(server.schemaVersion),
    protocolVersion: RELAY_PROTOCOL_VERSION,
    cloudSchemaVersion: SCHEMA_VERSION,
    minServerSchemaVersion: MIN_SERVER_SCHEMA_VERSION,
    serverTime: new Date().toISOString(),
  });

  // ── Relayed operations ───────────────────────────────────────────────────────────────────
  const rejection = (op, code, message) => ({
    opId: typeof op?.opId === 'string' ? op.opId : null,
    entityType: typeof op?.entityType === 'string' ? op.entityType : null,
    entityId: typeof op?.entityId === 'string' ? op.entityId : null,
    status: 'REJECTED',
    code,
    message,
  });

  /**
   * Applies operations a school server accepted while it was serving the school. Each one is
   * checked again here exactly as if the user had sent it online: the user must still be an
   * active member with the permission, the school's plan must allow it, and the usual version and
   * conflict rules apply. The cloud's answer is the acknowledgement.
   */
  async function relay(server, { protocolVersion, items }) {
    if (!compatible(server.schemaVersion)) {
      throw new ApiError(409, 'SCHEMA_INCOMPATIBLE', 'Update the school server before relaying');
    }
    if (protocolVersion < 1 || protocolVersion > RELAY_PROTOCOL_VERSION) {
      throw new ApiError(409, 'PROTOCOL_UNSUPPORTED', 'This protocol version is not supported');
    }
    const people = new Map();
    const memberOf = async (userId) => {
      if (!people.has(userId)) {
        people.set(userId, await authService.resolveMember(userId, server.schoolId));
      }
      return people.get(userId);
    };

    const results = [];
    for (const { userId, op } of items) {
      const auth = await memberOf(userId);
      if (!auth) {
        results.push(
          rejection(op, 'USER_NOT_AUTHORISED', 'The user is no longer an active member'),
        );
        continue;
      }
      const plan = auth.entitlement;
      if (plan && (plan.state === 'EXPIRED' || !plan.modules.includes('local_server'))) {
        results.push(rejection(op, 'PLAN_NOT_ALLOWED', 'The school plan does not allow this'));
        continue;
      }
      const pushed = await syncService.push(auth, op.deviceId, {
        protocolVersion: SYNC_PROTOCOL_VERSION,
        operations: [{ ...op, userId }],
      });
      results.push(pushed.results[0]);
    }

    const done = results.filter((r) => r.status === 'APPLIED' || r.status === 'DUPLICATE').length;
    await withTenant(prisma, server.schoolId, async (tx) => {
      await tx.localServer.update({
        where: { id: server.id },
        data: { lastPushAt: new Date(), relayedTotal: { increment: done } },
      });
      await auditSchool(tx, server.schoolId, {
        action: 'server.relayed',
        entityType: 'local_server',
        entityId: server.id,
        metadata: results.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {
          operations: results.length,
        }),
      });
    });
    logger?.info({ serverId: server.id, schoolId: server.schoolId, done }, 'relay accepted');
    return { results, serverTime: new Date().toISOString() };
  }

  return { create, list, revoke, enrol, authenticateServer, handshake, relay, compatible };
}
