CREATE TABLE IF NOT EXISTS "device_run_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"device_owner_id" text NOT NULL,
	"grantee_id" text NOT NULL,
	"device_id" varchar(64) NOT NULL,
	"working_directory" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"scope" text NOT NULL,
	"agent_id" text,
	"channel_id" text,
	"job_id" uuid,
	"source_member_id" uuid,
	"expires_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"accessed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_run_grants_agent_scope_check" CHECK (("device_run_grants"."scope" IN ('agent', 'channel')) = ("device_run_grants"."agent_id" IS NOT NULL)),
	CONSTRAINT "device_run_grants_channel_scope_check" CHECK (("device_run_grants"."scope" = 'channel') = ("device_run_grants"."channel_id" IS NOT NULL)),
	CONSTRAINT "device_run_grants_once_scope_check" CHECK (("device_run_grants"."scope" = 'once') = ("device_run_grants"."job_id" IS NOT NULL))
);
--> statement-breakpoint
DROP INDEX IF EXISTS "device_exec_grants_pending_unique";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "scope" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "agent_id" text;--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "channel_id" text;--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "operation_id" text;--> statement-breakpoint
ALTER TABLE "device_run_grants" DROP CONSTRAINT IF EXISTS "device_run_grants_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "device_run_grants" ADD CONSTRAINT "device_run_grants_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_run_grants" DROP CONSTRAINT IF EXISTS "device_run_grants_device_owner_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "device_run_grants" ADD CONSTRAINT "device_run_grants_device_owner_id_users_id_fk" FOREIGN KEY ("device_owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_run_grants" DROP CONSTRAINT IF EXISTS "device_run_grants_grantee_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "device_run_grants" ADD CONSTRAINT "device_run_grants_grantee_id_users_id_fk" FOREIGN KEY ("grantee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_run_grants" DROP CONSTRAINT IF EXISTS "device_run_grants_agent_id_agents_id_fk";--> statement-breakpoint
ALTER TABLE "device_run_grants" ADD CONSTRAINT "device_run_grants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_run_grants" DROP CONSTRAINT IF EXISTS "device_run_grants_channel_id_channels_id_fk";--> statement-breakpoint
ALTER TABLE "device_run_grants" ADD CONSTRAINT "device_run_grants_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_run_grants" DROP CONSTRAINT IF EXISTS "device_run_grants_job_id_channel_jobs_id_fk";--> statement-breakpoint
ALTER TABLE "device_run_grants" ADD CONSTRAINT "device_run_grants_job_id_channel_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."channel_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_run_grants" DROP CONSTRAINT IF EXISTS "device_run_grants_source_member_id_channel_members_id_fk";--> statement-breakpoint
ALTER TABLE "device_run_grants" ADD CONSTRAINT "device_run_grants_source_member_id_channel_members_id_fk" FOREIGN KEY ("source_member_id") REFERENCES "public"."channel_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_lookup_idx" ON "device_run_grants" USING btree ("device_id","grantee_id") WHERE "device_run_grants"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_owner_status_idx" ON "device_run_grants" USING btree ("device_owner_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "device_run_grants_pending_unique" ON "device_run_grants" USING btree ("source_member_id","grantee_id","device_id",md5("working_directory")) WHERE "device_run_grants"."status" = 'pending' AND "device_run_grants"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_workspace_id_idx" ON "device_run_grants" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_grantee_id_idx" ON "device_run_grants" USING btree ("grantee_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_agent_id_idx" ON "device_run_grants" USING btree ("agent_id") WHERE "device_run_grants"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_channel_id_idx" ON "device_run_grants" USING btree ("channel_id") WHERE "device_run_grants"."channel_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_job_id_idx" ON "device_run_grants" USING btree ("job_id") WHERE "device_run_grants"."job_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_run_grants_source_member_id_idx" ON "device_run_grants" USING btree ("source_member_id") WHERE "device_run_grants"."source_member_id" is not null;--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_agent_id_agents_id_fk";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_channel_id_channels_id_fk";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "device_exec_grants_pending_run_unique" ON "device_exec_grants" USING btree ("workspace_id","device_id","grantee_id",coalesce("operation_id", '')) WHERE "device_exec_grants"."status" = 'pending' AND "device_exec_grants"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_exec_grants_agent_id_idx" ON "device_exec_grants" USING btree ("agent_id") WHERE "device_exec_grants"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_exec_grants_channel_id_idx" ON "device_exec_grants" USING btree ("channel_id") WHERE "device_exec_grants"."channel_id" is not null;--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_agent_scope_check";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_agent_scope_check" CHECK (("device_exec_grants"."scope" IN ('agent', 'channel')) = ("device_exec_grants"."agent_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_channel_scope_check";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_channel_scope_check" CHECK (("device_exec_grants"."scope" = 'channel') = ("device_exec_grants"."channel_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_operation_scope_check";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_operation_scope_check" CHECK ("device_exec_grants"."scope" <> 'operation' OR "device_exec_grants"."operation_id" IS NOT NULL);--> statement-breakpoint
COMMENT ON TABLE "device_run_grants" IS 'One person allowed to have an Agent run on a private device, in one directory. Narrower than channel_member_grants, which covers everyone in a Channel.';--> statement-breakpoint
COMMENT ON COLUMN "device_run_grants"."scope" IS 'How far the approval reaches for grantee_id: once (job_id) | channel (agent_id in channel_id) | agent (agent_id anywhere) | user (everything).';--> statement-breakpoint
COMMENT ON COLUMN "device_exec_grants"."scope" IS 'How far the approval reaches for grantee_id: once (spent when last_used_at is set) | operation (operation_id) | channel (agent_id in channel_id) | agent (agent_id anywhere) | user (everything; grants from before scopes).';
