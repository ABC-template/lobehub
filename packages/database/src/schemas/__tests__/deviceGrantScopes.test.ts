// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import { DeviceExecGrantModel } from '../../models/deviceExecGrant';
import {
  agents,
  channelJobs,
  channelMembers,
  channelMessages,
  channels,
  deviceExecGrants,
  users,
  workspaces,
} from '..';

const db = await getTestDB();
const ownerId = 'grant-scope-owner';
const granteeId = 'grant-scope-grantee';
const workspaceId = 'grant-scope-ws';

/** Two Agents in one Channel and a message from the grantee waiting on the first. */
const seed = async () => {
  const [coder, other] = await db
    .insert(agents)
    .values([
      { userId: granteeId, workspaceId },
      { userId: granteeId, workspaceId },
    ])
    .returning();
  const [channel] = await db
    .insert(channels)
    .values({ title: 'Team', userId: ownerId, workspaceId })
    .returning();
  const [person] = await db
    .insert(channelMembers)
    .values({ actorType: 'user', channelId: channel.id, role: 'member', userId: granteeId })
    .returning();
  const [member] = await db
    .insert(channelMembers)
    .values({
      actorType: 'agent',
      agentId: coder.id,
      channelId: channel.id,
      config: { deviceId: 'mac-1', deviceOwnerId: ownerId, workingDirectory: '/repo' },
      name: 'Coder',
    })
    .returning();
  const [message] = await db
    .insert(channelMessages)
    .values({
      channelId: channel.id,
      content: 'build it',
      requestKey: 'request-1',
      routingStatus: 'directed',
      sequence: 1,
      userId: granteeId,
    })
    .returning();
  const [job] = await db
    .insert(channelJobs)
    .values({
      channelId: channel.id,
      memberId: member.id,
      messageId: message.id,
      requesterMemberId: person.id,
    })
    .returning();
  return { channel, coder, job, other };
};

let fixture: Awaited<ReturnType<typeof seed>>;

beforeEach(async () => {
  await db.delete(users);
  await db.insert(users).values([{ id: ownerId }, { id: granteeId }]);
  await db
    .insert(workspaces)
    .values({ id: workspaceId, name: 'WS', primaryOwnerId: ownerId, slug: workspaceId });
  fixture = await seed();
});
afterEach(async () => {
  await db.delete(users);
});

/** Drizzle wraps the driver error; the constraint is named on its cause. */
const violates = async (query: PromiseLike<unknown>, constraint: string) => {
  const error = await Promise.resolve(query).then(
    () => undefined,
    (cause) => cause,
  );
  expect(`${error?.message} ${error?.cause?.message}`).toContain(constraint);
};

describe('device_exec_grants scope', () => {
  const base = { deviceId: 'dev-1', granteeId, grantedBy: ownerId, workspaceId };

  it('reads a grant written without a scope as person-wide', async () => {
    const [row] = await db.insert(deviceExecGrants).values(base).returning();
    expect(row.scope).toBe('user');
    expect(
      (await new DeviceExecGrantModel(db, workspaceId).findActive('dev-1', granteeId))?.id,
    ).toBe(row.id);
  });

  it('never passes a narrower grant off as a person-wide one', async () => {
    const { channel, coder } = fixture;
    await db.insert(deviceExecGrants).values([
      { ...base, scope: 'once' },
      { ...base, operationId: 'op-1', scope: 'operation' },
      { ...base, agentId: coder.id, channelId: channel.id, scope: 'channel' },
      { ...base, agentId: coder.id, scope: 'agent' },
    ]);
    const model = new DeviceExecGrantModel(db, workspaceId);
    expect(await model.findActive('dev-1', granteeId)).toBeUndefined();
    expect(await model.listActive('dev-1')).toEqual([]);
  });

  it('refuses a scope without its target, and a target its scope does not read', async () => {
    const { channel, coder } = fixture;
    const insert = (values: Partial<typeof deviceExecGrants.$inferInsert>) =>
      db.insert(deviceExecGrants).values({ ...base, ...values });
    await violates(insert({ scope: 'agent' }), 'device_exec_grants_agent_scope_check');
    await violates(insert({ agentId: coder.id }), 'device_exec_grants_agent_scope_check');
    await violates(
      insert({ agentId: coder.id, scope: 'channel' }),
      'device_exec_grants_channel_scope_check',
    );
    await violates(
      insert({ agentId: coder.id, channelId: channel.id, scope: 'agent' }),
      'device_exec_grants_channel_scope_check',
    );
    await violates(insert({ scope: 'operation' }), 'device_exec_grants_operation_scope_check');
  });

  it('keeps one open request per run, so two Agents of one person are answered apart', async () => {
    const pending = { ...base, grantedBy: null, status: 'pending' as const };
    await db
      .insert(deviceExecGrants)
      .values([{ ...pending, operationId: 'op-1' }, { ...pending, operationId: 'op-2' }, pending]);
    for (const operationId of ['op-1', null])
      await violates(
        db.insert(deviceExecGrants).values({ ...pending, operationId }),
        'device_exec_grants_pending_run_unique',
      );
  });

  it('drops only the grants that name a deleted Agent', async () => {
    const { coder, other } = fixture;
    await db.insert(deviceExecGrants).values([
      { ...base, note: 'wide' },
      { ...base, agentId: coder.id, note: 'coder', scope: 'agent' },
      { ...base, agentId: other.id, note: 'other', scope: 'agent' },
    ]);
    await db.delete(agents).where(eq(agents.id, coder.id));
    const left = await db.select({ note: deviceExecGrants.note }).from(deviceExecGrants);
    expect(left.map((row) => row.note).sort()).toEqual(['other', 'wide']);
  });
});

describe('device_exec_grants for an Agent run', () => {
  const base = {
    action: 'run' as const,
    deviceId: 'mac-1',
    granteeId,
    workingDirectory: '/repo',
    workspaceId,
  };
  const insert = (values: Partial<typeof deviceExecGrants.$inferInsert>) =>
    db
      .insert(deviceExecGrants)
      .values({ ...base, ...values })
      .returning();

  it('is never read, decided or revoked as a grant to run commands', async () => {
    const model = new DeviceExecGrantModel(db, workspaceId);
    await insert({ grantedBy: ownerId, scope: 'user' });
    const [pending] = await insert({ jobId: fixture.job.id, scope: 'once', status: 'pending' });

    expect(await model.findActive('mac-1', granteeId)).toBeUndefined();
    expect(await model.listOpen('mac-1')).toEqual([]);
    expect(await model.findById(pending.id)).toBeUndefined();
    expect(
      await model.decide({ decidedBy: ownerId, decision: 'approve', id: pending.id }),
    ).toBeUndefined();

    // Granting and revoking exec leaves the run grants as they were.
    const exec = await model.grant({ deviceId: 'mac-1', grantedBy: ownerId, granteeId });
    expect(await model.revokeOpen({ deviceId: 'mac-1', granteeId, revokedBy: ownerId })).toEqual([
      exec.id,
    ]);
    const runs = await db
      .select({ revokedAt: deviceExecGrants.revokedAt, status: deviceExecGrants.status })
      .from(deviceExecGrants)
      .where(eq(deviceExecGrants.action, 'run'));
    expect(runs.map((row) => row.status).sort()).toEqual(['approved', 'pending']);
    expect(runs.every((row) => row.revokedAt === null)).toBe(true);
  });

  it('keeps one open request per waiting job, apart from an exec request', async () => {
    const request = { jobId: fixture.job.id, scope: 'once' as const, status: 'pending' as const };
    await insert(request);
    await violates(insert(request), 'device_exec_grants_pending_run_unique');
    await insert({ action: 'exec', status: 'pending', workingDirectory: null });
  });

  it('refuses a row that is unclear about what it covers', async () => {
    const { coder, job } = fixture;
    await violates(insert({ workingDirectory: null }), 'device_exec_grants_directory_check');
    await violates(insert({ action: 'exec' }), 'device_exec_grants_directory_check');
    await violates(insert({ scope: 'once' }), 'device_exec_grants_job_check');
    await violates(insert({ jobId: job.id, scope: 'user' }), 'device_exec_grants_job_check');
    await violates(
      insert({ operationId: 'op-1', scope: 'operation' }),
      'device_exec_grants_operation_scope_check',
    );
    await insert({ agentId: coder.id, scope: 'agent' });
  });

  it('goes only with the job, Agent or Channel its scope names', async () => {
    const { channel, coder, job } = fixture;
    await insert({ jobId: job.id, scope: 'once' });
    await insert({ agentId: coder.id, channelId: channel.id, scope: 'channel' });
    await insert({ agentId: coder.id, scope: 'agent' });
    await insert({ scope: 'user' });
    const scopes = async () =>
      (await db.select({ scope: deviceExecGrants.scope }).from(deviceExecGrants))
        .map((row) => row.scope)
        .sort();
    await db.delete(channels).where(eq(channels.id, channel.id));
    expect(await scopes()).toEqual(['agent', 'user']);
    await db.delete(agents).where(eq(agents.id, coder.id));
    expect(await scopes()).toEqual(['user']);
  });
});

it('replays the migration over existing rows', async () => {
  await db
    .insert(deviceExecGrants)
    .values({ deviceId: 'dev-1', granteeId, grantedBy: ownerId, workspaceId });
  const file = path.resolve(__dirname, '../../../migrations/0256_device_grant_scopes.sql');
  for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
    await db.execute(sql.raw(statement));
  expect(
    await db
      .select({ action: deviceExecGrants.action, scope: deviceExecGrants.scope })
      .from(deviceExecGrants),
  ).toEqual([{ action: 'exec', scope: 'user' }]);
});
