import argon2 from 'argon2';
import { z } from 'zod';

// OWASP Password Storage Cheat Sheet: Argon2id, m=19 MiB, t=2, p=1 is the minimum recommended
// configuration. These values keep a login under ~100 ms on modest hardware.
const ARGON2_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
});

/**
 * Password rules (NIST SP 800-63B): length matters, composition rules do not. 10–128 characters,
 * not only whitespace. Breached-password screening can be added later without changing callers.
 */
export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((v) => v.trim().length > 0, 'Password must not be blank');

export function hashPassword(plain) {
  return argon2.hash(plain, ARGON2_OPTIONS);
}

export async function verifyPassword(hash, plain) {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false; // malformed hash: treat as a failed match, never as an error page
  }
}

// A real hash of a random value, computed once. Verifying against it when the account does not
// exist keeps the response time similar, so timing does not reveal which e-mails are registered.
let dummyHashPromise;
export function dummyVerify(plain) {
  dummyHashPromise ??= hashPassword(`dummy-${Math.random()}-${Date.now()}`);
  return dummyHashPromise.then((hash) => verifyPassword(hash, plain)).then(() => false);
}
