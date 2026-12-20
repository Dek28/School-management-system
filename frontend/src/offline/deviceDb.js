import Dexie from 'dexie';

/**
 * Small device-level database: which (school, user) profiles may be reopened offline on this
 * browser, their offline grant, and pending sign-outs. It holds NO school records and NO password
 * material; records live in the per-school, per-user database (schoolDb.js).
 *
 * profile = {
 *   key: `${schoolId}::${userId}`, schoolId, userId, deviceId,
 *   context: { user, school, roles, permissions },   // minimum context, from the server grant
 *   grant: { issuedAt, expiresAt, offlineDays } | null, revoked: boolean,
 *   persisted: boolean | null, lastOnlineAt, lastSyncAt, lastUsedAt
 * }
 */
export const deviceDb = new Dexie('sms::device');
deviceDb.version(1).stores({
  profiles: 'key, userId, schoolId, lastUsedAt',
  flags: 'key',
});

export const profileKey = (schoolId, userId) => `${schoolId}::${userId}`;

export function newDeviceId() {
  return crypto.randomUUID();
}

export async function getProfile(schoolId, userId) {
  return deviceDb.profiles.get(profileKey(schoolId, userId));
}

/** Creates the profile on first use (with a fresh device id) or returns the existing one. */
export async function ensureProfile(schoolId, userId) {
  const key = profileKey(schoolId, userId);
  return deviceDb.transaction('rw', deviceDb.profiles, async () => {
    const existing = await deviceDb.profiles.get(key);
    if (existing) return existing;
    const profile = {
      key,
      schoolId,
      userId,
      deviceId: newDeviceId(),
      context: null,
      grant: null,
      revoked: false,
      persisted: null,
      lastOnlineAt: null,
      lastSyncAt: null,
      lastUsedAt: Date.now(),
    };
    await deviceDb.profiles.put(profile);
    return profile;
  });
}

export async function updateProfile(schoolId, userId, patch) {
  await deviceDb.profiles.update(profileKey(schoolId, userId), patch);
  return getProfile(schoolId, userId);
}

export const grantIsValid = (profile, now = Date.now()) =>
  Boolean(
    profile?.grant &&
    !profile.revoked &&
    profile.context &&
    new Date(profile.grant.expiresAt).getTime() > now,
  );

/**
 * The profile to reopen when the server cannot be reached: the most recently used one with an
 * unexpired, unrevoked grant. Returns { profile, reason } where reason explains a refusal.
 */
export async function findOfflineProfile(now = Date.now()) {
  const all = await deviceDb.profiles.orderBy('lastUsedAt').reverse().toArray();
  const usable = all.find((p) => grantIsValid(p, now));
  if (usable) return { profile: usable, reason: null };
  const latest = all.find((p) => p.context);
  if (!latest) return { profile: null, reason: 'NEVER_SIGNED_IN' };
  if (latest.revoked) return { profile: latest, reason: 'REVOKED' };
  if (!latest.grant) return { profile: latest, reason: 'SIGNED_OUT' };
  return { profile: latest, reason: 'EXPIRED' };
}

// A sign-out made while offline cannot reach the server; it is remembered and completed (the
// session revoked) the next time the server answers.
export const setPendingLogout = (value) =>
  value
    ? deviceDb.flags.put({ key: 'pendingLogout', at: Date.now() })
    : deviceDb.flags.delete('pendingLogout');
export const hasPendingLogout = async () => Boolean(await deviceDb.flags.get('pendingLogout'));
