import { sql } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import { identityError } from '../domain/errors'
import { invitedPropertySelection } from '../domain/invitation-store-rules'
import { revokeAllPropertyAccessForUser } from './property-access-grant-repository.server'
import {
  lockPropertyGrant,
  lockPropertyInOrganization,
} from './property-grant-locks.server'
import { writePropertyGrant } from './property-grant-write.server'
import type { ChangeMemberRoleCommand } from './identity-command-store.port.server'

const MISSING_PROPERTY = 'Choose at least one property for this manager.'

/** A new manager must start with an explicit, live selection in this organization. */
export async function lockManagerProperties(
  tx: Tx,
  organizationId: string,
  propertyIds: readonly string[],
  userId?: string,
) {
  const { candidateIds, malformedIds } = invitedPropertySelection(propertyIds)
  if (!candidateIds.length || malformedIds.length) {
    throw identityError('validation_error', MISSING_PROPERTY)
  }
  // Take the edit command's per-grant locks in the same order, before membership.
  if (userId) {
    for (const propertyId of candidateIds) {
      await lockPropertyGrant(tx, { organizationId, propertyId, userId })
    }
  }
  for (const propertyId of candidateIds) {
    if (
      !(await lockPropertyInOrganization(tx, { organizationId, propertyId, live: true }))
    ) {
      throw identityError(
        'validation_error',
        'A selected property is no longer available.',
      )
    }
  }
  return candidateIds
}

/** The membership lock serializes even two edits revoking different properties. */
export async function requireRemainingProperty(
  tx: Tx,
  organizationId: string,
  userId: string,
  at: Date,
) {
  const live = await tx.execute(sql`
    SELECT 1 FROM property_access_grant g
    JOIN properties p ON p.organization_id = g.organization_id AND p.id = g.property_id
    WHERE g.organization_id = ${organizationId} AND g.user_id = ${userId}
      AND p.deleted_at IS NULL AND g.revoked_at IS NULL
      AND (g.expires_at IS NULL OR g.expires_at > ${at}) LIMIT 1
  `)
  if (!live.rows.length) throw identityError('validation_error', MISSING_PROPERTY)
}

/** A past grant must not silently return when a staff member becomes a manager again. */
export async function replaceRoleAccess(
  tx: Tx,
  command: ChangeMemberRoleCommand,
  propertyIds: readonly string[],
) {
  const organizationId = command.organizationId
  const userId = command.event.memberUserId
  const now = command.event.occurredAt
  if (command.newRole === 'member') {
    // A staff-only sign-in needs an active, joined pass. An old participation
    // or an unrelated member with the same address is never enough.
    const staff = await tx.execute(sql`
      SELECT p.id FROM staff_participations p
      JOIN staff_user_links l ON l.organization_id = p.organization_id
        AND l.staff_participant_id = p.staff_participant_id
      JOIN properties property ON property.organization_id = p.organization_id
        AND property.id = p.property_id
      WHERE p.organization_id = ${organizationId} AND l.user_id = ${userId}
        AND l.effective_from <= ${now} AND l.effective_to IS NULL
        AND p.started_at <= ${now} AND p.ended_at IS NULL AND p.status = 'active'
        AND p.personal_portal_id IS NOT NULL AND property.deleted_at IS NULL
      ORDER BY p.id LIMIT 1 FOR UPDATE OF p, l
    `)
    if (!staff.rows.length)
      throw identityError(
        'validation_error',
        'This person has no active staff code to keep.',
      )
  }
  await revokeAllPropertyAccessForUser(tx, {
    organizationId,
    userId,
    reason: 'member_role_changed',
  })
  for (const propertyId of propertyIds) {
    await writePropertyGrant(tx, {
      organizationId,
      userId,
      propertyId,
      createdBy: command.actorUserId,
      expiresAt: null,
      replacesActiveTerm: false,
      now,
    })
  }
}
