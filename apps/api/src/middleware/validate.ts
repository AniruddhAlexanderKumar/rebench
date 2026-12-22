import type { NextFunction, Request, Response } from "express";
import type { ZodTypeAny, z } from "zod";

/** Validate req.body against a Zod schema; parsed value replaces req.body. */
export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) return next(result.error);
    req.body = result.data as z.infer<T>;
    next();
  };
}

export function pagination(req: Request): { limit: number; offset: number; page: number } {
  const page = Math.max(1, Number(req.query.page ?? 1) || 1);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
  return { limit, offset: (page - 1) * limit, page };
}
