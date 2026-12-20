// Prepares the dedicated test database once per test run:
//   1. refuses to use any database whose name does not end in _test
//   2. applies pending migrations as the owner (non-destructive; each test empties its own tables)
//   3. creates/refreshes the restricted application role used by the tests
// Without TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL nothing happens and DB tests skip.
import { spawnSync } from 'node:child_process';
import { config as loadDotenv } from 'dotenv';
import { ensureAppRole, parseDbUrl } from '../../scripts/lib/appRole.js';

// Global setup runs in the main process, which does not receive vitest's `test.env`.
loadDotenv({ path: '.env.test', quiet: true });

export default async function setup() {
  const appUrl = process.env.TEST_DATABASE_URL;
  const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!appUrl || !ownerUrl) return;

  const app = parseDbUrl(appUrl);
  const owner = parseDbUrl(ownerUrl);
  if (!owner.database.endsWith('_test') || app.database !== owner.database) {
    throw new Error(
      `Refusing to use "${owner.database}": test databases must end in _test and both test URLs must point at it.`,
    );
  }

  const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: ownerUrl },
  });
  if (result.status !== 0) {
    throw new Error(`Test database migration failed:\n${result.stdout}\n${result.stderr}`);
  }
  await ensureAppRole({ ownerUrl, appUser: app.user, appPassword: app.password });
}
