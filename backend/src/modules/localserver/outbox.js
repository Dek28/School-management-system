// Local transaction tracking on a school server: every operation the server accepts is queued
// here in the same database transaction, and stays until the cloud has acknowledged it.

/** Called inside the transaction that applied `op`. Queuing twice is harmless. */
export async function enqueue(tx, auth, op) {
  await tx.relayOutbox.createMany({
    data: [{ schoolId: auth.schoolId, opId: op.opId, userId: auth.userId, payload: op }],
    skipDuplicates: true,
  });
}

/** Seconds to wait after the n-th failed attempt: 5, 15, 45 … up to 15 minutes, with jitter. */
export function backoffSeconds(attempts, random = Math.random) {
  const base = Math.min(5 * 3 ** Math.max(0, attempts - 1), 900);
  return Math.round(base * (0.8 + random() * 0.4));
}

export async function statusOf(tx, env, auth) {
  const grouped = await tx.relayOutbox.groupBy({
    by: ['status'],
    where: { schoolId: auth.schoolId },
    _count: { _all: true },
  });
  const counts = { PENDING: 0, ACKED: 0, CONFLICT: 0, REJECTED: 0 };
  for (const g of grouped) counts[g.status] = g._count._all;
  const oldest = await tx.relayOutbox.findFirst({
    where: { schoolId: auth.schoolId, status: 'PENDING' },
    orderBy: { id: 'asc' },
    select: { createdAt: true },
  });
  const state = await tx.relayState.findUnique({ where: { schoolId: auth.schoolId } });
  return {
    mode: env.DEPLOYMENT_MODE,
    cloudConfigured: Boolean(env.CLOUD_URL),
    outbox: counts,
    oldestPendingAt: oldest?.createdAt.toISOString() ?? null,
    lastContactAt: state?.lastContactAt?.toISOString() ?? null,
    lastSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
    lastError: state?.lastError ?? null,
    cloudSchemaVersion: state?.cloudSchemaVersion ?? null,
  };
}
