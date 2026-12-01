import path from "node:path";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";
import vinext from "vinext";

export default defineConfig(({ command, mode }) => {
  const uploadSourceMaps = command === "build" && Boolean(process.env.SENTRY_AUTH_TOKEN);
  return {
    plugins: mode === "test" ? [] : [
      vinext(),
      tailwindcss(),
      nitro({
        preset: process.env.VERCEL ? "vercel" : "node-server",
        // Keep the native Fetch Response shared by Vinext, H3 and route handlers.
        features: { fastResponse: false },
        output: process.env.VERCEL
          ? { dir: path.resolve(import.meta.dirname, "../../.vercel/output") }
          : undefined,
        vercel: { functions: { regions: ["dub1"] } },
      }),
      uploadSourceMaps && sentryVitePlugin({
        org: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        authToken: process.env.SENTRY_AUTH_TOKEN,
        silent: true,
        telemetry: false,
        sourcemaps: { filesToDeleteAfterUpload: "**/*.map" },
      }),
    ],
    build: uploadSourceMaps ? { sourcemap: "hidden" } : undefined,
    resolve: {
      alias: [
        { find: "@/db", replacement: path.resolve(import.meta.dirname, "../../src/db") },
        { find: "@", replacement: path.resolve(import.meta.dirname, "src") },
      ],
    },
    oxc: {
      jsx: {
        runtime: "automatic",
        importSource: "react",
      },
    },
    test: {
      // Pure logic tests default to the `node` environment: jsdom construction was
      // the dominant cost (≈120 s of a ≈220 s run for 242 files). Files that need
      // DOM APIs opt in with `// @vitest-environment jsdom` at the top.
      environment: "node",
      globals: true,
      fileParallelism: false,
      maxConcurrency: 1,
      include: [
        "src/**/*.test.ts",
        "src/**/*.test.tsx",
        "src/**/*.spec.ts",
        "src/**/*.spec.tsx",
        "apps/**/*.test.ts",
        "apps/**/*.test.tsx",
        "apps/**/*.spec.ts",
        "apps/**/*.spec.tsx",
      ],
      exclude: [
        "**/node_modules/**",
        "**/.next/**",
        "**/dist/**",
        "**/coverage/**",
        "**/convex/_generated/**",
        "**/*.generated.*",
        "**/*.gen.*",
        "**/*.d.ts",
        "**/*.config.*",
        "**/vitest.config.ts",
        // Server transport tests run under node --test via server:test
        // (package convention, like packages/application and packages/data-access).
        "apps/server/test/**",
        "src/components/layout/shell-signals.test.tsx",
        "src/components/layout/top-bar.test.tsx",
        "src/components/review/session-heatmap.test.tsx",
        "src/components/tasks/task-kanban-card.test.ts",
        "src/components/tasks/task-reminder-panel.test.tsx",
        "src/components/tasks/task-saved-views-panel.test.ts",
        "src/components/today/today-task-card.test.ts",
        "src/lib/services/task-service.test.ts",
        "src/lib/services/task-service-archive.test.ts",
      ],
      coverage: {
        provider: "v8",
        reporter: ["text", "lcov", "json"],
        reportsDirectory: "coverage",
        exclude: [
          "**/node_modules/**",
          "**/.next/**",
          "**/dist/**",
          "**/coverage/**",
          "**/convex/_generated/**",
          "**/*.generated.*",
          "**/*.gen.*",
          "**/*.d.ts",
          "**/*.config.*",
          "**/tests/**",
          "**/*.test.*",
          "**/*.spec.*",
        ],
      },
      alias: {
        "@/db": path.resolve(import.meta.dirname, "..", "..", "src", "db"),
        "@": path.resolve(import.meta.dirname, "src"),
        "node:test": path.resolve(import.meta.dirname, "src/test-support/vitest-node-test.ts"),
        "server-only": path.resolve(import.meta.dirname, "src/test-support/server-only.ts"),
      },
    },
  };
});
