import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': path.join(here, 'src'),
      // Next's server-only guard package; a no-op outside the Next compiler.
      'server-only': path.join(here, 'tests/stubs/server-only.ts'),
    },
    // Workspace packages import with explicit `.js` specifiers for Node ESM;
    // map them to the TypeScript sources the way Next's webpack config does.
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Integration tests share one database; running files in parallel would
    // let one test's cleanup delete another's fixtures.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    passWithNoTests: false,
  },
});
