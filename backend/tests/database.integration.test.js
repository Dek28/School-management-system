import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createPrisma } from '../src/database/prisma.js';
import pino from 'pino';

// Runs only when a dedicated PostgreSQL TEST database is provided, e.g.
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/sms_test npm test -w backend
// Without it this suite is SKIPPED (reported as skipped, never as passed).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('database integration (real PostgreSQL)', () => {
  const env = url ? loadEnv({ ...process.env, DATABASE_URL: url, NODE_ENV: 'test' }) : null;
  const prisma = url ? createPrisma(env) : null;
  const logger = pino({ level: 'silent' });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('reports ready against a real database', async () => {
    const res = await request(createApp({ env, logger, prisma })).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data.checks.database).toBe('ok');
  });
});
