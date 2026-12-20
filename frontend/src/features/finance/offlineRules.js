import { MONEY_PATTERN, toCents } from '@sms/shared';

/** Why an offline payment cannot be taken, or null. The server flags the same things again. */
export function offlineProblem(settings, taken, amount) {
  if (!settings?.offlinePaymentsEnabled) return 'Offline payments are not switched on';
  if (!MONEY_PATTERN.test(amount) || toCents(amount) <= 0n) return 'Enter an amount';
  const { offlinePaymentLimit: one, offlineDailyLimit: day } = settings;
  if (one && toCents(amount) > toCents(one)) return `The offline limit is ${one} per payment`;
  if (day && taken + toCents(amount) > toCents(day)) return `The offline limit is ${day} per day`;
  return null;
}
