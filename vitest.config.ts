import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Local runs read TEST_DATABASE_URL from .env; CI sets it in the workflow.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    include: [
      'apps/{server,monitor}/**/*.test.ts',
      'apps/mobile/src/**/*.test.ts',
      'packages/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**'],
    // Database suites load the fixture feed in beforeAll; under parallel load that can take
    // well over the 10 s default (seen 2026-11-25 with two worktrees testing at once).
    hookTimeout: 60_000,
  },
});
