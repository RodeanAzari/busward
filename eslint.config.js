import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/coverage/**',
      'design/**',
      'data/**',
      'apps/server/drizzle/**',
      'apps/mobile/.expo/**',
      'apps/mobile/expo-env.d.ts',
      'apps/mobile/dist/**',
      '.claude/worktrees/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['**/*.js', 'vitest.config.ts', 'apps/server/drizzle.config.ts'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // The website's one script runs in the reader's browser.
    files: ['site/*.js'],
    languageOptions: {
      globals: Object.fromEntries(
        [
          'cancelAnimationFrame',
          'clearTimeout',
          'document',
          'performance',
          'requestAnimationFrame',
          'setTimeout',
          'window',
        ].map((name) => [name, 'readonly']),
      ),
    },
  },
  {
    files: ['**/*.test.ts'],
    rules: { '@typescript-eslint/require-await': 'off' },
  },
  {
    files: ['apps/server/src/db/migrate.ts', 'apps/server/src/tools/**'],
    rules: { 'no-console': 'off' },
  },
);
