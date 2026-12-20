import { MODULE_KEYS } from '@sms/shared';
import { withPlatform } from '../../database/tenant.js';
import { addPeriod } from './period.js';

const TEACHING = [
  'students',
  'teachers',
  'academics',
  'attendance',
  'timetable',
  'examinations',
  'reports',
];

// Prices and limits start empty: they are business decisions the platform administrator makes.
const DEFAULT_PLANS = [
  { code: 'TRIAL', name: 'Free trial', modules: [...MODULE_KEYS] },
  { code: 'BASIC', name: 'Basic', modules: TEACHING },
  {
    code: 'STANDARD',
    name: 'Standard',
    modules: [...TEACHING, 'finance', 'parents', 'communication'],
  },
  { code: 'PROFESSIONAL', name: 'Professional', modules: [...MODULE_KEYS] },
  { code: 'ENTERPRISE', name: 'Enterprise', modules: [...MODULE_KEYS] },
];

export async function ensureDefaults(prisma) {
  if ((await prisma.subscriptionPlan.count()) === 0) {
    await prisma.subscriptionPlan.createMany({ data: DEFAULT_PLANS, skipDuplicates: true });
  }
  await prisma.platformSetting.createMany({
    data: [{ id: 1, trialPlanCode: 'TRIAL' }],
    skipDuplicates: true,
  });
}

/** Gives a newly registered school its free trial, when the platform offers one. */
export async function startTrial(prisma, schoolId) {
  await ensureDefaults(prisma);
  const { trialPlanCode } = await prisma.platformSetting.findUnique({ where: { id: 1 } });
  if (!trialPlanCode) return;
  const plan = await prisma.subscriptionPlan.findUnique({ where: { code: trialPlanCode } });
  if (!plan?.active || plan.trialDays < 1) return;
  const startsOn = new Date(new Date().toISOString().slice(0, 10));
  await withPlatform(prisma, (tx) =>
    tx.schoolSubscription.create({
      data: {
        schoolId,
        planId: plan.id,
        cycle: 'TRIAL',
        startsOn,
        endsOn: addPeriod(startsOn, 'DAYS', plan.trialDays),
      },
    }),
  );
}
