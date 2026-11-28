/// <reference types="vitest/config" />
import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  clearScreen: false,
  // Desktop app: the bundle is loaded from disk, so its size doesn't matter
  build: { chunkSizeWarningLimit: 2500 },
  // Module workers: the diagram's (moveWorker.ts) imports code that loads other chunks
  worker: { format: "es" as const },
  server: {
    // Non-default port to avoid clashing with other local Tauri apps
    port: 1440,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1441 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  // Unit tests. They run in Node: nothing here needs a DOM or Tauri.
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
  },
}));
