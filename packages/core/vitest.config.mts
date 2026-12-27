import { defineConfig } from "vitest/config";

/** CI builds the app on the same machine meanwhile (scripts/ci-run.sh), so a slow test isn't a hung one. */
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
