// Identity context — a role change sent again while its cleanup is still owed.
// The role and its Property grants committed with the first request, so what the
// second one asks for has to be compared with what the member actually holds.

import { describe, expect, it, vi } from 'vitest'
import { createInMemoryIdentityPort } from '#/shared/testing/in-memory-identity-port'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import { propertyId, userId } from '#/shared/domain/ids'
import { isIdentityError } from '../domain/errors'
import { updateMemberRole } from './update-member-role.server'

const PROPERTY_A = '00000000-0000-4000-8000-00000000000a'
const PROPERTY_B = '00000000-0000-4000-8000-00000000000b'
const ADMIN = buildTestAuthContext({
  role: 'AccountAdmin',
  userId: userId('user-admin'),
})

/** A member already promoted with both Properties, whose cleanup has not finished. */
const promotedWithCleanupOwed = () => {
  const identity = createInMemoryIdentityPort()
  identity.seedMembers([
    {
      id: 'member-1',
      userId: 'user-1',
      email: 'ana@test.com',
      name: 'Ana',
      role: 'PropertyManager',
      rawRole: 'admin',
      image: null,
      createdAt: new Date('2026-01-01'),
    },
  ])
  const cleanup = vi.fn(async () => {})
  const useCase = updateMemberRole({
    identity,
    commandStore: {
      changeMemberRole: async () => {
        throw new Error('the role already committed')
      },
      pendingRoleChangeCleanup: async () => ({
        eventId: 'event-1',
        actorUserId: 'user-admin',
      }),
    },
    clock: () => new Date('2026-12-30T12:00:00Z'),
    cleanup,
    accessibleProperties: async () => [propertyId(PROPERTY_A), propertyId(PROPERTY_B)],
  })
  const retry = (propertyIds: string[]) =>
    useCase({ memberId: 'member-1', role: 'PropertyManager', propertyIds }, ADMIN)
  return { cleanup, retry }
}

describe('updateMemberRole, sent again while its cleanup is owed', () => {
  it('succeeds when it asks for the properties the member already holds', async () => {
    const { cleanup, retry } = promotedWithCleanupOwed()

    await expect(retry([PROPERTY_B, PROPERTY_A])).resolves.toEqual({ success: true })
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it.each([
    { change: 'fewer', propertyIds: [PROPERTY_A] },
    {
      change: 'different',
      propertyIds: [PROPERTY_A, '00000000-0000-4000-8000-00000000000c'],
    },
  ])(
    'does not report success for $change properties than the member holds',
    async ({ propertyIds }) => {
      const { cleanup, retry } = promotedWithCleanupOwed()

      await expect(retry(propertyIds)).rejects.toSatisfy(
        (error: unknown) => isIdentityError(error) && error.code === 'validation_error',
      )
      // The first change is still finished; only the new selection is refused.
      expect(cleanup).toHaveBeenCalledTimes(1)
    },
  )
})
