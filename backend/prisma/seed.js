// Development / first-deployment seed. Idempotent; runs as the restricted application role through
// the normal services, so the seed itself exercises Row-Level Security.
//
//   1. Permission catalogue + system roles of every school (same as API start-up).
//   2. Optional Platform Super Administrator from SEED_PLATFORM_ADMIN_EMAIL.
//        - SEED_PLATFORM_ADMIN_PASSWORD (development only) sets the password directly;
//        - otherwise a password-reset link is "sent" through the mail driver (MAIL_DRIVER=file
//          writes it to backend/tmp/mail/).
//   3. School A (operational; replace demo details via SEED_SCHOOL_A_*) and School B (demo, used to
//      prove isolation). Each administrator gets SCHOOL_ADMIN and an invitation e-mail.
//      Schools that already exist get their pending administrators upgraded the same way.
//   4. SEED_DEMO_PASSWORD (development only) accepts those pending invitations with that password,
//      so the demo administrators can log in immediately.
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../src/config/env.js';
import { createMailer } from '../src/integrations/mailer.js';
import { withTenant } from '../src/database/tenant.js';
import { createAuthService, createInvitation } from '../src/modules/auth/auth.service.js';
import { hashPassword, passwordSchema } from '../src/modules/auth/password.js';
import { syncRbac, syncSystemRoles } from '../src/modules/roles/rbac.js';
import { createSchoolService } from '../src/modules/schools/school.service.js';
import { administratorOnboarding } from '../src/modules/schools/onboarding.js';

const env = loadEnv();
const raw = process.env;
const isProduction = env.NODE_ENV === 'production';

const schools = [
  {
    code: raw.SEED_SCHOOL_A_CODE || 'SCH-A',
    name: raw.SEED_SCHOOL_A_NAME || 'Operational School (demo details – replace)',
    type: 'COMBINED',
    country: 'SO',
    timezone: 'Africa/Mogadishu',
    defaultLanguage: 'so',
    defaultCurrency: 'USD',
    city: 'Mogadishu',
    administrator: {
      email: raw.SEED_SCHOOL_A_ADMIN_EMAIL || 'admin@school-a.example.test',
      fullName: 'School A Administrator',
    },
  },
  {
    code: 'DEMO-B',
    name: 'Demonstration School B',
    type: 'PRIMARY',
    country: 'SO',
    timezone: 'Africa/Mogadishu',
    defaultLanguage: 'en',
    defaultCurrency: 'USD',
    city: 'Hargeisa',
    administrator: { email: 'admin@demo-b.example.test', fullName: 'Demo School B Administrator' },
  },
];

function devOnlySecret(name) {
  const value = raw[name];
  if (!value) return null;
  if (isProduction) throw new Error(`${name} must not be used when NODE_ENV=production`);
  passwordSchema.parse(value);
  return value;
}

const prisma = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const mailer = createMailer(env, null);
const auth = createAuthService({ prisma, env, mailer });
const service = createSchoolService({ prisma });

async function seedPlatformAdmin() {
  const email = raw.SEED_PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return console.log('= no SEED_PLATFORM_ADMIN_EMAIL, platform administrator skipped');
  const password = devOnlySecret('SEED_PLATFORM_ADMIN_PASSWORD');
  const existing = await prisma.user.findUnique({ where: { email } });
  const user =
    existing ??
    (await prisma.user.create({
      data: {
        email,
        fullName: 'Platform Administrator',
        status: 'ACTIVE',
        ...(password && {
          passwordHash: await hashPassword(password),
          passwordChangedAt: new Date(),
        }),
      },
    }));
  await prisma.platformAdmin.upsert({
    where: { userId: user.id },
    create: { userId: user.id },
    update: {},
  });
  if (!user.passwordHash && !password) {
    await auth.requestPasswordReset(email, {});
    console.log(`+ platform administrator ${email}: set-password link written by the mail driver`);
  } else {
    console.log(`${existing ? '=' : '+'} platform administrator ${email}`);
  }
}

/** Administrators created before roles existed get SCHOOL_ADMIN and an invitation. */
async function upgradePendingAdministrators(schoolId) {
  return withTenant(prisma, schoolId, async (tx) => {
    const ids = await syncSystemRoles(tx, schoolId);
    const pending = await tx.schoolMembership.findMany({
      where: { schoolId, status: 'INVITED', userRoles: { none: {} } },
      select: { id: true, user: { select: { email: true, fullName: true } } },
    });
    const outbox = [];
    for (const m of pending) {
      await tx.userRole.create({
        data: { schoolId, membershipId: m.id, roleId: ids.SCHOOL_ADMIN },
      });
      const token = await createInvitation(tx, { schoolId, membershipId: m.id });
      outbox.push({ to: m.user.email, fullName: m.user.fullName, token });
    }
    return outbox;
  });
}

try {
  const count = await syncRbac(prisma);
  console.log(`= permission catalogue and system roles synced (${count} existing schools)`);
  await seedPlatformAdmin();
  const demoPassword = devOnlySecret('SEED_DEMO_PASSWORD');

  for (const input of schools) {
    const existing = await prisma.school.findUnique({
      where: { code: input.code },
      select: { id: true, name: true },
    });
    let outbox = [];
    let school = existing;
    if (existing) {
      outbox = await upgradePendingAdministrators(existing.id);
      console.log(
        `= ${input.code} exists (${existing.id}); ${outbox.length} administrator(s) upgraded`,
      );
    } else {
      school = await service.registerSchool(input, {
        onAdministratorAdded: administratorOnboarding(outbox),
      });
      await service.activateSchool(school.id);
      console.log(`+ ${input.code} registered and activated (${school.id})`);
    }
    for (const m of outbox) {
      if (demoPassword) {
        await auth.acceptInvitation({ token: m.token, password: demoPassword }, {});
        console.log(`  ${m.to}: invitation accepted with SEED_DEMO_PASSWORD (development only)`);
      } else {
        await auth.sendInvitationEmail({ ...m, schoolName: school.name });
        console.log(`  ${m.to}: invitation written by the mail driver (${env.MAIL_DRIVER})`);
      }
    }
  }
} catch (err) {
  console.error(`Seed failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
