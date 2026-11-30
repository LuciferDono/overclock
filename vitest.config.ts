import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Network smoke tests (real Cloudflare tunnel) run only with SMOKE=1.
    exclude: process.env.SMOKE ? [] : ['test/**/*.smoke.test.ts'],
    testTimeout: 20_000,
  },
});
