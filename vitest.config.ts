import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [
      'releases/**',
      '**/._*.test.ts',
      '**/node_modules/**',
      '**/dist/**',
    ],
  },
});
