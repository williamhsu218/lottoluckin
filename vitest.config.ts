import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [
      'releases/**',
      'backups/**',
      'codex-deps/**',
      '.codex-deps/**',
      '**/._*',
      '**/node_modules/**',
      '**/dist/**',
      'e2e/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
});
