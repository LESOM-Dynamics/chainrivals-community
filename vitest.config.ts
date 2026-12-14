import path from "path";
import { existsSync } from "fs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: {
      // Same rule as next.config.mjs: Cloud's edition hooks when src/ee exists, else Community's.
      "@edition": path.resolve(__dirname, existsSync(path.resolve(__dirname, "./src/ee/edition-hooks")) ? "./src/ee/edition-hooks" : "./src/lib/edition-hooks"),
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
