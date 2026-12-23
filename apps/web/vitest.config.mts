import { defineConfig } from "vitest/config";

/** The app's own `@/…` imports (tsconfig `paths`), so a test can load any file of it. */
export default defineConfig({ resolve: { alias: [{ find: /^@\//, replacement: `${import.meta.dirname}/` }] } });
