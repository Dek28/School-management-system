import { ERROR_CODES, PLATFORM_PERMISSIONS, SCHOOL_STATUS } from '@sms/shared';
import { allowedPermissions, loadEntitlement } from '../subscriptions/entitlements.js';
import { withTenant, withUserContext } from '../../database/tenant.js';
import { ApiError } from '../../utils/ApiError.js';
import { auditPlatform, auditSchool } from '../audit/audit.service.js';
import { loadMembershipPermissions, loadMembershipRoles } from '../roles/rbac.js';
import { dummyVerify, hashPassword, verifyPassword } from './password.js';
import { generateOpaqueToken, hashToken, signAccessToken, verifyAccessToken } from './tokens.js';

const REFRESH_REUSE_GRACE_MS = 10_000; // two tabs refreshing at once must not log the user out
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const unauthenticated = (message = 'Authentication required', code = ERROR_CODES.UNAUTHENTICATED) =>
  new ApiError(401, code, message);
const invalidCredentials = () =>
  new ApiError(
    401,
    ERROR_CODES.INVALID_CREDENTIALS,
    'Invalid e-mail or password, or the account is temporarily locked',
  );
const invalidToken = (what) =>
  new ApiError(400, ERROR_CODES.INVALID_TOKEN, `This ${what} link is invalid or has expired`);

const clip = (v, n) => (v ? String(v).slice(0, n) : null);

/**
 * Creates a single-use invitation for a membership (any previous open invitation is revoked).
 * Runs inside the caller's withTenant() transaction. Returns the RAW token: the caller e-mails it
 * after commit and must never return it in an API response or log it.
 */
export async function createInvitation(tx, { schoolId, membershipId, actorUserId = null }) {
  const now = new Date();
  await tx.userInvitation.updateMany({
    where: { schoolId, membershipId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  const token = generateOpaqueToken();
  await tx.userInvitation.create({
    data: {
      schoolId,
      membershipId,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
      createdById: actorUserId,
    },
  });
  return token;
}

export function createAuthService({ prisma, env, mailer }) {
  const refreshTtlMs = env.REFRESH_TOKEN_TTL_DAYS * DAY_MS;

  // ── Mail ──────────────────────────────────────────────────────────────────────────────────
  // Tokens travel in the URL fragment (#), which browsers never send to servers or in Referer.
  // The account already exists when the invitation is sent, so a mail failure says what to do.
  async function sendInvitationEmail({ to, fullName, schoolName, token }) {
    try {
      return await mailer.send({
        to,
        subject: `You are invited to ${schoolName}`,
        text:
          `Hello ${fullName},\n\nYou have been invited to join ${schoolName} on the School Management System.\n` +
          `Accept the invitation within 72 hours:\n${env.APP_BASE_URL}/accept-invitation#token=${token}\n\n` +
          `If you did not expect this e-mail you can ignore it.`,
      });
    } catch {
      throw new ApiError(
        502,
        'MAIL_NOT_SENT',
        'The account was saved, but the invitation e-mail could not be sent. Use "Resend invitation" later',
      );
    }
  }

  function sendResetEmail({ to, fullName, token }) {
    return mailer.send({
      to,
      subject: 'Reset your password',
      text:
        `Hello ${fullName},\n\nA password reset was requested for your account. The link is valid for 1 hour:\n` +
        `${env.APP_BASE_URL}/reset-password#token=${token}\n\nIf you did not request this, ignore this e-mail; ` +
        `your password stays unchanged.`,
    });
  }

  // ── Sessions ──────────────────────────────────────────────────────────────────────────────
  async function issueRefreshToken(db, sessionId, expiresAt) {
    const token = generateOpaqueToken();
    await db.refreshToken.create({ data: { sessionId, tokenHash: hashToken(token), expiresAt } });
    return token;
  }

  function accessToken(userId, sessionId) {
    return {
      accessToken: signAccessToken(env, { userId, sessionId }),
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  /** The caller's ACTIVE memberships with their school's status (school switcher). */
  async function listSchools(userId) {
    const rows = await withUserContext(prisma, userId, (tx) =>
      tx.schoolMembership.findMany({
        where: { userId, status: 'ACTIVE' },
        select: { school: { select: { id: true, code: true, name: true, status: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    );
    return rows.map((r) => r.school);
  }

  async function revokeSessions(db, where, reason) {
    return db.session.updateMany({
      where: { ...where, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
  }

  /** Adds the school, roles and permissions for this user's membership, when it is active. */
  async function attachSchool(auth, schoolId, userId) {
    if (schoolId) {
      const ctx = await withTenant(
        prisma,
        schoolId,
        async (tx) => {
          const membership = await tx.schoolMembership.findUnique({
            where: { schoolId_userId: { schoolId, userId } },
            select: { id: true, status: true },
          });
          if (!membership || membership.status !== 'ACTIVE') return null;
          const school = await tx.school.findUnique({
            where: { id: schoolId },
            select: { id: true, code: true, name: true, status: true },
          });
          return {
            membershipId: membership.id,
            school,
            roles: await loadMembershipRoles(tx, schoolId, membership.id),
            permissions: await loadMembershipPermissions(tx, schoolId, membership.id),
            entitlement: await loadEntitlement(tx, schoolId),
          };
        },
        { userId },
      );
      // A removed or suspended membership silently drops the school; the user must pick another.
      if (ctx) {
        Object.assign(auth, { schoolId, ...ctx });
        auth.permissions = new Set(allowedPermissions(ctx.permissions, ctx.entitlement));
      }
    }
  }

  /**
   * The identity of a school member without a session: used when a registered school server relays
   * an operation for a user. Everything is read from the cloud, so a suspended user, a removed
   * membership or a revoked permission stops the operation exactly as it would online.
   */
  async function resolveMember(userId, schoolId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, fullName: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') return null;
    const auth = {
      userId,
      sessionId: null,
      user: { id: user.id, email: user.email, fullName: user.fullName },
      isPlatformAdmin: false,
      platformPermissions: new Set(),
      schoolId: null,
      school: null,
      membershipId: null,
      roles: [],
      permissions: new Set(),
    };
    await attachSchool(auth, schoolId, userId);
    return auth.schoolId ? auth : null;
  }

  /**
   * Resolves the full request identity from a session. Everything is re-read from the database,
   * so suspending a user, a membership or a school takes effect on the very next request.
   */
  async function resolveSession(sessionId, userId) {
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        activeSchoolId: true,
        revokedAt: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            status: true,
            platformAdmin: { select: { userId: true } },
          },
        },
      },
    });
    if (
      !session ||
      session.userId !== userId ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== 'ACTIVE'
    ) {
      throw unauthenticated('Session is no longer valid');
    }
    const isPlatformAdmin = Boolean(session.user.platformAdmin);
    const auth = {
      userId,
      sessionId,
      user: { id: session.user.id, email: session.user.email, fullName: session.user.fullName },
      isPlatformAdmin,
      platformPermissions: new Set(isPlatformAdmin ? PLATFORM_PERMISSIONS : []),
      schoolId: null,
      school: null,
      membershipId: null,
      roles: [],
      permissions: new Set(),
    };
    await attachSchool(auth, session.activeSchoolId, userId);
    return auth;
  }

  function describe(auth, schools) {
    return {
      user: auth.user,
      isPlatformAdmin: auth.isPlatformAdmin,
      platformPermissions: [...auth.platformPermissions],
      activeSchool: auth.school,
      roles: auth.roles.map((r) => ({ key: r.key, name: r.name })),
      permissions: [...auth.permissions].sort(),
      subscription: auth.entitlement
        ? {
            planName: auth.entitlement.planName,
            state: auth.entitlement.state,
            endsOn: auth.entitlement.endsOn,
            graceEndsOn: auth.entitlement.graceEndsOn,
          }
        : null,
      schools,
    };
  }

  async function chooseSchool(userId, requested) {
    const schools = await listSchools(userId);
    const usable = schools.filter((s) => s.status === SCHOOL_STATUS.ACTIVE);
    if (requested) {
      const match = schools.find((s) => s.id === requested);
      if (!match)
        throw new ApiError(403, ERROR_CODES.FORBIDDEN, 'You are not a member of this school');
      if (match.status !== SCHOOL_STATUS.ACTIVE) {
        throw new ApiError(403, ERROR_CODES.SCHOOL_SUSPENDED, 'This school is not active');
      }
      return { schoolId: match.id, schools };
    }
    return { schoolId: usable.length === 1 ? usable[0].id : null, schools };
  }

  return {
    sendInvitationEmail,
    resolveSession,
    resolveMember,

    /** Verifies a Bearer token and returns the request identity. */
    async authenticate(token) {
      let payload;
      try {
        payload = verifyAccessToken(env, token);
      } catch (err) {
        if (err?.name === 'TokenExpiredError') {
          throw unauthenticated('Access token expired', ERROR_CODES.TOKEN_EXPIRED);
        }
        throw unauthenticated('Invalid access token');
      }
      if (typeof payload.sid !== 'string' || typeof payload.sub !== 'string') {
        throw unauthenticated('Invalid access token');
      }
      try {
        return await resolveSession(payload.sid, payload.sub);
      } catch (err) {
        // A forged-but-signed or stale id that is not a UUID must still be a plain 401.
        if (err instanceof TypeError) throw unauthenticated('Invalid access token');
        throw err;
      }
    },

    async login({ email, password, schoolId }, meta) {
      const user = await prisma.user.findUnique({
        where: { email },
        select: { id: true, status: true, passwordHash: true, lockedUntil: true },
      });
      const now = new Date();
      if (!user || !user.passwordHash) {
        await dummyVerify(password);
        await auditPlatform(prisma, {
          action: 'auth.login.failed',
          metadata: { reason: 'unknown_account' },
          ...meta,
        });
        throw invalidCredentials();
      }
      if (user.lockedUntil && user.lockedUntil > now) {
        await dummyVerify(password);
        await auditPlatform(prisma, {
          action: 'auth.login.failed',
          entityType: 'user',
          entityId: user.id,
          metadata: { reason: 'locked' },
          ...meta,
        });
        throw invalidCredentials();
      }
      const ok = await verifyPassword(user.passwordHash, password);
      if (!ok || user.status !== 'ACTIVE') {
        if (!ok) {
          const updated = await prisma.user.update({
            where: { id: user.id },
            data: { failedLoginCount: { increment: 1 } },
            select: { failedLoginCount: true },
          });
          if (updated.failedLoginCount >= env.LOGIN_MAX_FAILURES) {
            await prisma.user.update({
              where: { id: user.id },
              data: {
                failedLoginCount: 0,
                lockedUntil: new Date(now.getTime() + env.LOGIN_LOCK_MINUTES * 60_000),
              },
            });
            await auditPlatform(prisma, {
              action: 'auth.account.locked',
              entityType: 'user',
              entityId: user.id,
              ...meta,
            });
          }
        }
        await auditPlatform(prisma, {
          action: 'auth.login.failed',
          entityType: 'user',
          entityId: user.id,
          metadata: { reason: ok ? 'inactive_account' : 'bad_password' },
          ...meta,
        });
        throw invalidCredentials();
      }

      const chosen = await chooseSchool(user.id, schoolId);
      const expiresAt = new Date(now.getTime() + refreshTtlMs);
      const { session, refreshToken } = await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
        });
        const created = await tx.session.create({
          data: {
            userId: user.id,
            activeSchoolId: chosen.schoolId,
            expiresAt,
            userAgent: clip(meta.userAgent, 300),
            ip: clip(meta.ip, 64),
          },
          select: { id: true },
        });
        return {
          session: created,
          refreshToken: await issueRefreshToken(tx, created.id, expiresAt),
        };
      });
      await auditPlatform(prisma, {
        action: 'auth.login.succeeded',
        entityType: 'session',
        entityId: session.id,
        ...meta,
        userId: user.id,
        schoolId: chosen.schoolId,
      });
      const auth = await resolveSession(session.id, user.id);
      return {
        refreshToken,
        refreshExpiresAt: expiresAt,
        body: { ...accessToken(user.id, session.id), ...describe(auth, chosen.schools) },
      };
    },

    /** Rotates the refresh token. Re-using an already rotated token revokes the whole session. */
    async refresh(rawToken, meta) {
      if (!rawToken) throw unauthenticated('No refresh token');
      const now = new Date();
      const row = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(rawToken) },
        select: {
          id: true,
          usedAt: true,
          expiresAt: true,
          session: {
            select: {
              id: true,
              userId: true,
              revokedAt: true,
              expiresAt: true,
              user: { select: { status: true } },
            },
          },
        },
      });
      if (!row) throw unauthenticated('Invalid refresh token');
      const { session } = row;
      if (
        session.revokedAt ||
        session.expiresAt <= now ||
        row.expiresAt <= now ||
        session.user.status !== 'ACTIVE'
      ) {
        throw unauthenticated('Session expired');
      }
      if (row.usedAt) {
        if (now - row.usedAt > REFRESH_REUSE_GRACE_MS) {
          await revokeSessions(prisma, { id: session.id }, 'REFRESH_REUSE');
          await auditPlatform(prisma, {
            action: 'auth.refresh.reuse_detected',
            entityType: 'session',
            entityId: session.id,
            ...meta,
            userId: session.userId,
          });
        }
        throw unauthenticated('Refresh token already used');
      }
      const refreshToken = await prisma.$transaction(async (tx) => {
        const { count } = await tx.refreshToken.updateMany({
          where: { id: row.id, usedAt: null },
          data: { usedAt: now },
        });
        if (count !== 1) throw unauthenticated('Refresh token already used');
        await tx.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
        return issueRefreshToken(tx, session.id, session.expiresAt);
      });
      return {
        refreshToken,
        refreshExpiresAt: session.expiresAt,
        body: accessToken(session.userId, session.id),
      };
    },

    /** Ends the session identified by the refresh cookie (or the access token's session). */
    async logout({ rawRefreshToken, sessionId }, meta) {
      let id = sessionId;
      if (!id && rawRefreshToken) {
        const row = await prisma.refreshToken.findUnique({
          where: { tokenHash: hashToken(rawRefreshToken) },
          select: { session: { select: { id: true, userId: true } } },
        });
        id = row?.session.id;
        meta = { ...meta, userId: meta.userId ?? row?.session.userId };
      }
      if (!id) return;
      const { count } = await revokeSessions(prisma, { id }, 'LOGOUT');
      if (count) {
        await auditPlatform(prisma, {
          action: 'auth.logout',
          entityType: 'session',
          entityId: id,
          ...meta,
        });
      }
    },

    async me(auth) {
      return describe(auth, await listSchools(auth.userId));
    },

    async switchSchool(auth, schoolId, meta) {
      const chosen = await chooseSchool(auth.userId, schoolId);
      await prisma.session.update({
        where: { id: auth.sessionId },
        data: { activeSchoolId: chosen.schoolId },
      });
      await auditPlatform(prisma, {
        action: 'auth.school.switched',
        entityType: 'session',
        entityId: auth.sessionId,
        ...meta,
        schoolId: chosen.schoolId,
      });
      const next = await resolveSession(auth.sessionId, auth.userId);
      return { ...accessToken(auth.userId, auth.sessionId), ...describe(next, chosen.schools) };
    },

    async listSessions(auth) {
      const rows = await prisma.session.findMany({
        where: { userId: auth.userId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, createdAt: true, lastSeenAt: true, userAgent: true, ip: true },
        orderBy: { lastSeenAt: 'desc' },
      });
      return rows.map((s) => ({ ...s, current: s.id === auth.sessionId }));
    },

    async revokeSession(auth, sessionId, meta) {
      // Scoped to the caller's own sessions: another user's id simply does not match.
      const { count } = await revokeSessions(
        prisma,
        { id: sessionId, userId: auth.userId },
        'USER_REVOKED',
      );
      if (!count) throw ApiError.notFound('Session not found');
      await auditPlatform(prisma, {
        action: 'auth.session.revoked',
        entityType: 'session',
        entityId: sessionId,
        ...meta,
      });
    },

    /** Always succeeds from the caller's point of view, so it cannot be used to discover accounts. */
    async requestPasswordReset(email, meta) {
      const user = await prisma.user.findUnique({
        where: { email },
        select: { id: true, fullName: true, email: true, status: true, passwordHash: true },
      });
      // ACTIVE accounts only (invited users finish through their invitation). An ACTIVE account
      // without a password (a seeded platform administrator) sets its first password this way.
      if (!user || user.status !== 'ACTIVE') return;
      const token = generateOpaqueToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
        },
      });
      await auditPlatform(prisma, {
        action: 'auth.password.reset_requested',
        entityType: 'user',
        entityId: user.id,
        ...meta,
        userId: user.id,
      });
      // Not awaited: neither a failure nor the time a mail server takes may show that the account
      // exists. The mailer logs the failure.
      sendResetEmail({ to: user.email, fullName: user.fullName, token }).catch(() => {});
    },

    async resetPassword({ token, password }, meta) {
      const now = new Date();
      const row = await prisma.passwordResetToken.findUnique({
        where: { tokenHash: hashToken(token) },
        select: {
          id: true,
          userId: true,
          usedAt: true,
          expiresAt: true,
          user: { select: { status: true } },
        },
      });
      if (!row || row.usedAt || row.expiresAt <= now || row.user.status !== 'ACTIVE') {
        throw invalidToken('password reset');
      }
      const passwordHash = await hashPassword(password);
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.passwordResetToken.updateMany({
          where: { userId: row.userId, usedAt: null },
          data: { usedAt: now },
        });
        if (count < 1) throw invalidToken('password reset');
        await tx.user.update({
          where: { id: row.userId },
          data: { passwordHash, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null },
        });
        await revokeSessions(tx, { userId: row.userId }, 'PASSWORD_RESET');
      });
      await auditPlatform(prisma, {
        action: 'auth.password.reset',
        entityType: 'user',
        entityId: row.userId,
        ...meta,
        userId: row.userId,
      });
    },

    async changePassword(auth, { currentPassword, newPassword }, meta) {
      const user = await prisma.user.findUnique({
        where: { id: auth.userId },
        select: { passwordHash: true },
      });
      if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, currentPassword))) {
        throw new ApiError(400, ERROR_CODES.INVALID_CREDENTIALS, 'Current password is incorrect');
      }
      const passwordHash = await hashPassword(newPassword);
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: auth.userId },
          data: { passwordHash, passwordChangedAt: new Date() },
        });
        // Every other device must sign in again; this one stays signed in.
        await revokeSessions(
          tx,
          { userId: auth.userId, id: { not: auth.sessionId } },
          'PASSWORD_CHANGED',
        );
      });
      await auditPlatform(prisma, {
        action: 'auth.password.changed',
        entityType: 'user',
        entityId: auth.userId,
        ...meta,
      });
    },

    async lookupInvitation(token) {
      const inv = await findOpenInvitation(token);
      const membership = await withTenant(prisma, inv.schoolId, (tx) =>
        tx.schoolMembership.findUnique({
          where: { id: inv.membershipId },
          select: { user: { select: { email: true, fullName: true, passwordHash: true } } },
        }),
      );
      return {
        school: { name: inv.school.name },
        email: membership.user.email,
        fullName: membership.user.fullName,
        passwordRequired: !membership.user.passwordHash,
      };
    },

    async acceptInvitation({ token, password, fullName }, meta) {
      const inv = await findOpenInvitation(token);
      const now = new Date();
      const current = await withTenant(prisma, inv.schoolId, (tx) =>
        tx.schoolMembership.findUnique({
          where: { id: inv.membershipId },
          select: { user: { select: { passwordHash: true } } },
        }),
      );
      const needsPassword = !current?.user.passwordHash;
      if (needsPassword && !password) {
        throw new ApiError(422, ERROR_CODES.VALIDATION_ERROR, 'Validation failed', [
          { path: 'password', message: 'Choose a password to activate your account' },
        ]);
      }
      const passwordHash = needsPassword ? await hashPassword(password) : null;

      return withTenant(prisma, inv.schoolId, async (tx) => {
        const membership = await tx.schoolMembership.findUnique({
          where: { id: inv.membershipId },
          select: { id: true, status: true, userId: true, user: { select: { status: true } } },
        });
        if (
          !membership ||
          membership.status === 'SUSPENDED' ||
          membership.user.status === 'SUSPENDED'
        ) {
          throw invalidToken('invitation');
        }
        const { count } = await tx.userInvitation.updateMany({
          where: { id: inv.id, acceptedAt: null, revokedAt: null },
          data: { acceptedAt: now },
        });
        if (count !== 1) throw invalidToken('invitation');
        await tx.user.update({
          where: { id: membership.userId },
          data: {
            status: 'ACTIVE',
            ...(passwordHash && { passwordHash, passwordChangedAt: now }),
            ...(fullName && { fullName }),
          },
        });
        await tx.schoolMembership.update({
          where: { id: membership.id },
          data: { status: 'ACTIVE', updatedById: membership.userId },
        });
        await auditSchool(tx, inv.schoolId, {
          action: 'user.invitation.accepted',
          entityType: 'membership',
          entityId: membership.id,
          ...meta,
          userId: membership.userId,
        });
        return { schoolName: inv.school.name };
      });
    },
  };

  async function findOpenInvitation(token) {
    const inv = await prisma.userInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        schoolId: true,
        membershipId: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
        school: { select: { name: true, status: true } },
      },
    });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt <= new Date()) {
      throw invalidToken('invitation');
    }
    return inv;
  }
}
