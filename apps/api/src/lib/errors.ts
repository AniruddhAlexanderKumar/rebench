import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg = "Invalid request") => new ApiError(400, "bad_request", msg);
export const unauthorized = (msg = "Authentication required") =>
  new ApiError(401, "unauthorized", msg);
export const forbidden = (msg = "You do not have permission to perform this action") =>
  new ApiError(403, "forbidden", msg);
export const notFound = (msg = "Not found") => new ApiError(404, "not_found", msg);
export const conflict = (msg: string) => new ApiError(409, "conflict", msg);
export const planLimit = (msg: string) => new ApiError(403, "plan_limit", msg);
export const billingNotConfigured = (msg = "Billing is not configured") =>
  new ApiError(503, "billing_not_configured", msg);

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    res.status(422).json({
      error: {
        code: "validation_error",
        message: "Validation failed",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    });
    return;
  }
  if (err instanceof ApiError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
    return;
  }
  // Postgres unique violations
  const pgErr = err as { code?: string; constraint_name?: string; detail?: string };
  if (pgErr && typeof pgErr === "object" && (pgErr.code === "23505" || pgErr.code === "23514")) {
    res.status(409).json({
      error: { code: "conflict", message: "A record with the same unique value already exists" },
    });
    return;
  }
  console.error("[rebench] unhandled error", err);
  res.status(500).json({ error: { code: "internal_error", message: "Internal server error" } });
}
