// Identity context — update member role use case
// Order: authorize → validate → check invariants → build → persist → return.
// This started as a thin use case but evolved to full: loading the target member
// is step 2 (validate referenced entities), and the role hierarchy check with the
// actual current role is step 3 (check business invariants).

import type { IdentityPort } from './auth-identity.port.server'
import type { IdentityCommandStore } from './identity-command-store.port.server'
import type { AccessiblePropertyLookup } from './grant-access-lookup.adapter.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import { canForContext } from '#/shared/domain/permissions'
import { ADMIN_ROLE, isOwnerToken, toBetterAuthRole } from '#/shared/domain/roles'
import type { RoleChangeCleanup } from './member-role-cleanup.server'
import { canChangeRole, previousRoleForChange } from '../domain/rules'
import { identityError } from '../domain/errors'
import { identityMemberRoleChanged } from '../domain/events'
import { assertAnotherOwnerRemains } from './last-owner-guard.server'
import { userId as toUserId } from '#/shared/domain/ids'
import type { UpdateMemberRoleInput } from './invitation.contracts'
export type { UpdateMemberRoleInput }

export type UpdateMemberRoleOutput = Readonly<{
  success: boolean
}>
export type UpdateMemberRoleDeps = Readonly<{
  identity: IdentityPort
  commandStore: Pick<
    IdentityCommandStore,
    'changeMemberRole' | 'pendingRoleChangeCleanup'
  >
  clock: () => Date
  /** What a committed role change owes: Responsible Manager eligibility. */
  cleanup: RoleChangeCleanup
  /** The Properties a member holds now, to compare with a repeated request. */
  accessibleProperties: AccessiblePropertyLookup
}>
export type UpdateMemberRole = ReturnType<typeof updateMemberRole>

const sameProperties = (held: readonly string[], asked: readonly string[]): boolean => {
  const wanted = new Set(asked)
  return new Set(held).size === wanted.size && held.every((id) => wanted.has(id))
}

/**
 * Update a member's role in the organization.
 *
 * Steps:
 * 1. Authorize — check that the changer's role allows the target role assignment
 * 2. Validate referenced entities — load the target member to get their current role
 * 3. Check business invariants — role hierarchy with the actual current role,
 *    no self-change, no same-role change, then the last-owner UX guard (the
 *    command store re-enforces it, and the actor's role, under the lock)
 * 4. Persist — command store: role update + role_changed fact, atomic; the
 *    member row's trigger fences a demoted AccountAdmin's Google connections
 *    in the same commit and Integration cancels their imports from the fact
 * 5. Clean up — reconcile Responsible Manager eligibility and record it done.
 *    A failure is reported, and the same request sent again resumes it
 *    instead of being refused as a change to the role the member already has.
 *    The Properties went in with the first request, so a repeat that names
 *    different ones is refused rather than reported as done.
 */
export const updateMemberRole =
  (deps: UpdateMemberRoleDeps) =>
  async (
    input: UpdateMemberRoleInput,
    ctx: AuthContext,
  ): Promise<UpdateMemberRoleOutput> => {
    // 1. Authorize — permission check + role hierarchy
    if (!canForContext(ctx, 'member.update')) {
      throw identityError('forbidden', 'Insufficient role to change member roles')
    }

    // 2. Validate referenced entities — load the target member
    const targetMember = await deps.identity.getMember(ctx, input.memberId)
    if (!targetMember) {
      throw identityError('member_not_found', 'Member not found in this organization')
    }

    // 3. Check business invariants — role hierarchy with actual current role
    const previousRole = targetMember.role ?? 'Member'
    const authResult = canChangeRole(ctx.role, previousRole, input.role)
    if (authResult.isErr()) {
      throw identityError(authResult.error.code, authResult.error.message)
    }

    // 3a. Nobody changes their own role, and a change must change something —
    // both before the last-owner guard, so they are never reported as it. The
    // role_changed fact also asserts a real transition.
    if (targetMember.userId === ctx.userId) {
      throw identityError('forbidden', 'Ask another Account Admin to change your role')
    }
    if (previousRole === input.role) {
      if (targetMember.role === null) {
        throw identityError('validation_error', 'Choose a supported manager role')
      }
      const pending = await deps.commandStore.pendingRoleChangeCleanup({
        organizationId: ctx.organizationId,
        memberUserId: targetMember.userId,
      })
      if (!pending) {
        throw identityError('validation_error', 'The member already has this role')
      }
      await deps.cleanup({
        eventId: pending.eventId,
        organizationId: ctx.organizationId,
        memberUserId: targetMember.userId,
        actorUserId: pending.actorUserId,
      })
      if (input.role === 'PropertyManager') {
        const held = await deps.accessibleProperties(
          ctx.organizationId,
          toUserId(targetMember.userId),
        )
        if (!sameProperties(held, input.propertyIds ?? [])) {
          throw identityError(
            'validation_error',
            'This person is already a Property Manager, with the properties chosen before. Refresh Team, then use Edit access to change them.',
          )
        }
      }
      return { success: true }
    }

    // 3b. Last-owner UX guard — cannot demote the last owner. Detected via the raw
    // role string so a multi-role owner ('owner,editor') still counts as an owner
    // even though its built-in Role is null. The command store re-checks this
    // under the advisory lock (TOCTOU backstop).
    const demotesAccountAdmin =
      isOwnerToken(targetMember.rawRole) && input.role !== ADMIN_ROLE
    if (demotesAccountAdmin) {
      await assertAnotherOwnerRemains(
        deps.identity,
        ctx,
        'Cannot demote the last admin of the organization',
      )
    }

    // 4. Persist + fact — atomic via the command store
    const event = identityMemberRoleChanged({
      organizationId: ctx.organizationId,
      memberUserId: toUserId(targetMember.userId),
      previousRole: previousRoleForChange(targetMember.rawRole, input.role),
      newRole: input.role,
      userId: ctx.userId,
      occurredAt: deps.clock(),
    })
    await deps.commandStore.changeMemberRole({
      organizationId: ctx.organizationId,
      memberId: input.memberId,
      actorUserId: ctx.userId,
      expectedRawRole: targetMember.rawRole,
      newRole: toBetterAuthRole(input.role),
      propertyIds: input.propertyIds ?? [],
      event,
    })

    // 5. Clean up, only now that the change is known to have won: a store
    // refusal must leave the member's responsibilities alone.
    await deps.cleanup({
      eventId: event.eventId,
      organizationId: ctx.organizationId,
      memberUserId: targetMember.userId,
      actorUserId: ctx.userId,
    })

    return { success: true }
  }
