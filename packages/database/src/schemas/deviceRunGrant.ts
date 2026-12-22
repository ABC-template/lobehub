import type { DeviceGrantScope, DeviceRunGrantStatus } from '@lobechat/types';
import { isNotNull, isNull, sql } from 'drizzle-orm';
import { check, index, pgTable, text, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';

import { timestamps, timestamptz } from './_helpers';
import { agents } from './agent';
import { channelJobs, channelMembers, channels } from './channel';
import { users } from './user';
import { workspaces } from './workspace';

/**
 * A device owner letting one person have an Agent run on their private device,
 * in one directory. `channel_member_grants` stays the approval that covers
 * everyone in a Channel; a row here is narrower and names who asked, so the
 * owner can answer one person without opening the device to the whole Channel.
 *
 * `scope` is the reach (`DeviceGrantScope`) and decides which target columns
 * are set: `job_id` for `once`, `agent_id` for `agent`, both `agent_id` and
 * `channel_id` for `channel`, none for `user`. `operation` is not used here:
 * the approval happens before the run has an operation, and a job is one run.
 *
 * A request starts `pending` at the narrowest scope, bound to the job waiting
 * on it; approving may widen it. The device, its owner and the exact directory
 * are part of the grant, so it never carries over to another environment.
 */
export const deviceRunGrants = pgTable(
  'device_run_grants',
  {
    id: uuid('id').defaultRandom().primaryKey().notNull(),

    workspaceId: text('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    /** Who the device belongs to, and so who approves, rejects or revokes. */
    deviceOwnerId: text('device_owner_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    /** The person whose requests the grant covers. */
    granteeId: text('grantee_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),

    /** The client-visible device id (`devices.device_id`). */
    deviceId: varchar('device_id', { length: 64 }).notNull(),
    /** Canonical path, so `/repo` and `/repo/` bind to the same grant. */
    workingDirectory: text('working_directory').notNull(),

    status: text('status').$type<DeviceRunGrantStatus>().default('pending').notNull(),
    scope: text('scope').$type<DeviceGrantScope>().notNull(),
    /** Set only for `agent` and `channel` scope. */
    agentId: text('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    /** Set only for `channel` scope. */
    channelId: text('channel_id').references(() => channels.id, { onDelete: 'cascade' }),
    /** Set only for `once` scope: the job waiting on the answer. */
    jobId: uuid('job_id').references(() => channelJobs.id, { onDelete: 'cascade' }),

    /** The Agent member the request came through; where it was asked, not what it covers. */
    sourceMemberId: uuid('source_member_id').references(() => channelMembers.id, {
      onDelete: 'set null',
    }),

    /** NULL = no end date. */
    expiresAt: timestamptz('expires_at'),
    decidedAt: timestamptz('decided_at'),
    revokedAt: timestamptz('revoked_at'),
    lastUsedAt: timestamptz('last_used_at'),

    ...timestamps,
  },
  (t) => [
    index('device_run_grants_lookup_idx').on(t.deviceId, t.granteeId).where(isNull(t.revokedAt)),
    index('device_run_grants_owner_status_idx').on(t.deviceOwnerId, t.status),
    // One open request per person, Agent member and environment: several messages waiting on the
    // same answer share it. The directory is hashed since a path can outgrow an index entry.
    uniqueIndex('device_run_grants_pending_unique')
      .on(t.sourceMemberId, t.granteeId, t.deviceId, sql`md5(${t.workingDirectory})`)
      .where(sql`${t.status} = 'pending' AND ${t.revokedAt} IS NULL`),
    // Reverse lookups for the cascades.
    index('device_run_grants_workspace_id_idx').on(t.workspaceId),
    index('device_run_grants_grantee_id_idx').on(t.granteeId),
    index('device_run_grants_agent_id_idx').on(t.agentId).where(isNotNull(t.agentId)),
    index('device_run_grants_channel_id_idx').on(t.channelId).where(isNotNull(t.channelId)),
    index('device_run_grants_job_id_idx').on(t.jobId).where(isNotNull(t.jobId)),
    index('device_run_grants_source_member_id_idx')
      .on(t.sourceMemberId)
      .where(isNotNull(t.sourceMemberId)),
    // A target is set exactly when the scope reads it. A missing one would widen the grant; a
    // spare one would delete a wide grant along with an Agent, Channel or job it does not name.
    check(
      'device_run_grants_agent_scope_check',
      sql`(${t.scope} IN ('agent', 'channel')) = (${t.agentId} IS NOT NULL)`,
    ),
    check(
      'device_run_grants_channel_scope_check',
      sql`(${t.scope} = 'channel') = (${t.channelId} IS NOT NULL)`,
    ),
    check(
      'device_run_grants_once_scope_check',
      sql`(${t.scope} = 'once') = (${t.jobId} IS NOT NULL)`,
    ),
  ],
);

export type DeviceRunGrantItem = typeof deviceRunGrants.$inferSelect;
export type NewDeviceRunGrant = typeof deviceRunGrants.$inferInsert;
