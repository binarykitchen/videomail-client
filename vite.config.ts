/// <reference types="vitest/config" />

// Configure Vitest (https://vitest.dev/config/)

import { defineConfig } from "vite";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts?(x)"],
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/__tests__/setup.ts"],
    // Reuse jsdom per worker while preserving test-file isolation.
    pool: "vmThreads",
    /*
     * npm run test:coverage shows which code the tests reach 🔬 A good place to
     * start is the recorder's capture, connection, media and stream writer code,
     * which only gets tested through the Recorder class.
     */
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/__tests__/**", "src/stories/**", "src/types/**"],
      reporter: ["text-summary", "html"],
    },
  },
});
