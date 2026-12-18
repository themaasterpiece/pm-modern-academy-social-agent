import { defineConfig } from "vitest/config";

// Integration tests share one Postgres database and one sandbox Graph server, so files run one at a time.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/globalSetup.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://pmma:pmma_dev@localhost:5432/pmma_test",
      REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/1",
      PORT: "3999",
      PUBLIC_BASE_URL: "http://127.0.0.1:3999",
      APP_BASE_URL: "http://127.0.0.1:5173",
      META_MODE: "sandbox",
      META_SANDBOX_URL: "http://127.0.0.1:3999/__sandbox",
      ENCRYPTION_KEY: "1f".repeat(32),
      SESSION_SECRET: "test-session-secret-0123456789abcdef0123456789",
      MEDIA_ROOT: "./storage/test-media",
      ADMIN_EMAIL: "owner@test.local",
      ADMIN_PASSWORD: "Owner!Pass2026",
      DISABLE_REPEATABLE_JOBS: "true",
      LOG_LEVEL: "warn",
      FAL_QUEUE_URL: "http://127.0.0.1:3997",
    },
  },
});
