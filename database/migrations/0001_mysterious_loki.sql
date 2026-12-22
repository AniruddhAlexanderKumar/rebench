CREATE TABLE "intelligence_admins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"mfa_secret" text,
	"mfa_pending_secret" text,
	"mfa_enabled" boolean DEFAULT false NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intelligence_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" uuid,
	"action" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intelligence_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"scope" text DEFAULT 'full' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "analytics_opt_in" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "analytics_opted_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "analytics_opted_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "intelligence_audit_logs" ADD CONSTRAINT "intelligence_audit_logs_admin_id_intelligence_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."intelligence_admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligence_sessions" ADD CONSTRAINT "intelligence_sessions_admin_id_intelligence_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."intelligence_admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "intelligence_admins_email_unique" ON "intelligence_admins" USING btree ("email");--> statement-breakpoint
CREATE INDEX "intelligence_audit_created_idx" ON "intelligence_audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "intelligence_sessions_token_hash_unique" ON "intelligence_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "intelligence_sessions_admin_idx" ON "intelligence_sessions" USING btree ("admin_id");