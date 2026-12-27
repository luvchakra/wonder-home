import { defineConfig } from "vitest/config";

export default defineConfig({
  /** The app's own `@/…` imports (tsconfig `paths`), so a test can load any file of it. */
  resolve: { alias: [{ find: /^@\//, replacement: `${import.meta.dirname}/` }] },
  /** CI builds the app on the same machine meanwhile (scripts/ci-run.sh), so a slow test isn't a hung one. */
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
