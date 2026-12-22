ALTER TABLE "intelligence_admins" DROP COLUMN "mfa_secret";--> statement-breakpoint
ALTER TABLE "intelligence_admins" DROP COLUMN "mfa_pending_secret";--> statement-breakpoint
ALTER TABLE "intelligence_admins" DROP COLUMN "mfa_enabled";--> statement-breakpoint
ALTER TABLE "intelligence_admins" ADD COLUMN "password_reset_token_hash" text;--> statement-breakpoint
ALTER TABLE "intelligence_admins" ADD COLUMN "password_reset_expires_at" timestamp with time zone;--> statement-breakpoint
DELETE FROM "intelligence_sessions" WHERE "scope" = 'mfa_pending';--> statement-breakpoint
ALTER TABLE "intelligence_sessions" DROP COLUMN "scope";
