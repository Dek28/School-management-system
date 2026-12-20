// Builds a realistic two-school world through the real HTTP API and the restricted DB role:
//   platform admin → registers + activates School A and School B → each administrator accepts
//   the e-mailed invitation → School A admin invites a teacher, who accepts.
import request from 'supertest';
import pino from 'pino';
import { createApp } from '../../src/app.js';
import { loadEnv } from '../../src/config/env.js';
import { createMailer } from '../../src/integrations/mailer.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { syncPermissionCatalog } from '../../src/modules/roles/rbac.js';
import { appClient, ownerClient, truncateAll } from '../db/helpers.js';

export const PASSWORD = 'correct horse battery staple';
export const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

export function tokenFromMail(mail) {
  const match = /#token=([A-Za-z0-9_-]+)/.exec(mail.text);
  if (!match) throw new Error('No token in mail');
  return match[1];
}

export async function buildWorld(envOverrides = {}, { aiProvider = null } = {}) {
  const owner = ownerClient();
  const prisma = appClient();
  await truncateAll(owner);
  await syncPermissionCatalog(prisma);

  const env = Object.freeze({
    ...loadEnv(),
    MAIL_DRIVER: 'memory',
    LOGIN_RATE_LIMIT_MAX: 10_000,
    RATE_LIMIT_MAX: 100_000,
    AI_RATE_LIMIT_MAX: 100_000,
    ...envOverrides,
  });
  const logger = pino({ level: 'silent' });
  const mailer = createMailer(env, logger);
  const app = createApp({ env, logger, prisma, mailer, aiProvider });
  const api = () => request(app);

  const lastMailTo = (email) => [...mailer.sent].reverse().find((m) => m.to === email);

  async function login(email, password = PASSWORD, extra = {}) {
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/auth/login').send({ email, password, ...extra });
    if (res.status !== 200)
      throw new Error(`login ${email} failed: ${res.status} ${JSON.stringify(res.body)}`);
    const token = res.body.data.accessToken;
    const auth = { Authorization: `Bearer ${token}` };
    return { agent, token, auth, body: res.body.data };
  }

  async function acceptInvite(email, password = PASSWORD) {
    const token = tokenFromMail(lastMailTo(email));
    const res = await api().post('/api/v1/auth/invitations/accept').send({ token, password });
    if (res.status !== 200) throw new Error(`accept ${email} failed: ${JSON.stringify(res.body)}`);
  }

  // Platform administrator (created directly: there is no public sign-up for this role).
  const root = await owner.user.create({
    data: {
      email: 'root@platform.example.test',
      fullName: 'Platform Root',
      status: 'ACTIVE',
      passwordHash: await hashPassword(PASSWORD),
    },
  });
  await owner.platformAdmin.create({ data: { userId: root.id } });
  const platform = await login(root.email);

  async function onboard(code, adminEmail) {
    const res = await api()
      .post('/api/v1/platform/schools')
      .set(platform.auth)
      .send({
        code,
        name: `School ${code}`,
        type: 'COMBINED',
        country: 'SO',
        timezone: 'Africa/Mogadishu',
        defaultLanguage: 'en',
        defaultCurrency: 'USD',
        branding: {},
        mainBranch: { code: 'MAIN', name: 'Main campus' },
        administrator: { email: adminEmail, fullName: `Admin ${code}` },
      });
    if (res.status !== 201) throw new Error(`register ${code}: ${JSON.stringify(res.body)}`);
    const id = res.body.data.id;
    await acceptInvite(adminEmail);
    const act = await api().post(`/api/v1/platform/schools/${id}/activate`).set(platform.auth);
    if (act.status !== 200) throw new Error(`activate ${code}: ${JSON.stringify(act.body)}`);
    return id;
  }

  const schoolA = await onboard('SCH-A', 'admin@a.example.test');
  const schoolB = await onboard('SCH-B', 'admin@b.example.test');
  const adminA = await login('admin@a.example.test');
  const adminB = await login('admin@b.example.test');

  const rolesOf = async (session) => {
    const res = await api().get('/api/v1/roles').set(session.auth);
    return Object.fromEntries(res.body.data.map((r) => [r.key, r]));
  };
  const rolesA = await rolesOf(adminA);
  const rolesB = await rolesOf(adminB);

  async function invite(adminSession, email, roleIds, fullName = 'Invited Person') {
    const res = await api()
      .post('/api/v1/users/invite')
      .set(adminSession.auth)
      .send({ email, fullName, roleIds });
    if (res.status !== 201) throw new Error(`invite ${email}: ${JSON.stringify(res.body)}`);
    await acceptInvite(email);
    return res.body.data; // membership
  }

  const teacherA = await invite(adminA, 'teacher@a.example.test', [rolesA.TEACHER.id], 'Teacher A');
  const teacherB = await invite(adminB, 'teacher@b.example.test', [rolesB.TEACHER.id], 'Teacher B');

  return {
    env,
    app,
    api,
    owner,
    prisma,
    mailer,
    login,
    invite,
    acceptInvite,
    lastMailTo,
    platform,
    schoolA,
    schoolB,
    adminA,
    adminB,
    rolesA,
    rolesB,
    teacherA,
    teacherB,
    async close() {
      await prisma.$disconnect();
      await owner.$disconnect();
    },
  };
}
