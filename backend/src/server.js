import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { createPrisma } from './database/prisma.js';
import { createApp } from './app.js';
import { createMailer } from './integrations/mailer.js';
import { startWorker } from './modules/communication/worker.js';
import { syncRbac } from './modules/roles/rbac.js';
import { createRelayAgent, loadIdentity } from './modules/localserver/agent.js';

let env;
try {
  env = loadEnv();
} catch (err) {
  // The logger needs a valid config, so configuration errors go straight to stderr.
  console.error(err.message);
  process.exit(1);
}

const logger = createLogger(env);
const prisma = createPrisma(env);
// Keep the permission catalogue and every school's system roles in step with the code.
try {
  const schools = await syncRbac(prisma);
  logger.info({ schools }, 'RBAC catalogue synchronised');
} catch (err) {
  logger.error({ err }, 'RBAC synchronisation failed; the API starts, but roles may be outdated');
}

const mailer = createMailer(env, logger);
const app = createApp({ env, logger, prisma, mailer });
// Publishes due announcements and sends queued e-mail.
const stopWorker = startWorker({ prisma, mailer, logger });

// A school server sends what it accepted to the cloud whenever the cloud can be reached.
let stopRelay = () => {};
if (env.DEPLOYMENT_MODE === 'local') {
  const identity = loadIdentity(env.LOCAL_SERVER_DATA_DIR);
  if (identity) {
    stopRelay = createRelayAgent({ prisma, logger, identity }).start(env.RELAY_INTERVAL_MS);
    logger.info({ serverId: identity.serverId }, 'Relay to the cloud started');
  } else {
    logger.warn('Local server mode, but not registered: run "npm run server:register"');
  }
}

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'API listening');
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  stopWorker();
  stopRelay();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
