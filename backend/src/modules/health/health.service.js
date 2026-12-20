const startedAt = Date.now();

export function createHealthService({ prisma, logger, timeoutMs }) {
  return {
    liveness() {
      return {
        status: 'ok',
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
      };
    },

    async readiness() {
      let timer;
      try {
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('database check timed out')), timeoutMs);
        });
        await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);
        return { ready: true, checks: { database: 'ok' } };
      } catch (err) {
        // Log the reason server-side only; the response never exposes connection details.
        logger.warn({ err: err.message }, 'Readiness check failed');
        return { ready: false, checks: { database: 'unavailable' } };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
