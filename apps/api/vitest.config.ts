import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Applies migrations to the test database (borrowbox_test) once before the run.
    globalSetup: ["./test/global-setup.ts"],
    // Test files share one database, so run them one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
