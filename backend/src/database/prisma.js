import { PrismaClient } from '@prisma/client';

/**
 * Creates the Prisma client. Prisma connects lazily, so creating it does not require a running
 * database; the first query (e.g. the readiness probe) opens the connection.
 * the multi-school module wraps this in a tenant-aware client (transaction-local school context).
 */
export function createPrisma(env) {
  return new PrismaClient({
    datasources: { db: { url: env.DATABASE_URL } },
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}
