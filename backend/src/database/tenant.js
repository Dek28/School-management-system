const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value, name) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new TypeError(`${name} must be a UUID`);
  }
}

/**
 * Runs `fn(tx)` in one database transaction scoped to a school.
 *
 * The school id is stored with set_config(..., is_local = true), so it lasts only for this
 * transaction and cannot leak to the next user of a pooled connection. Row-Level Security policies
 * read it through app_current_school_id(); without it, school-owned tables return no rows.
 *
 * The schoolId must come from a verified membership, never from request input.
 */
export async function withTenant(prisma, schoolId, fn, { userId, timeout = 10000 } = {}) {
  assertUuid(schoolId, 'schoolId');
  if (userId !== undefined) assertUuid(userId, 'userId');
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_school_id', ${schoolId}, true)`;
      if (userId) await tx.$queryRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
      return fn(tx);
    },
    { timeout },
  );
}

/**
 * Runs `fn(tx)` as the platform, which may read and write subscription, billing and support tables
 * of every school. It opens no other school data. Callers must have checked a platform permission.
 */
export async function withPlatform(prisma, fn) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.platform', 'on', true)`;
    return fn(tx);
  });
}

/**
 * Runs `fn(tx)` with only a user context (no school). Used before a school is chosen, e.g. to list
 * the caller's own memberships; RLS allows nothing else on school-owned tables.
 */
export async function withUserContext(prisma, userId, fn) {
  assertUuid(userId, 'userId');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
    return fn(tx);
  });
}
