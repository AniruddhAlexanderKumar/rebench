import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { sql } from "drizzle-orm";
import { getDb } from "./db/client.js";
import { getEnv } from "./env.js";
import { errorHandler, notFound } from "./lib/errors.js";
import { metricsMiddleware } from "./lib/metrics.js";
import { authRouter } from "./routes/auth.js";
import { billingRouter, handleRazorpayWebhook } from "./routes/billing.js";
import { customersRouter, devicesRouter } from "./routes/customers.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { employeesRouter } from "./routes/employees.js";
import { inventoryRouter } from "./routes/inventory.js";
import { intelligenceRouter } from "./routes/intelligence.js";
import { invoicesRouter, paymentsRouter } from "./routes/invoices.js";
import { notificationsRouter } from "./routes/notifications.js";
import { organisationRouter } from "./routes/organisation.js";
import { publicRouter } from "./routes/public.js";
import { quotesRouter } from "./routes/quotes.js";
import { ticketsRouter } from "./routes/tickets.js";

export function createApp(): Express {
  const env = getEnv();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(helmet());
  const allowedOrigins = env.WEB_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean);
  app.use(
    cors({
      origin(origin, cb) {
        // "*" is a deliberate dev/demo wildcard; production must list explicit origins.
        if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin)) return cb(null, true);
        return cb(new Error(`Origin ${origin} is not allowed`));
      },
      credentials: true,
    }),
  );

  // Razorpay webhook needs the raw body for HMAC verification — mount BEFORE json parsing.
  app.post(
    "/api/billing/webhook",
    express.raw({ type: "application/json", limit: "1mb" }),
    handleRazorpayWebhook,
  );

  app.use(express.json({ limit: "2mb" }));
  app.use(metricsMiddleware);

  const recoveryLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: env.NODE_ENV === "test" ? 10000 : 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "rate_limited", message: "Too many recovery attempts. Try again later." } },
  });
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: env.NODE_ENV === "test" ? 10000 : 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "rate_limited", message: "Too many authentication attempts. Try again later." } },
  });
  app.use("/api/auth/login", authLimiter);
  app.use("/api/auth/register", authLimiter);
  app.use("/api/auth/forgot-password", authLimiter);
  app.use("/api/auth/reset-password", authLimiter);
  app.use("/api/auth/recover-password", recoveryLimiter);
  app.use("/api/auth/invite-info", authLimiter);
  app.use("/api/auth/accept-invite", authLimiter);
  app.use("/api/auth/recovery-codes/regenerate", authLimiter);

  app.get("/api/health", async (_req: Request, res: Response) => {
    try {
      await getDb().execute(sql`SELECT 1`);
      res.json({ ok: true, service: "rebench-api", database: "up" });
    } catch {
      res.status(503).json({ ok: false, service: "rebench-api", database: "down" });
    }
  });

  app.use("/api/auth", authRouter);
  app.use("/api/customers", customersRouter);
  app.use("/api/devices", devicesRouter);
  app.use("/api/tickets", ticketsRouter);
  app.use("/api/inventory", inventoryRouter);
  app.use("/api/quotations", quotesRouter);
  app.use("/api/invoices", invoicesRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/billing", billingRouter);
  app.use("/api/employees", employeesRouter);
  app.use("/api/organisation", organisationRouter);
  app.use("/api/public", publicRouter);
  app.use("/api/notifications", notificationsRouter);
  // Private platform-admin area — separate auth, never accessible to tenant users.
  app.use("/api/intelligence", intelligenceRouter);

  app.use("/api", (_req, _res, next) => next(notFound("API route not found")));
  app.use(errorHandler);
  return app;
}
