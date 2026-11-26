import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Local runs read TEST_DATABASE_URL from .env; CI sets it in the workflow.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    include: ['apps/server/**/*.test.ts', 'packages/**/*.test.ts'],
    exclude: ['**/node_modules/**'],
  },
});
