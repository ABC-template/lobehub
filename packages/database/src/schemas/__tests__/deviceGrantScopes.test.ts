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
  deviceRunGrants,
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
  return { channel, coder, job, member, other };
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

describe('device_run_grants', () => {
  const base = {
    deviceId: 'mac-1',
    deviceOwnerId: ownerId,
    granteeId,
    workingDirectory: '/repo',
    workspaceId,
  };

  it('shares one open request per person and environment, even for a very long path', async () => {
    const { job, member } = fixture;
    const request = { ...base, jobId: job.id, scope: 'once' as const, sourceMemberId: member.id };
    const [row] = await db.insert(deviceRunGrants).values(request).returning();
    expect(row.status).toBe('pending');
    await violates(db.insert(deviceRunGrants).values(request), 'device_run_grants_pending_unique');
    // Another directory is another question, whatever the length of its path.
    await db.insert(deviceRunGrants).values({
      ...request,
      workingDirectory: `/${Array.from({ length: 4000 }, (_, i) => i.toString(36)).join('')}`,
    });
  });

  it('refuses a scope without its target, and a target its scope does not read', async () => {
    const { channel, coder, job } = fixture;
    const insert = (values: Pick<typeof deviceRunGrants.$inferInsert, 'scope'> & object) =>
      db.insert(deviceRunGrants).values({ ...base, ...values });
    await violates(insert({ scope: 'once' }), 'device_run_grants_once_scope_check');
    await violates(insert({ scope: 'agent' }), 'device_run_grants_agent_scope_check');
    await violates(
      insert({ jobId: job.id, scope: 'user' } as never),
      'device_run_grants_once_scope_check',
    );
    await insert({ scope: 'user' });
    await insert({ agentId: coder.id, scope: 'agent' } as never);
    await insert({ agentId: coder.id, channelId: channel.id, scope: 'channel' } as never);
  });

  it('keeps a widened grant when the Channel it was asked in goes, and drops the ones naming it', async () => {
    const { channel, coder, job, member } = fixture;
    const from = { ...base, sourceMemberId: member.id, status: 'approved' as const };
    await db.insert(deviceRunGrants).values([
      { ...from, jobId: job.id, scope: 'once' },
      { ...from, agentId: coder.id, channelId: channel.id, scope: 'channel' },
      { ...from, agentId: coder.id, scope: 'agent' },
      { ...from, scope: 'user' },
    ]);
    await db.delete(channels).where(eq(channels.id, channel.id));
    const left = await db
      .select({ scope: deviceRunGrants.scope, source: deviceRunGrants.sourceMemberId })
      .from(deviceRunGrants);
    expect(left.sort((a, b) => a.scope.localeCompare(b.scope))).toEqual([
      { scope: 'agent', source: null },
      { scope: 'user', source: null },
    ]);
  });
});

it('replays the migration over existing rows', async () => {
  await db
    .insert(deviceExecGrants)
    .values({ deviceId: 'dev-1', granteeId, grantedBy: ownerId, workspaceId });
  const file = path.resolve(__dirname, '../../../migrations/0256_device_grant_scopes.sql');
  for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
    await db.execute(sql.raw(statement));
  expect(await db.select({ scope: deviceExecGrants.scope }).from(deviceExecGrants)).toEqual([
    { scope: 'user' },
  ]);
});
