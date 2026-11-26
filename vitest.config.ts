import { defineConfig } from "vitest/config";

// Unit tests for the pure logic in src/lib. They run in Node: nothing here needs a DOM or Tauri.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
  },
});
