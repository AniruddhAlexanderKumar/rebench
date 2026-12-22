import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required (e.g. postgresql://user:pass@localhost:5432/rebench)"),
  /**
   * Direct (unpooled) Neon connection string, used for migrations.
   * The app itself uses the pooled DATABASE_URL. Optional — migrations fall
   * back to DATABASE_URL when unset (e.g. local Docker Postgres).
   */
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  RUN_MIGRATIONS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  WEB_ORIGIN: z.string().default("http://localhost:5173"),
  APP_URL: z.string().default("http://localhost:5173"),
  SESSION_COOKIE_NAME: z.string().default("rebench_session"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  UPLOAD_DIR: z.string().default("./uploads"),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_BASE_URL: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().default("Rebench <no-reply@rebench.example>"),
  OUTBOX_DIR: z.string().default("./outbox"),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_PLAN_ID_PRO: z.string().optional(),
  RAZORPAY_PLAN_ID_BUSINESS: z.string().optional(),
  ALLOW_DEV_PLAN_ACTIVATION: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /**
   * Rebench Intelligence (private platform-admin area). The single authorised
   * administrator is provisioned on first use from INTELLIGENCE_INITIAL_PASSWORD
   * (deployment secret — never commit a real value) and forced to change it
   * plus enrol TOTP 2FA on first login.
   */
  INTELLIGENCE_ADMIN_EMAIL: z.string().trim().email().default("kaniruddh14962@gmail.com"),
  INTELLIGENCE_INITIAL_PASSWORD: z.string().min(8).optional(),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(overrides?: Partial<Record<string, string>>): Env {
  if (cached && !overrides) return cached;
  const parsed = envSchema.parse({ ...process.env, ...overrides });
  if (!overrides) cached = parsed;
  return parsed;
}

export function resetEnvCache(): void {
  cached = null;
}

export function razorpayConfigured(env: Env): boolean {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}
