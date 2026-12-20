import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { validate } from '../src/middleware/validate.js';
import pino from 'pino';

const env = loadEnv();
const logger = pino({ level: 'silent' });

// These tests use stand-ins for Prisma; they verify HTTP behaviour, not a real database.
const prismaUp = { $queryRaw: async () => [{ '?column?': 1 }] };
const prismaDown = {
  $queryRaw: async () => {
    throw new Error('connect ECONNREFUSED secret-host:5432');
  },
};
const prismaHung = { $queryRaw: () => new Promise(() => {}) };

const build = (prisma, overrides = {}) =>
  createApp({ env: { ...env, ...overrides }, logger, prisma });

describe('GET /api/v1/health', () => {
  it('reports liveness without touching the database', async () => {
    const res = await request(build(prismaDown)).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.requestId).toBeTruthy();
  });
});

describe('GET /api/v1/health/ready', () => {
  it('returns 200 when the database answers', async () => {
    const res = await request(build(prismaUp)).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data.checks.database).toBe('ok');
  });

  it('returns 503 and does not leak connection details when the database is down', async () => {
    const res = await request(build(prismaDown)).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain('secret-host');
  });

  it('returns 503 when the database check times out', async () => {
    const res = await request(build(prismaHung, { READINESS_TIMEOUT_MS: 50 })).get(
      '/api/v1/health/ready',
    );
    expect(res.status).toBe(503);
  });
});

describe('platform behaviour', () => {
  it('returns the standard 404 envelope for unknown routes', async () => {
    const res = await request(build(prismaUp)).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('echoes a valid X-Request-Id and replaces an unsafe one', async () => {
    const app = build(prismaUp);
    const ok = await request(app).get('/api/v1/health').set('X-Request-Id', 'abc-12345678');
    expect(ok.headers['x-request-id']).toBe('abc-12345678');
    const bad = await request(app).get('/api/v1/health').set('X-Request-Id', 'bad id\twith spaces');
    expect(bad.headers['x-request-id']).not.toBe('bad id\twith spaces');
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(build(prismaUp)).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('allows only configured CORS origins', async () => {
    const app = build(prismaUp);
    const allowed = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const denied = await request(app).get('/api/v1/health').set('Origin', 'http://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate limits after the configured maximum', async () => {
    const app = build(prismaUp, { RATE_LIMIT_MAX: 3, RATE_LIMIT_WINDOW_MS: 60000 });
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await request(app).get('/api/v1/health')).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });

  it('rejects malformed JSON with a 400 envelope', async () => {
    const res = await request(build(prismaUp))
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('validate middleware', () => {
  it('maps Zod failures to a 422 response', async () => {
    const express = (await import('express')).default;
    const { createErrorHandler } = await import('../src/middleware/error.js');
    const { requestId } = await import('../src/middleware/requestId.js');
    const app = express();
    app.use(requestId, express.json());
    app.post('/t', validate({ body: z.object({ name: z.string().min(2) }).strict() }), (_q, r) =>
      r.json({ ok: true }),
    );
    app.use(createErrorHandler({ logger, isProduction: true }));

    const bad = await request(app).post('/t').send({ name: 'x', extra: 1 });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    const good = await request(app).post('/t').send({ name: 'ok' });
    expect(good.status).toBe(200);
  });
});

describe('environment validation', () => {
  it('fails with a readable list when variables are invalid', () => {
    expect(() => loadEnv({ DATABASE_URL: 'mysql://x', PORT: 'abc' })).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ DATABASE_URL: 'mysql://x', PORT: 'abc' })).toThrow(/PORT/);
  });

  it('parses a valid configuration', () => {
    const e = loadEnv({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      CORS_ORIGINS: 'a, b',
      JWT_ACCESS_SECRET: 'x'.repeat(32),
    });
    expect(e.PORT).toBe(5000);
    expect(e.CORS_ORIGINS).toEqual(['a', 'b']);
    expect(e.COOKIE_SECURE).toBe(false);
  });

  it('requires a strong JWT secret and secure cookies in production', () => {
    const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };
    expect(() => loadEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
    const prod = loadEnv({ ...base, NODE_ENV: 'production', JWT_ACCESS_SECRET: 'x'.repeat(32) });
    expect(prod.COOKIE_SECURE).toBe(true);
  });
});
