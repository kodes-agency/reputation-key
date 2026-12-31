// Identity context — update member role use case tests
// Per architecture: "Every use case tested for happy path + every error path."
// This use case evolved from thin to full: it loads the target member and checks
// the actual role hierarchy.
// The role update + role_changed fact commit through the atomic identity
// command store on real PostgreSQL. Members are seeded in BOTH surfaces: the
// identity port backs the read-side UX guards, the database backs the write.

import { describe, it, expect, vi } from 'vitest'
import { updateMemberRole } from './update-member-role.server'
import { roleChangeCleanup } from './member-role-cleanup.server'
import { createInMemoryIdentityPort } from '#/shared/testing/in-memory-identity-port'
import { createAtomicIdentityCommandStore } from './identity-command-store.server'
import { setupIdentityMembersDb } from '#/shared/testing/identity-members-fixtures'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import { isIdentityError } from '../domain/errors'
import type { MemberRecord } from './auth-identity.port.server'
import { propertyId, userId } from '#/shared/domain/ids'

const MEMBER_RECORD: MemberRecord = {
  id: 'member-standard',
  userId: 'user-member',
  email: 'member@test.com',
  name: 'Member User',
  role: 'Member',
  rawRole: 'member',
  image: null,
  createdAt: new Date('2025-01-01'),
}

const PM_MEMBER: MemberRecord = {
  id: 'member-pm',
  userId: 'user-pm',
  email: 'pm@test.com',
  name: 'PM User',
  role: 'PropertyManager',
  rawRole: 'admin',
  image: null,
  createdAt: new Date('2025-01-01'),
}

const ADMIN_MEMBER: MemberRecord = {
  id: 'member-admin',
  userId: 'user-admin',
  email: 'admin@test.com',
  name: 'Admin User',
  role: 'AccountAdmin',
  rawRole: 'owner',
  image: null,
  createdAt: new Date('2025-01-01'),
}

const ADMIN_MEMBER_2: MemberRecord = {
  id: 'member-admin-2',
  userId: 'user-admin-2',
  email: 'admin2@test.com',
  name: 'Admin User 2',
  role: 'AccountAdmin',
  rawRole: 'owner',
  image: null,
  createdAt: new Date('2025-01-01'),
}

/** An AccountAdmin caller who is neither of the seeded admins. */
const ADMIN_ACTOR = userId('user-admin-actor')

const PROPERTY = 'a001face-0000-4000-8000-000000000011'
const FIXED_TIME = new Date('2026-04-10T12:00:00Z')
const DEFAULT_ORG_ID = 'org-00000000-0000-0000-0000-000000000001'

const fixtures = setupIdentityMembersDb(createAtomicIdentityCommandStore)

/** Seed the same member into the identity port (reads) and the database (write). */
const seedMemberBoth = async (
  identity: ReturnType<typeof createInMemoryIdentityPort>,
  member: MemberRecord,
) => {
  identity.seedMembers([member])
  await fixtures.seedMember({
    id: member.id,
    organizationId: DEFAULT_ORG_ID,
    userId: member.userId,
    email: member.email,
    role: member.rawRole,
    createdAt: member.createdAt,
  })
}

/** The requesting AccountAdmins, as the store re-checks them under its lock. */
const seedActors = async () => {
  for (const actor of [buildTestAuthContext().userId, ADMIN_ACTOR]) {
    await fixtures.seedMember({
      id: `actor-${actor}`,
      organizationId: DEFAULT_ORG_ID,
      userId: actor,
      email: `${actor}@test.com`,
      role: 'owner',
      createdAt: FIXED_TIME,
    })
  }
}

const setup = async (
  reconcileResponsibleManagerEligibility?: (
    organizationId: string,
    userId: string,
    actorId: string,
  ) => Promise<void>,
) => {
  const identity = createInMemoryIdentityPort()
  const commandStore = fixtures.store()
  await seedActors()
  await fixtures.seedProperty(DEFAULT_ORG_ID, PROPERTY)
  const useCase = updateMemberRole({
    identity,
    commandStore,
    clock: () => FIXED_TIME,
    cleanup: roleChangeCleanup({ commandStore, reconcileResponsibleManagerEligibility }),
    accessibleProperties: async (_organizationId, member) =>
      (await fixtures.allPropertyGrants())
        .filter((grant) => grant.userId === member)
        .map((grant) => propertyId(grant.propertyId)),
  })
  return { useCase, identity, commandStore }
}

describe('updateMemberRole', () => {
  it.each(
    [[], ['a001face-0000-4000-8000-000000000099'], ['bad-id']].map((propertyIds) => ({
      propertyIds,
    })),
  )(
    'keeps the original role when the selected properties are unavailable: $propertyIds',
    async ({ propertyIds }) => {
      const { useCase, identity } = await setup()
      await seedMemberBoth(identity, MEMBER_RECORD)
      const ctx = buildTestAuthContext({ role: 'AccountAdmin' })
      await expect(
        useCase(
          { memberId: MEMBER_RECORD.id, role: 'PropertyManager', propertyIds },
          ctx,
        ),
      ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'validation_error')
      expect((await fixtures.memberById(MEMBER_RECORD.id))?.role).toBe('member')
      expect(await fixtures.allPropertyGrants()).toEqual([])
      expect(await fixtures.facts()).toEqual([])
    },
  )
  it('refuses to leave a manager as staff when they have no linked staff pass', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, PM_MEMBER)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })
    await expect(
      useCase({ memberId: PM_MEMBER.id, role: 'Member' }, ctx),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'validation_error')
    expect((await fixtures.memberById(PM_MEMBER.id))?.role).toBe('admin')
    expect(await fixtures.facts()).toEqual([])
  })

  it('reconciles manager responsibilities after a role change', async () => {
    const calls: string[][] = []
    const { useCase, identity } = await setup(async (...input) => {
      calls.push(input)
    })
    await seedMemberBoth(identity, PM_MEMBER)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    await useCase({ memberId: PM_MEMBER.id, role: 'AccountAdmin' }, ctx)

    expect(calls).toEqual([[ctx.organizationId, PM_MEMBER.userId, ctx.userId]])
    expect((await fixtures.memberById(PM_MEMBER.id))?.role).toBe('owner')
  })

  it('resumes a failed cleanup when the same request is sent again, and only then succeeds', async () => {
    let attempts = 0
    const { useCase, identity } = await setup(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('temporary reconciliation failure')
    })
    await seedMemberBoth(identity, MEMBER_RECORD)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    await expect(
      useCase(
        { memberId: MEMBER_RECORD.id, role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toThrow('temporary reconciliation failure')
    // The role committed: a fresh read of the member now shows it.
    identity.seedMembers([
      { ...MEMBER_RECORD, role: 'PropertyManager', rawRole: 'admin' },
    ])

    await expect(
      useCase(
        { memberId: MEMBER_RECORD.id, role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).resolves.toEqual({ success: true })
    expect(attempts).toBe(2)
    expect(await fixtures.factsByTag('identity.member.role_changed')).toHaveLength(1)

    // Finished: the same request is now an ordinary no-op change.
    await expect(
      useCase(
        { memberId: MEMBER_RECORD.id, role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'validation_error')
    expect(attempts).toBe(2)
  })

  it('allows AccountAdmin to promote Member to PropertyManager', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, MEMBER_RECORD)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    const result = await useCase(
      { memberId: 'member-standard', role: 'PropertyManager', propertyIds: [PROPERTY] },
      ctx,
    )

    expect(result.success).toBe(true)

    // The member row carries the better-auth role string
    expect((await fixtures.memberById('member-standard'))?.role).toBe('admin')
    expect(await fixtures.allPropertyGrants()).toMatchObject([
      { propertyId: PROPERTY, userId: MEMBER_RECORD.userId },
    ])

    // Verify the durable fact.
    const facts = await fixtures.factsByTag('identity.member.role_changed')
    expect(facts).toHaveLength(1)
    expect(facts[0]?.payload.previousRole).toBe('Member')
    expect(facts[0]?.payload.newRole).toBe('PropertyManager')
  })

  it('can normalize a multi-role owner to Account Admin without recording owner loss', async () => {
    const { useCase, identity } = await setup()
    identity.seedMembers([ADMIN_MEMBER])
    await seedMemberBoth(identity, {
      ...MEMBER_RECORD,
      role: null,
      rawRole: 'owner,editor',
    })
    await useCase(
      { memberId: MEMBER_RECORD.id, role: 'AccountAdmin' },
      buildTestAuthContext({ role: 'AccountAdmin' }),
    )
    expect((await fixtures.memberById(MEMBER_RECORD.id))?.role).toBe('owner')
    expect(await fixtures.factsByTag('identity.member.role_changed')).toMatchObject([
      { payload: { newRole: 'AccountAdmin' } },
    ])
  })

  it.each([
    ['editor', 'Member'],
    ['owner,editor', 'AccountAdmin'],
  ] as const)(
    'repairs the %s sign-in with a built-in role while preserving owner loss',
    async (rawRole, previousRole) => {
      const { useCase, identity } = await setup()
      identity.seedMembers([ADMIN_MEMBER])
      await seedMemberBoth(identity, { ...MEMBER_RECORD, role: null, rawRole })
      const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

      await useCase(
        { memberId: MEMBER_RECORD.id, role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      )

      expect((await fixtures.memberById(MEMBER_RECORD.id))?.role).toBe('admin')
      expect(await fixtures.allPropertyGrants()).toMatchObject([
        { propertyId: PROPERTY, userId: MEMBER_RECORD.userId },
      ])
      expect(await fixtures.factsByTag('identity.member.role_changed')).toMatchObject([
        { payload: { previousRole, newRole: 'PropertyManager' } },
      ])
    },
  )

  it.each(['member', 'another-custom-role'])(
    'refuses a repair if the locked role changed from editor to %s after the read',
    async (rawRole) => {
      const reconcile = vi.fn(async () => undefined)
      const { useCase, identity } = await setup(reconcile)
      await seedMemberBoth(identity, { ...MEMBER_RECORD, role: null, rawRole })
      // The read saw editor. Both versions have the same previous role in the fact.
      identity.seedMembers([{ ...MEMBER_RECORD, role: null, rawRole: 'editor' }])
      const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

      await expect(
        useCase(
          {
            memberId: MEMBER_RECORD.id,
            role: 'PropertyManager',
            propertyIds: [PROPERTY],
          },
          ctx,
        ),
      ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')
      expect((await fixtures.memberById(MEMBER_RECORD.id))?.role).toBe(rawRole)
      expect(await fixtures.allPropertyGrants()).toEqual([])
      expect(await fixtures.facts()).toEqual([])
      expect(reconcile).not.toHaveBeenCalled()
    },
  )

  it('refuses an unsupported sign-in switching directly to staff only', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, { ...MEMBER_RECORD, role: null, rawRole: 'editor' })
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    await expect(
      useCase({ memberId: MEMBER_RECORD.id, role: 'Member' }, ctx),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'validation_error')
    expect((await fixtures.memberById(MEMBER_RECORD.id))?.role).toBe('editor')
    expect(await fixtures.facts()).toEqual([])
  })

  it('rejects PropertyManager from changing any member role', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, MEMBER_RECORD)
    const ctx = buildTestAuthContext({ role: 'PropertyManager' })

    await expect(
      useCase(
        { memberId: 'member-standard', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')
  })

  it('rejects Member from changing any role', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, MEMBER_RECORD)
    const ctx = buildTestAuthContext({ role: 'Member' })

    await expect(
      useCase(
        { memberId: 'member-standard', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')
  })

  it('rejects PropertyManager from changing another PropertyManager', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, PM_MEMBER)
    const ctx = buildTestAuthContext({ role: 'PropertyManager' })

    await expect(
      useCase(
        { memberId: 'member-pm', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')
  })

  it('rejects PropertyManager from assigning AccountAdmin', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, MEMBER_RECORD)
    const ctx = buildTestAuthContext({ role: 'PropertyManager' })

    await expect(
      useCase({ memberId: 'member-standard', role: 'AccountAdmin' }, ctx),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')
  })

  it('throws member_not_found when target does not exist', async () => {
    const { useCase } = await setup()
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    await expect(
      useCase(
        { memberId: 'nonexistent', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'member_not_found')
  })

  it('records member.role-changed with previous and new role', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, MEMBER_RECORD)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    await useCase(
      { memberId: 'member-standard', role: 'PropertyManager', propertyIds: [PROPERTY] },
      ctx,
    )

    const [fact] = await fixtures.factsByTag('identity.member.role_changed')
    const event = fact?.payload
    expect(event?.previousRole).toBe('Member')
    expect(event?.newRole).toBe('PropertyManager')
    expect(event?.userId).toBe(ctx.userId)
    expect(event?.organizationId).toBe(ctx.organizationId)
    expect(event?.memberUserId).toBe('user-member')
  })

  it('forbids demoting the last AccountAdmin of the organization', async () => {
    const { useCase, identity } = await setup()
    // Only one admin in the org — the last-admin guard must fire.
    await seedMemberBoth(identity, ADMIN_MEMBER)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    await expect(
      useCase(
        { memberId: 'member-admin', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')

    // The admin was not demoted (neither read-side nor write-side).
    const still = await identity.getMember(ctx, 'member-admin')
    expect(still?.role).toBe('AccountAdmin')
    expect((await fixtures.memberById('member-admin'))?.role).toBe('owner')
  })

  it('lets an AccountAdmin demote another AccountAdmin while a second one remains (D2)', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, ADMIN_MEMBER)
    await seedMemberBoth(identity, ADMIN_MEMBER_2)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin', userId: ADMIN_ACTOR })

    await expect(
      useCase(
        { memberId: 'member-admin', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).resolves.toEqual({ success: true })

    expect((await fixtures.memberById('member-admin'))?.role).toBe('admin')
    const [fact] = await fixtures.factsByTag('identity.member.role_changed')
    expect(fact?.payload.previousRole).toBe('AccountAdmin')
    expect(fact?.payload.newRole).toBe('PropertyManager')
    expect(fact?.payload.memberUserId).toBe('user-admin')
  })

  it('refuses a member changing their own role, before the last-owner guard', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, ADMIN_MEMBER)
    await seedMemberBoth(identity, ADMIN_MEMBER_2)
    // The caller is the target itself, and another AccountAdmin exists, so
    // only the self-change rule can refuse this.
    const ctx = buildTestAuthContext({
      role: 'AccountAdmin',
      userId: userId(ADMIN_MEMBER.userId),
    })

    await expect(
      useCase(
        { memberId: 'member-admin', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy(
      (e) =>
        isIdentityError(e) &&
        e.code === 'forbidden' &&
        e.message === 'Ask another Account Admin to change your role',
    )
    expect((await fixtures.memberById('member-admin'))?.role).toBe('owner')
    expect(await fixtures.factsByTag('identity.member.role_changed')).toHaveLength(0)
  })

  it('refuses a change to the role the member already holds', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, ADMIN_MEMBER)
    await seedMemberBoth(identity, ADMIN_MEMBER_2)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin', userId: ADMIN_ACTOR })

    await expect(
      useCase({ memberId: 'member-admin', role: 'AccountAdmin' }, ctx),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'validation_error')
    expect(await fixtures.factsByTag('identity.member.role_changed')).toHaveLength(0)
  })

  it('refuses a same-role change of the last AccountAdmin as validation, not last-owner', async () => {
    const { useCase, identity } = await setup()
    await seedMemberBoth(identity, ADMIN_MEMBER)
    const ctx = buildTestAuthContext({ role: 'AccountAdmin', userId: ADMIN_ACTOR })

    await expect(
      useCase({ memberId: 'member-admin', role: 'AccountAdmin' }, ctx),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'validation_error')
  })

  it('refuses an actor demoted since the request was admitted, without a write or cleanup', async () => {
    const reconcile = vi.fn(async () => undefined)
    const { useCase, identity } = await setup(reconcile)
    await seedMemberBoth(identity, ADMIN_MEMBER)
    await seedMemberBoth(identity, ADMIN_MEMBER_2)
    // A concurrent demotion of the actor committed after admission.
    await fixtures.seedMember({
      id: `actor-${ADMIN_ACTOR}`,
      organizationId: DEFAULT_ORG_ID,
      userId: ADMIN_ACTOR,
      email: 'actor@test.com',
      role: 'admin',
      createdAt: FIXED_TIME,
    })
    const ctx = buildTestAuthContext({ role: 'AccountAdmin', userId: ADMIN_ACTOR })

    await expect(
      useCase(
        { memberId: ADMIN_MEMBER.id, role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')

    expect(reconcile).not.toHaveBeenCalled()
    expect((await fixtures.memberById(ADMIN_MEMBER.id))?.role).toBe('owner')
    expect(await fixtures.factsByTag('identity.member.role_changed')).toHaveLength(0)
  })

  it('counts a multi-role owner via rawRole for the last-owner guard (H2/M4)', async () => {
    const { useCase, identity } = await setup()
    // A multi-role owner: built-in Role is null, but rawRole 'owner,editor' grants owner.
    // Previously this member crashed listMembers AND escaped the
    // last-owner guard (role !== ADMIN_ROLE). Now it must be counted as an owner.
    await seedMemberBoth(identity, {
      id: 'multi-owner',
      userId: 'user-multi',
      email: 'multi@test.com',
      name: 'Multi Owner',
      role: null,
      rawRole: 'owner,editor',
      image: null,
      createdAt: new Date('2025-01-01'),
    })
    const ctx = buildTestAuthContext({ role: 'AccountAdmin' })

    // Demoting the sole multi-role owner must be blocked — the guard fires via
    // isOwnerToken(rawRole) even though the built-in role is null.
    await expect(
      useCase(
        { memberId: 'multi-owner', role: 'PropertyManager', propertyIds: [PROPERTY] },
        ctx,
      ),
    ).rejects.toSatisfy((e) => isIdentityError(e) && e.code === 'forbidden')
  })
})
