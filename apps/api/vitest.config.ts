import { defineConfig } from "vitest/config";

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://rebench@127.0.0.1:5433/rebench_test";

export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["./src/tests/globalSetup.ts"],
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: testDatabaseUrl,
      RUN_MIGRATIONS: "false",
      ALLOW_DEV_PLAN_ACTIVATION: "true",
      RAZORPAY_WEBHOOK_SECRET: "test_webhook_secret",
      RAZORPAY_PLAN_ID_PRO: "plan_test_pro",
      RAZORPAY_PLAN_ID_BUSINESS: "plan_test_business",
      OUTBOX_DIR: "/tmp/rebench-test-outbox",
      UPLOAD_DIR: "/tmp/rebench-test-uploads",
      WEB_ORIGIN: "http://localhost:5173",
      APP_URL: "http://localhost:5173",
      COOKIE_SECURE: "false",
      // Dummy test-only credentials for Rebench Intelligence provisioning.
      INTELLIGENCE_ADMIN_EMAIL: "kaniruddh14962@gmail.com",
      INTELLIGENCE_INITIAL_PASSWORD: "intelligence-test-initial-123",
    },
  },
});
