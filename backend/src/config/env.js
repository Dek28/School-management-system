import 'dotenv/config';
import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z
      .string()
      .min(1)
      .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a PostgreSQL connection URL'),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    READINESS_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),

    // ── Authentication ──
    // HMAC secret for 15-minute access tokens. Generate 48+ random bytes; never commit it.
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    JWT_ISSUER: z.string().min(1).default('sms-api'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
    // Secure cookies need HTTPS; defaults to true in production.
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(20).default(5),
    LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    // Days a registered device may be used offline before it must reconnect.
    OFFLINE_GRANT_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    // Public URL of the web app, used to build invitation and reset links.
    APP_BASE_URL: z.string().url().default('http://localhost:5173'),

    // ── Mail ──
    // file: writes each message as JSON to MAIL_FILE_DIR (development); memory: kept in-process (tests);
    // disabled: drops messages; smtp: sends through the provider configured by SMTP_*.
    // Optional AI assistant. Off unless a provider, key and model are all given.
    // Optional local school server. 'cloud' is the normal deployment.
    DEPLOYMENT_MODE: z.enum(['cloud', 'local']).default('cloud'),
    CLOUD_URL: z.string().url().optional(),
    LOCAL_SERVER_DATA_DIR: z.string().min(1).default('./local-server-data'),
    RELAY_INTERVAL_MS: z.coerce.number().int().min(1000).max(3600000).default(15000),
    SERVER_SYNC_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
    AI_PROVIDER: z.enum(['none', 'openai', 'gemini']).default('none'),
    AI_API_KEY: z.string().min(1).optional(),
    AI_MODEL: z.string().min(1).max(100).optional(),
    AI_BASE_URL: z.string().url().optional(),
    AI_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(100).max(4000).default(800),
    MAIL_DRIVER: z.enum(['file', 'memory', 'disabled', 'smtp']).default('file'),
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    SMTP_REQUIRE_TLS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    MAIL_FILE_DIR: z.string().default('./tmp/mail'),
    MAIL_FROM: z.string().default('School Management System <no-reply@localhost>'),
  })
  .superRefine((env, ctx) => {
    if (env.MAIL_DRIVER !== 'smtp') return;
    const need = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (!env.SMTP_HOST) need('SMTP_HOST', 'is required when MAIL_DRIVER is smtp');
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
      need('SMTP_PASSWORD', 'SMTP_USER and SMTP_PASSWORD go together');
    }
    if (env.NODE_ENV === 'production') {
      if (!env.SMTP_SECURE && !env.SMTP_REQUIRE_TLS) {
        need('SMTP_REQUIRE_TLS', 'e-mail must be encrypted in production');
      }
      if (/@localhost\b/.test(env.MAIL_FROM)) need('MAIL_FROM', 'set a real sender address');
    }
  })
  .transform((env) => ({
    ...env,
    COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
  }));

/** Validate configuration. Throws with a readable message listing every invalid variable. */
export function loadEnv(source = process.env) {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return Object.freeze(result.data);
}
