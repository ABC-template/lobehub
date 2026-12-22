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
  channelMemberGrants,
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
  return { channel, coder, job, member, other, person };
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

describe('channel_member_grants for one person', () => {
  const environment = { deviceId: 'mac-1', deviceOwnerId: ownerId, workingDirectory: '/repo' };
  /** The approval that covers everyone, as code from before scopes writes it. */
  const everyone = () => ({
    ...environment,
    channelId: fixture.channel.id,
    memberId: fixture.member.id,
    requestedByMemberId: fixture.person.id,
  });
  const personal = () => ({
    ...environment,
    agentId: fixture.coder.id,
    channelId: fixture.channel.id,
    granteeId,
    requestedByMemberId: fixture.person.id,
  });

  it('stays out of the way of code that looks a member up by its one row', async () => {
    const { job, member } = fixture;
    // Approved for one person, in every scope, before anyone approved the channel.
    await db.insert(channelMemberGrants).values([
      { ...personal(), jobId: job.id, scope: 'once', status: 'approved' },
      { ...personal(), scope: 'channel', status: 'approved' },
      { ...personal(), scope: 'agent', status: 'approved' },
      { ...personal(), scope: 'user', status: 'approved' },
    ]);
    const ofMember = () =>
      db.select().from(channelMemberGrants).where(eq(channelMemberGrants.memberId, member.id));
    // The claim check: nothing approved for everyone, so it still waits for the owner.
    expect(await ofMember()).toEqual([]);

    // The claim's own request, which names the unique index on `member_id`.
    const request = () =>
      db
        .insert(channelMemberGrants)
        .values(everyone())
        .onConflictDoNothing({ target: channelMemberGrants.memberId })
        .returning();
    expect(await request()).toEqual([
      expect.objectContaining({ granteeId: null, scope: 'channel', status: 'pending' }),
    ]);
    expect(await request()).toEqual([]);

    // The member list joins grants by member and must not repeat the member.
    const members = await db
      .select({ id: channelMembers.id, status: channelMemberGrants.status })
      .from(channelMembers)
      .leftJoin(channelMemberGrants, eq(channelMemberGrants.memberId, channelMembers.id))
      .where(eq(channelMembers.id, member.id));
    expect(members).toEqual([{ id: member.id, status: 'pending' }]);
  });

  it('shares one open request per person, Agent and environment, even for a very long path', async () => {
    const request = { ...personal(), jobId: fixture.job.id, scope: 'once' as const };
    await db.insert(channelMemberGrants).values(request);
    await violates(
      db.insert(channelMemberGrants).values(request),
      'channel_member_grants_pending_grantee_unique',
    );
    await db.insert(channelMemberGrants).values([
      { ...request, agentId: fixture.other.id },
      {
        ...request,
        workingDirectory: `/${Array.from({ length: 4000 }, (_, i) => i.toString(36)).join('')}`,
      },
    ]);
  });

  it('refuses a row that is unclear about whom or what it covers', async () => {
    const insert = (values: typeof channelMemberGrants.$inferInsert) =>
      db.insert(channelMemberGrants).values(values);
    await violates(
      insert({ ...personal(), memberId: fixture.member.id }),
      'channel_member_grants_member_check',
    );
    await violates(insert({ ...personal(), agentId: null }), 'channel_member_grants_agent_check');
    await violates(
      insert({ ...personal(), scope: 'once' }),
      'channel_member_grants_once_scope_check',
    );
    await violates(
      insert({ ...personal(), jobId: fixture.job.id, scope: 'user' }),
      'channel_member_grants_once_scope_check',
    );
    await violates(
      insert({ ...everyone(), scope: 'user' }),
      'channel_member_grants_everyone_scope_check',
    );
  });

  it('goes with the job, Agent or Channel it was asked through', async () => {
    const { channel, coder, job, other } = fixture;
    await db.insert(channelMemberGrants).values([
      { ...personal(), jobId: job.id, scope: 'once' },
      { ...personal(), scope: 'agent', status: 'approved' },
      { ...personal(), agentId: other.id, scope: 'user', status: 'approved' },
    ]);
    const scopes = async () =>
      (await db.select({ scope: channelMemberGrants.scope }).from(channelMemberGrants))
        .map((row) => row.scope)
        .sort();
    await db.delete(channelJobs).where(eq(channelJobs.id, job.id));
    expect(await scopes()).toEqual(['agent', 'user']);
    await db.delete(agents).where(eq(agents.id, coder.id));
    expect(await scopes()).toEqual(['user']);
    await db.delete(channels).where(eq(channels.id, channel.id));
    expect(await scopes()).toEqual([]);
  });
});

it('replays the migration over existing rows', async () => {
  const { channel, member, person } = fixture;
  await db
    .insert(deviceExecGrants)
    .values({ deviceId: 'dev-1', granteeId, grantedBy: ownerId, workspaceId });
  await db.insert(channelMemberGrants).values({
    channelId: channel.id,
    deviceId: 'mac-1',
    deviceOwnerId: ownerId,
    memberId: member.id,
    requestedByMemberId: person.id,
    workingDirectory: '/repo',
  });
  const file = path.resolve(__dirname, '../../../migrations/0256_device_grant_scopes.sql');
  for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
    await db.execute(sql.raw(statement));
  expect(await db.select({ scope: deviceExecGrants.scope }).from(deviceExecGrants)).toEqual([
    { scope: 'user' },
  ]);
  expect(
    await db
      .select({ granteeId: channelMemberGrants.granteeId, scope: channelMemberGrants.scope })
      .from(channelMemberGrants),
  ).toEqual([{ granteeId: null, scope: 'channel' }]);
});
