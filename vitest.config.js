import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.{test,spec}.{js,mjs,ts,tsx,mts}'],
    // Playwright e2e specs share the .spec.ts suffix but use the @playwright/test
    // runner — keep them out of vitest's collection.
    exclude: ['node_modules/**', 'dist/**', 'tests/e2e/**'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: './coverage',
      // Floor, not target: a little under today's numbers so CI fails when a
      // change drops coverage noticeably.  The engine (handlers, reducers,
      // idle progression) is where the game's rules live and is near-fully
      // covered, so it gets its own, higher floor.  Raise these as coverage
      // grows; lower one only on purpose, in the PR that needs it.
      thresholds: {
        lines: 22,
        statements: 22,
        functions: 20,
        branches: 68,
        'scripts/LocalEngine.ts': { lines: 95, statements: 95, functions: 98, branches: 70 },
        'scripts/state.ts': { lines: 95, statements: 95, functions: 92, branches: 78 },
        'scripts/materializer.ts': { lines: 95, statements: 95, functions: 95, branches: 70 },
        'scripts/clock.ts': { lines: 100, statements: 100, functions: 100, branches: 100 },
      },
    },
  },
});
