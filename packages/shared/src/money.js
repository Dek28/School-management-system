// Money is held as whole cents in BigInt so that no amount ever passes through a floating-point
// number. Amounts travel as strings ("125.50") and are stored as NUMERIC(14,2).

export const MONEY_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;

/** "12.5" → 1250n. Accepts strings and Prisma decimals (through toString), with a sign. */
export function toCents(value) {
  const text = String(value ?? '0').trim();
  const m = /^(-)?(\d+)(?:\.(\d{0,2})0*)?$/.exec(text);
  if (!m) throw new Error(`Not an amount of money: "${text}"`);
  const cents = BigInt(m[2]) * 100n + BigInt((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -cents : cents;
}

/** 1250n → "12.50". */
export function fromCents(cents) {
  const abs = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

export const sumCents = (values) => values.reduce((total, v) => total + toCents(v), 0n);

/** A percentage of an amount, rounded half up to the cent. `percent` has up to two decimals. */
export function percentOf(cents, percent) {
  return (cents * toCents(percent) + 5000n) / 10000n;
}

export const minCents = (a, b) => (a < b ? a : b);

/** For display: "1,234.50 USD". */
export function formatMoney(value, currency = '') {
  const [whole, part] = fromCents(toCents(value)).split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${part}${currency ? ` ${currency}` : ''}`;
}

export const FEE_KINDS = [
  'TUITION',
  'ADMISSION',
  'REGISTRATION',
  'EXAMINATION',
  'TRANSPORT',
  'LIBRARY',
  'OTHER',
];
export const ADJUSTMENT_KINDS = ['DISCOUNT', 'SCHOLARSHIP', 'WAIVER', 'CHARGE'];
export const METHOD_KINDS = ['CASH', 'BANK', 'MOBILE_MONEY', 'OTHER'];

/** Added to every school the first time finance is used; schools may add more or archive these. */
export const DEFAULT_PAYMENT_METHODS = [
  { code: 'CASH', name: 'Cash', kind: 'CASH', requiresReference: false },
  { code: 'BANK', name: 'Bank transfer', kind: 'BANK', requiresReference: true },
  { code: 'EVC', name: 'EVC Plus', kind: 'MOBILE_MONEY', requiresReference: true },
  { code: 'ZAAD', name: 'ZAAD', kind: 'MOBILE_MONEY', requiresReference: true },
  { code: 'SAHAL', name: 'Sahal', kind: 'MOBILE_MONEY', requiresReference: true },
];
