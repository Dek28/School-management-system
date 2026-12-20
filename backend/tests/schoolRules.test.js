import { describe, it, expect } from 'vitest';
import { canTransition } from '../src/modules/schools/school.service.js';
import { registerSchoolSchema } from '../src/modules/schools/school.validation.js';
import { withTenant } from '../src/database/tenant.js';

// Pure rules: no database needed.
describe('school status transitions', () => {
  it.each([
    ['PENDING_SETUP', 'ACTIVE', true],
    ['ACTIVE', 'SUSPENDED', true],
    ['SUSPENDED', 'ACTIVE', true],
    ['PENDING_SETUP', 'SUSPENDED', false],
    ['ACTIVE', 'PENDING_SETUP', false],
    ['SUSPENDED', 'PENDING_SETUP', false],
    ['ACTIVE', 'ACTIVE', false],
  ])('%s → %s allowed: %s', (from, to, expected) => {
    expect(canTransition(from, to)).toBe(expected);
  });
});

describe('school registration validation', () => {
  const base = {
    code: ' sch-a ',
    name: 'X',
    type: 'PRIMARY',
    country: 'so',
    timezone: 'Africa/Mogadishu',
    defaultCurrency: 'usd',
    administrator: { email: ' Admin@Example.TEST ', fullName: 'A' },
  };

  it('normalises codes, country, currency and e-mail', () => {
    const parsed = registerSchoolSchema.parse(base);
    expect(parsed).toMatchObject({
      code: 'SCH-A',
      country: 'SO',
      defaultCurrency: 'USD',
      defaultLanguage: 'en',
      mainBranch: { code: 'MAIN', name: 'Main campus' },
      administrator: { email: 'admin@example.test' },
    });
  });

  it.each([
    ['unknown time zone', { timezone: 'Nowhere/City' }],
    ['bad currency', { defaultCurrency: 'US' }],
    ['bad code', { code: 'a b' }],
    ['unsupported language', { defaultLanguage: 'fr' }],
    ['non-https logo', { branding: { logoUrl: 'http://x.test/logo.png' } }],
    ['unknown field (client-supplied id)', { id: '00000000-0000-4000-8000-000000000000' }],
  ])('rejects %s', (_label, change) => {
    expect(registerSchoolSchema.safeParse({ ...base, ...change }).success).toBe(false);
  });
});

describe('withTenant guard', () => {
  it('rejects a tenant id that is not a UUID before touching the database', async () => {
    const prisma = { $transaction: () => Promise.reject(new Error('should not be called')) };
    await expect(withTenant(prisma, "x'; DROP TABLE schools; --", async () => {})).rejects.toThrow(
      /schoolId must be a UUID/,
    );
  });
});
