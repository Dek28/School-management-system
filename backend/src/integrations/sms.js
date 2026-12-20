/**
 * SMS integration interface. No provider is integrated: one is added only when the school has real
 * credentials and the provider's requirements have been verified. Until then `available` is false
 * and SMS messages are recorded as SKIPPED, never as sent.
 *
 * A driver must implement `send({ to, text })` and throw when the provider does not accept it.
 */
export function createSms() {
  return {
    available: false,
    async send() {
      throw new Error('No SMS provider is configured');
    },
  };
}
