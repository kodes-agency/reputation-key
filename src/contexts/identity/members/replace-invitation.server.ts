import { sql } from 'drizzle-orm'
import { lockStaffTargetProperty } from '#/shared/db/staff-target-lock'
import { transactionAsDatabase } from '#/shared/db/transaction-database'
import type { AuthContext } from '#/shared/domain/auth-context'
import { invitationId } from '#/shared/domain/ids'
import { insertOutboxRow, type Tx } from '#/shared/outbox/commit'
import { identityError } from '../domain/errors'
import { identityInvitationCanceled } from '../domain/events'
import { createStaffManagementStore } from '../staff/staff-management.store.server'
import type { InviteMemberCommand } from './identity-command-store.port.server'
import type { InvitationReplacement } from './invitation.contracts'

export type ArchivePendingPass = (
  tx: Tx,
  portalId: string,
  ctx: AuthContext,
) => Promise<void>

const missing = () =>
  identityError(
    'invitation_not_found',
    'This invitation has changed. Refresh Team to check its status.',
  )

/** The address and inviting admin are locked by the outer invite command.
 * Keep the original open until we can replace both its terms and its link. */
export async function replaceOpenInvitation(
  tx: Tx,
  command: InviteMemberCommand,
  { target, actor }: NonNullable<InviteMemberCommand['replacement']>,
  archive: ArchivePendingPass | undefined,
) {
  const { organizationId, now } = command
  const email = command.email.toLowerCase()
  if (actor.organizationId !== organizationId || actor.userId !== command.inviterId)
    throw missing()
  let previous: string
  if (target.kind === 'manager') {
    const canceled = await tx.execute(sql`
      UPDATE invitation SET status='canceled'
      WHERE "organizationId"=${organizationId} AND id=${target.invitationId}
        AND lower(email)=${email} AND status IN ('pending','expired')
        AND "staffParticipationId" IS NULL AND role IN ('owner','admin')
      RETURNING id
    `)
    if (!canceled.rows.length) throw missing()
    previous = target.invitationId
  } else {
    if (!archive)
      throw identityError('forbidden', 'This account cannot retire staff codes.')
    previous = await retirePendingPass(tx, command, target, email, actor, archive)
  }
  await insertOutboxRow(
    tx,
    identityInvitationCanceled({
      organizationId,
      invitationId: invitationId(previous),
      occurredAt: now,
    }),
  )
}

async function retirePendingPass(
  tx: Tx,
  command: InviteMemberCommand,
  target: Extract<InvitationReplacement, { kind: 'staff' }>,
  email: string,
  actor: AuthContext,
  archive: ArchivePendingPass,
) {
  const { organizationId: org, now } = command
  const { propertyId, participationId, portalId } = target
  await lockStaffTargetProperty(tx, org, propertyId)
  // Same invitation -> participation order as acceptance and removal. Do not
  // expose a staff invitation's bearer secret in the manager directory.
  const invitations = await tx.execute(sql`
    SELECT id,lower(email) AS email,role,status FROM invitation
    WHERE "organizationId"=${org} AND "staffParticipationId"=${participationId}
    ORDER BY id FOR UPDATE
  `)
  const open = invitations.rows.filter(
    (row) => row.status === 'pending' || row.status === 'expired',
  )
  const previous = open[0]
  if (
    open.length !== 1 ||
    !previous ||
    previous.email !== email ||
    previous.role !== 'member'
  )
    throw missing()
  const people = await tx.execute(sql`
    SELECT p.id FROM staff_participations p
    JOIN staff_participants person ON person.organization_id=p.organization_id AND person.id=p.staff_participant_id
    JOIN portals portal ON portal.organization_id=p.organization_id AND portal.property_id=p.property_id AND portal.id=p.personal_portal_id
    WHERE p.organization_id=${org} AND p.id=${participationId}::uuid
      AND p.property_id=${propertyId}::uuid AND p.personal_portal_id=${portalId}::uuid
      AND p.status='active' AND p.ended_at IS NULL AND person.status='active'
    FOR UPDATE OF p,person
  `)
  if (!people.rows.length) throw missing()
  const staff = createStaffManagementStore(
    transactionAsDatabase(tx),
    () => now,
    command.expiresAt.getTime() - now.getTime(),
  )
  const person = await staff.target(org, participationId)
  if (
    !person?.active ||
    person.hasLink ||
    person.memberId ||
    person.portalId !== portalId ||
    person.email?.toLowerCase() !== email
  )
    throw missing()
  await staff.denyAccess(org, person)
  await archive(tx, portalId, actor)
  await staff.cancelOnboardings(org, person)
  await staff.completeRemoval(org, person)
  return String(previous.id)
}
