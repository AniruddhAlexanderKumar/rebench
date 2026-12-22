import { Router, type Request, type Response } from "express";
import { desc, eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { notifications } from "../db/schema.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { pagination } from "../middleware/validate.js";

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get("/", requirePermission("ticket:read"), async (req: Request, res: Response) => {
  const { limit, offset } = pagination(req);
  const rows = await getDb()
    .select()
    .from(notifications)
    .where(eq(notifications.organisationId, req.auth!.organisationId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
    .offset(offset);
  res.json({ notifications: rows });
});
