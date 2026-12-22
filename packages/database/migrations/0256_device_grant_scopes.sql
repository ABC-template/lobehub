DROP INDEX IF EXISTS "device_exec_grants_pending_unique";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ALTER COLUMN "member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD COLUMN IF NOT EXISTS "grantee_id" text;--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD COLUMN IF NOT EXISTS "agent_id" text;--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD COLUMN IF NOT EXISTS "scope" text DEFAULT 'channel' NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD COLUMN IF NOT EXISTS "job_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD COLUMN IF NOT EXISTS "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "scope" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "agent_id" text;--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "channel_id" text;--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD COLUMN IF NOT EXISTS "operation_id" text;--> statement-breakpoint
ALTER TABLE "channel_member_grants" DROP CONSTRAINT IF EXISTS "channel_member_grants_grantee_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD CONSTRAINT "channel_member_grants_grantee_id_users_id_fk" FOREIGN KEY ("grantee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_member_grants" DROP CONSTRAINT IF EXISTS "channel_member_grants_agent_id_agents_id_fk";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD CONSTRAINT "channel_member_grants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_member_grants" DROP CONSTRAINT IF EXISTS "channel_member_grants_job_id_channel_jobs_id_fk";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD CONSTRAINT "channel_member_grants_job_id_channel_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."channel_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_agent_id_agents_id_fk";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_channel_id_channels_id_fk";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_member_grants_grantee_device_idx" ON "channel_member_grants" USING btree ("grantee_id","device_id") WHERE "channel_member_grants"."grantee_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_member_grants_pending_grantee_unique" ON "channel_member_grants" USING btree ("channel_id","agent_id","grantee_id","device_id",md5("working_directory")) WHERE "channel_member_grants"."grantee_id" IS NOT NULL AND "channel_member_grants"."status" = 'pending';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_member_grants_agent_id_idx" ON "channel_member_grants" USING btree ("agent_id") WHERE "channel_member_grants"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_member_grants_job_id_idx" ON "channel_member_grants" USING btree ("job_id") WHERE "channel_member_grants"."job_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "device_exec_grants_pending_run_unique" ON "device_exec_grants" USING btree ("workspace_id","device_id","grantee_id",coalesce("operation_id", '')) WHERE "device_exec_grants"."status" = 'pending' AND "device_exec_grants"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_exec_grants_agent_id_idx" ON "device_exec_grants" USING btree ("agent_id") WHERE "device_exec_grants"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_exec_grants_channel_id_idx" ON "device_exec_grants" USING btree ("channel_id") WHERE "device_exec_grants"."channel_id" is not null;--> statement-breakpoint
ALTER TABLE "channel_member_grants" DROP CONSTRAINT IF EXISTS "channel_member_grants_member_check";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD CONSTRAINT "channel_member_grants_member_check" CHECK (("channel_member_grants"."member_id" IS NULL) = ("channel_member_grants"."grantee_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "channel_member_grants" DROP CONSTRAINT IF EXISTS "channel_member_grants_agent_check";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD CONSTRAINT "channel_member_grants_agent_check" CHECK (("channel_member_grants"."agent_id" IS NOT NULL) = ("channel_member_grants"."grantee_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "channel_member_grants" DROP CONSTRAINT IF EXISTS "channel_member_grants_everyone_scope_check";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD CONSTRAINT "channel_member_grants_everyone_scope_check" CHECK ("channel_member_grants"."grantee_id" IS NOT NULL OR "channel_member_grants"."scope" = 'channel');--> statement-breakpoint
ALTER TABLE "channel_member_grants" DROP CONSTRAINT IF EXISTS "channel_member_grants_once_scope_check";--> statement-breakpoint
ALTER TABLE "channel_member_grants" ADD CONSTRAINT "channel_member_grants_once_scope_check" CHECK (("channel_member_grants"."scope" = 'once') = ("channel_member_grants"."job_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_agent_scope_check";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_agent_scope_check" CHECK (("device_exec_grants"."scope" IN ('agent', 'channel')) = ("device_exec_grants"."agent_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_channel_scope_check";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_channel_scope_check" CHECK (("device_exec_grants"."scope" = 'channel') = ("device_exec_grants"."channel_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "device_exec_grants" DROP CONSTRAINT IF EXISTS "device_exec_grants_operation_scope_check";--> statement-breakpoint
ALTER TABLE "device_exec_grants" ADD CONSTRAINT "device_exec_grants_operation_scope_check" CHECK ("device_exec_grants"."scope" <> 'operation' OR "device_exec_grants"."operation_id" IS NOT NULL);--> statement-breakpoint
COMMENT ON COLUMN "channel_member_grants"."grantee_id" IS 'Person the grant covers. NULL = everyone in the channel, through member_id; set = only this person, and member_id is NULL.';--> statement-breakpoint
COMMENT ON COLUMN "channel_member_grants"."scope" IS 'How far a grantee_id grant reaches: once (job_id) | channel (agent_id in channel_id) | agent (agent_id in any channel) | user (any agent). Always channel when it covers everyone.';--> statement-breakpoint
COMMENT ON COLUMN "device_exec_grants"."scope" IS 'How far the approval reaches for grantee_id: once (spent when last_used_at is set) | operation (operation_id) | channel (agent_id in channel_id) | agent (agent_id anywhere) | user (everything; grants from before scopes).';
