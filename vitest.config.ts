import { defineConfig } from 'vitest/config';

/**
 * Vitest reads this file in place of vite.config.ts. Nothing in the app's
 * build settings affects how the tests run, so there is nothing to merge:
 * app.test.ts picks its own DOM with a `@vitest-environment jsdom` comment.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
