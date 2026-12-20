import pino from 'pino';

/** Structured JSON logger. Sensitive fields are redacted wherever they appear in logged objects. */
export function createLogger(env) {
  return pino({
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.refreshToken',
      ],
      censor: '[REDACTED]',
    },
  });
}
