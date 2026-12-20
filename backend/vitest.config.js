import { defineConfig } from 'vitest/config';
import { config as loadDotenv } from 'dotenv';

// Real-database settings come from backend/.env.test (git-ignored); see .env.test.example.
const testEnv = {};
loadDotenv({ path: '.env.test', processEnv: testEnv, quiet: true });

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js', 'src/**/*.test.js'],
    globalSetup: ['tests/setup/globalSetup.js'],
    // Database tests share one test database, so test files run one after another.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 120000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      // Not a real database: HTTP unit tests inject their own Prisma stand-ins.
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/none',
      CORS_ORIGINS: 'http://localhost:5173',
      // Test-only signing secret; never used outside Vitest.
      JWT_ACCESS_SECRET: 'test-only-secret-not-for-real-use-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      ...testEnv,
    },
  },
});
