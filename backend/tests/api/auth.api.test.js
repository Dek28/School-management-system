import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { hasTestDb } from '../db/helpers.js';
import { buildWorld, PASSWORD, tokenFromMail, XRW } from './world.js';

const LOGIN = '/api/v1/auth/login';
const cookieOf = (res) => (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('sms_rt='));

describe.skipIf(!hasTestDb)('authentication API', () => {
  let w;
  beforeAll(async () => {
    w = await buildWorld();
  });
  afterAll(() => w?.close());

  describe('login', () => {
    it('returns an access token, the user context and a hardened refresh cookie', async () => {
      const res = await w
        .api()
        .post(LOGIN)
        .send({ email: 'ADMIN@a.example.test', password: PASSWORD });
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.accessToken).toBeTruthy();
      expect(d.expiresIn).toBe(900);
      expect(d.activeSchool.id).toBe(w.schoolA);
      expect(d.roles.map((r) => r.key)).toContain('SCHOOL_ADMIN');
      expect(d.permissions).toContain('users.manage');
      expect(d.permissions.some((p) => p.startsWith('platform.'))).toBe(false);
      expect(JSON.stringify(d)).not.toMatch(/passwordHash|\$argon2/);

      const cookie = cookieOf(res);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
      expect(d.refreshToken).toBeUndefined(); // never in the body
    });

    it('gives the same answer for a wrong password and an unknown e-mail', async () => {
      const wrong = await w
        .api()
        .post(LOGIN)
        .send({ email: 'admin@a.example.test', password: 'nope-nope-nope' });
      const unknown = await w
        .api()
        .post(LOGIN)
        .send({ email: 'ghost@a.example.test', password: 'nope-nope-nope' });
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.error).toEqual(unknown.body.error);
      expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('locks the account after repeated failures, even for the right password', async () => {
      const email = 'lockme@a.example.test';
      await w.invite(w.adminA, email, [w.rolesA.TEACHER.id]);
      for (let i = 0; i < w.env.LOGIN_MAX_FAILURES; i += 1) {
        await w.api().post(LOGIN).send({ email, password: 'wrong-password-x' });
      }
      const res = await w.api().post(LOGIN).send({ email, password: PASSWORD });
      expect(res.status).toBe(401);
      const user = await w.owner.user.findUnique({ where: { email } });
      expect(user.lockedUntil.getTime()).toBeGreaterThan(Date.now());
      const locked = await w.owner.platformAuditLog.findFirst({
        where: { action: 'auth.account.locked', entityId: user.id },
      });
      expect(locked).not.toBeNull();
      // Once the lock expires, the correct password works again.
      await w.owner.user.update({
        where: { email },
        data: { lockedUntil: new Date(Date.now() - 1000) },
      });
      expect((await w.api().post(LOGIN).send({ email, password: PASSWORD })).status).toBe(200);
    });

    it('rejects unknown fields and malformed e-mails', async () => {
      const res = await w
        .api()
        .post(LOGIN)
        .send({ email: 'not-an-email', password: 'x', role: 'admin' });
      expect(res.status).toBe(422);
    });

    it('rate-limits login attempts per IP', async () => {
      const limited = await buildWorldLite({ LOGIN_RATE_LIMIT_MAX: 3 });
      const codes = [];
      for (let i = 0; i < 5; i += 1) {
        codes.push(
          (await limited.api().post(LOGIN).send({ email: 'a@b.test', password: 'x' })).status,
        );
      }
      expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
      expect(codes.slice(3)).toEqual([429, 429]);
    });
  });

  describe('access tokens', () => {
    it('rejects missing, tampered, wrongly signed and expired tokens', async () => {
      const me = '/api/v1/auth/me';
      expect((await w.api().get(me)).status).toBe(401);
      const tampered = `${w.adminA.token.slice(0, -3)}abc`;
      expect((await w.api().get(me).set('Authorization', `Bearer ${tampered}`)).status).toBe(401);

      const { sid, sub } = jwt.decode(w.adminA.token);
      const foreign = jwt.sign({ sid }, 'another-secret-another-secret-123456', {
        subject: sub,
        issuer: w.env.JWT_ISSUER,
        audience: 'sms-web',
      });
      expect((await w.api().get(me).set('Authorization', `Bearer ${foreign}`)).status).toBe(401);

      const none = jwt.sign({ sid }, '', { algorithm: 'none', subject: sub });
      expect((await w.api().get(me).set('Authorization', `Bearer ${none}`)).status).toBe(401);

      const expired = jwt.sign(
        { sid, exp: Math.floor(Date.now() / 1000) - 10 },
        w.env.JWT_ACCESS_SECRET,
        {
          subject: sub,
          issuer: w.env.JWT_ISSUER,
          audience: 'sms-web',
        },
      );
      const res = await w.api().get(me).set('Authorization', `Bearer ${expired}`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });
  });

  describe('refresh tokens', () => {
    it('rotates on every use and requires the CSRF header', async () => {
      const s = await w.login('teacher@a.example.test');
      expect((await s.agent.post('/api/v1/auth/refresh')).status).toBe(403);
      expect(
        (await s.agent.post('/api/v1/auth/refresh').set(XRW).set('Origin', 'https://evil.example'))
          .status,
      ).toBe(403);

      const first = await s.agent
        .post('/api/v1/auth/refresh')
        .set(XRW)
        .set('Origin', 'http://localhost:5173');
      expect(first.status).toBe(200);
      expect(first.body.data.accessToken).toBeTruthy();
      const second = await s.agent.post('/api/v1/auth/refresh').set(XRW);
      expect(second.status).toBe(200);
      expect(cookieOf(first)).not.toEqual(cookieOf(second));
    });

    it('detects reuse of a rotated token and revokes the whole session', async () => {
      const s = await w.login('teacher@a.example.test');
      const stolen = cookieOf(await s.agent.post('/api/v1/auth/refresh').set(XRW)).split(';')[0];
      // The legitimate client rotates again; the stolen token is now "used".
      expect((await s.agent.post('/api/v1/auth/refresh').set(XRW)).status).toBe(200);
      // Move the use outside the concurrency grace window.
      await w.owner.refreshToken.updateMany({
        where: { usedAt: { not: null } },
        data: { usedAt: new Date(Date.now() - 60_000) },
      });
      const replay = await w.api().post('/api/v1/auth/refresh').set(XRW).set('Cookie', stolen);
      expect(replay.status).toBe(401);
      // The legitimate client is logged out too, and its access token stops working.
      expect((await s.agent.post('/api/v1/auth/refresh').set(XRW)).status).toBe(401);
      expect((await w.api().get('/api/v1/auth/me').set(s.auth)).status).toBe(401);
      const { sid } = jwt.decode(s.token);
      const session = await w.owner.session.findUnique({ where: { id: sid } });
      expect(session.revokeReason).toBe('REFRESH_REUSE');
    });

    it('is stored only as a SHA-256 hash', async () => {
      const s = await w.login('teacher@a.example.test');
      const raw = decodeURIComponent(
        cookieOf(await s.agent.post('/api/v1/auth/refresh').set(XRW))
          .split(';')[0]
          .split('=')[1],
      );
      const rows = await w.owner.refreshToken.findMany({ select: { tokenHash: true } });
      expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.tokenHash))).toBe(true);
      expect(rows.some((r) => r.tokenHash === raw)).toBe(false);
    });
  });

  describe('logout and sessions', () => {
    it('logout revokes the session: access and refresh both stop working', async () => {
      const s = await w.login('teacher@a.example.test');
      expect((await s.agent.post('/api/v1/auth/logout')).status).toBe(403); // CSRF header missing
      const out = await s.agent.post('/api/v1/auth/logout').set(XRW);
      expect(out.status).toBe(200);
      expect((await w.api().get('/api/v1/auth/me').set(s.auth)).status).toBe(401);
      expect((await s.agent.post('/api/v1/auth/refresh').set(XRW)).status).toBe(401);
    });

    it('lists own sessions and can revoke one of them', async () => {
      const a = await w.login('teacher@a.example.test');
      const b = await w.login('teacher@a.example.test');
      const list = await w.api().get('/api/v1/auth/sessions').set(a.auth);
      expect(list.status).toBe(200);
      const other = list.body.data.find((x) => x.id === jwt.decode(b.token).sid);
      expect(other.current).toBe(false);
      expect((await w.api().delete(`/api/v1/auth/sessions/${other.id}`).set(a.auth)).status).toBe(
        200,
      );
      expect((await w.api().get('/api/v1/auth/me').set(b.auth)).status).toBe(401);
      expect((await w.api().get('/api/v1/auth/me').set(a.auth)).status).toBe(200);
    });
  });

  describe('passwords', () => {
    it('forgot-password answers the same for unknown e-mails and sends nothing', async () => {
      const before = w.mailer.sent.length;
      const res = await w
        .api()
        .post('/api/v1/auth/password/forgot')
        .send({ email: 'ghost@nowhere.test' });
      expect(res.status).toBe(202);
      expect(w.mailer.sent.length).toBe(before);
    });

    it('reset: single-use token, new password works, every session is revoked', async () => {
      const email = 'reset@a.example.test';
      await w.invite(w.adminA, email, [w.rolesA.TEACHER.id]);
      const s = await w.login(email);
      const res = await w.api().post('/api/v1/auth/password/forgot').send({ email });
      expect(res.status).toBe(202);
      const mail = w.lastMailTo(email);
      expect(mail.subject).toMatch(/Reset/);
      const token = tokenFromMail(mail);
      const newPassword = 'a brand new long password';
      const ok = await w
        .api()
        .post('/api/v1/auth/password/reset')
        .send({ token, password: newPassword });
      expect(ok.status).toBe(200);
      expect((await w.api().get('/api/v1/auth/me').set(s.auth)).status).toBe(401);
      expect((await w.api().post(LOGIN).send({ email, password: PASSWORD })).status).toBe(401);
      expect((await w.api().post(LOGIN).send({ email, password: newPassword })).status).toBe(200);
      const again = await w
        .api()
        .post('/api/v1/auth/password/reset')
        .send({ token, password: 'yet another password' });
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('INVALID_TOKEN');
    });

    it('enforces the password policy', async () => {
      const res = await w
        .api()
        .post('/api/v1/auth/password/reset')
        .send({ token: 'x'.repeat(43), password: 'short' });
      expect(res.status).toBe(422);
    });

    it('change-password needs the current password and signs out other devices', async () => {
      const email = 'changer@a.example.test';
      await w.invite(w.adminA, email, [w.rolesA.TEACHER.id]);
      const here = await w.login(email);
      const there = await w.login(email);
      const bad = await w
        .api()
        .post('/api/v1/auth/password/change')
        .set(here.auth)
        .send({ currentPassword: 'wrong-wrong-wrong', newPassword: 'another fine password' });
      expect(bad.status).toBe(400);
      const ok = await w
        .api()
        .post('/api/v1/auth/password/change')
        .set(here.auth)
        .send({ currentPassword: PASSWORD, newPassword: 'another fine password' });
      expect(ok.status).toBe(200);
      expect((await w.api().get('/api/v1/auth/me').set(here.auth)).status).toBe(200);
      expect((await w.api().get('/api/v1/auth/me').set(there.auth)).status).toBe(401);
    });
  });

  describe('invitations', () => {
    it('lookup shows the school, the token is single-use and never returned by the API', async () => {
      const email = 'newbie@a.example.test';
      const res = await w
        .api()
        .post('/api/v1/users/invite')
        .set(w.adminA.auth)
        .send({ email, fullName: 'New Bie', roleIds: [w.rolesA.TEACHER.id] });
      expect(res.status).toBe(201);
      const token = tokenFromMail(w.lastMailTo(email));
      expect(JSON.stringify(res.body)).not.toContain(token);
      const stored = await w.owner.userInvitation.findMany({ select: { tokenHash: true } });
      expect(stored.some((r) => r.tokenHash === token)).toBe(false);

      const look = await w.api().post('/api/v1/auth/invitations/lookup').send({ token });
      expect(look.status).toBe(200);
      expect(look.body.data).toMatchObject({
        email,
        passwordRequired: true,
        school: { name: 'School SCH-A' },
      });

      // Login is impossible before acceptance.
      expect((await w.api().post(LOGIN).send({ email, password: PASSWORD })).status).toBe(401);
      const missingPw = await w.api().post('/api/v1/auth/invitations/accept').send({ token });
      expect(missingPw.status).toBe(422);
      expect(
        (await w.api().post('/api/v1/auth/invitations/accept').send({ token, password: PASSWORD }))
          .status,
      ).toBe(200);
      expect(
        (await w.api().post('/api/v1/auth/invitations/accept').send({ token, password: PASSWORD }))
          .status,
      ).toBe(400);
      expect((await w.api().post(LOGIN).send({ email, password: PASSWORD })).status).toBe(200);
    });

    it('a resent invitation revokes the previous link', async () => {
      const email = 'resend@a.example.test';
      const inv = await w
        .api()
        .post('/api/v1/users/invite')
        .set(w.adminA.auth)
        .send({ email, fullName: 'Re Send', roleIds: [w.rolesA.TEACHER.id] });
      const oldToken = tokenFromMail(w.lastMailTo(email));
      expect(
        (await w.api().post(`/api/v1/users/${inv.body.data.id}/invitation`).set(w.adminA.auth))
          .status,
      ).toBe(202);
      const newToken = tokenFromMail(w.lastMailTo(email));
      expect(newToken).not.toBe(oldToken);
      expect(
        (await w.api().post('/api/v1/auth/invitations/lookup').send({ token: oldToken })).status,
      ).toBe(400);
      expect(
        (await w.api().post('/api/v1/auth/invitations/lookup').send({ token: newToken })).status,
      ).toBe(200);
    });

    it('expired invitations cannot be accepted', async () => {
      const email = 'late@a.example.test';
      await w
        .api()
        .post('/api/v1/users/invite')
        .set(w.adminA.auth)
        .send({ email, fullName: 'Late Comer', roleIds: [w.rolesA.TEACHER.id] });
      const token = tokenFromMail(w.lastMailTo(email));
      await w.owner.userInvitation.updateMany({
        where: { acceptedAt: null, revokedAt: null, membership: { user: { email } } },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(
        (await w.api().post('/api/v1/auth/invitations/accept').send({ token, password: PASSWORD }))
          .status,
      ).toBe(400);
    });
  });

  describe('immediate effect of suspension', () => {
    it('a suspended membership loses school access on the next request', async () => {
      const email = 'suspendme@a.example.test';
      const m = await w.invite(w.adminA, email, [w.rolesA.TEACHER.id]);
      const s = await w.login(email);
      expect((await w.api().get('/api/v1/auth/me').set(s.auth)).body.data.activeSchool.id).toBe(
        w.schoolA,
      );
      // A stale version (from before the invitation was accepted) is refused: optimistic locking.
      const stale = await w
        .api()
        .post(`/api/v1/users/${m.id}/suspend`)
        .set(w.adminA.auth)
        .send({ version: m.version });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
      const current = (await w.api().get(`/api/v1/users/${m.id}`).set(w.adminA.auth)).body.data;
      const res = await w
        .api()
        .post(`/api/v1/users/${m.id}/suspend`)
        .set(w.adminA.auth)
        .send({ version: current.version, reason: 'Left the school' });
      expect(res.status).toBe(200);
      const me = await w.api().get('/api/v1/auth/me').set(s.auth);
      expect(me.body.data.activeSchool).toBeNull();
      expect(me.body.data.permissions).toEqual([]);
      const sw = await w
        .api()
        .post('/api/v1/auth/switch-school')
        .set(s.auth)
        .send({ schoolId: w.schoolA });
      expect(sw.status).toBe(403);
    });

    it('a suspended school blocks its users; reactivation restores access', async () => {
      const s = await w.login('admin@b.example.test');
      const sus = await w
        .api()
        .post(`/api/v1/platform/schools/${w.schoolB}/suspend`)
        .set(w.platform.auth)
        .send({ reason: 'Unpaid subscription' });
      expect(sus.status).toBe(200);
      const blocked = await w.api().get('/api/v1/users').set(s.auth);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('SCHOOL_SUSPENDED');
      // New logins cannot pick the suspended school either.
      const login = await w
        .api()
        .post(LOGIN)
        .send({ email: 'admin@b.example.test', password: PASSWORD });
      expect(login.body.data.activeSchool).toBeNull();
      await w.api().post(`/api/v1/platform/schools/${w.schoolB}/activate`).set(w.platform.auth);
      expect((await w.api().get('/api/v1/users').set(s.auth)).status).toBe(200);
    });
  });
});

// A second, minimal app (no world) for the rate-limit test.
async function buildWorldLite(overrides) {
  const request = (await import('supertest')).default;
  const pino = (await import('pino')).default;
  const { createApp } = await import('../../src/app.js');
  const { loadEnv } = await import('../../src/config/env.js');
  const { appClient } = await import('../db/helpers.js');
  const env = { ...loadEnv(), MAIL_DRIVER: 'memory', ...overrides };
  const app = createApp({ env, logger: pino({ level: 'silent' }), prisma: appClient() });
  return { api: () => request(app) };
}
