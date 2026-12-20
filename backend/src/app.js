import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';
import cookieParser from 'cookie-parser';
import { API_PREFIX } from '@sms/shared';
import { requestId } from './middleware/requestId.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { createErrorHandler, notFoundHandler } from './middleware/error.js';
import { createApiRouter } from './routes/index.js';
import { createMailer } from './integrations/mailer.js';

/**
 * Builds the Express application. Dependencies are injected so tests can supply stand-ins.
 * Order: request id → logging → security headers → CORS → body parsing → rate limit → routes → errors.
 */
export function createApp({ env, logger, prisma, mailer = createMailer(env, logger), aiProvider }) {
  const app = express();
  const isProduction = env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  // Behind a hosting proxy the real client address comes from the proxy. The number of proxies in
  // front must be exact, or the per-address limits can be dodged or shared (docs/DEPLOYMENT.md).
  app.set('trust proxy', isProduction ? env.TRUST_PROXY_HOPS : false);

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id,
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : 'info'),
      serializers: {
        // Never log headers or bodies: they carry tokens, cookies and passwords.
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // Non-browser clients send no Origin header; browsers must be on the allow-list.
        if (!origin || env.CORS_ORIGINS.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Request-Id',
        'X-Requested-With',
        'X-Device-Id',
        'Idempotency-Key',
      ],
      exposedHeaders: ['X-Request-Id'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  // Only the refresh-token cookie is read (unsigned: it is an opaque random token checked by hash).
  app.use(cookieParser());
  app.use(createRateLimiter({ windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX }));

  app.use(API_PREFIX, createApiRouter({ env, prisma, logger, mailer, aiProvider }));

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger, isProduction }));
  return app;
}
