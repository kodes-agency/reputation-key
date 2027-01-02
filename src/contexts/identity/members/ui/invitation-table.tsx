/**
 * InvitationTable — the Organization's open invitations: who was invited as
 * what, for which properties, when it was sent and when it lapses. Resend
 * renews the same invitation's expiry and emails it again; an expired one is
 * renewed the same way, so there is one row per person. Expired ones come first:
 * they are the ones waiting for a new link.
 *
 * The settings column is narrower than the table's width, so the rows are stacked
 * there on a computer as on a phone.
 */

import { SectionTitle } from '#/components/ui/section-title'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { RoleBadge } from '#/contexts/identity/members/ui/role-badge'
import { TONE_ICON } from '#/components/ui/tone'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '#/components/ui/data-table'
import type { Action } from '#/components/hooks/use-action'
import { formatDate } from '#/shared/format/format'
import type { OrganizationInvitation } from '#/contexts/identity/members/invitation.contracts'
import { InvitationRowActions } from './invitation-row-actions'
import { PropertyNames } from './property-names'

export type InvitationRow = OrganizationInvitation

/**
 * What the two Actions do when they refuse is `InvitationRowActions`' to say: the
 * resend is settled there, and the cancellation's rejection goes to its dialog.
 */
type Props = Readonly<{
  invitations: ReadonlyArray<InvitationRow>
  onChange?: (invitation: InvitationRow) => void
  resendAction: Action<{ data: { invitationId: string } }>
  cancelAction: Action<{ data: { invitationId: string } }>
}>

const WarnIcon = TONE_ICON.warn

function InvitedProperties({ invitation }: Readonly<{ invitation: InvitationRow }>) {
  if (invitation.role === 'AccountAdmin') return <span>All properties</span>
  if (invitation.properties.length === 0) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-warn">
        <WarnIcon className="size-3.5" aria-hidden="true" />
        None chosen
      </span>
    )
  }
  return <PropertyNames properties={invitation.properties} />
}

function Expiry({ invitation }: Readonly<{ invitation: InvitationRow }>) {
  const day = formatDate(invitation.expiresAt)
  return invitation.status === 'expired' ? (
    <span className="text-warn">Expired · {day}</span>
  ) : (
    <span>Expires {day}</span>
  )
}

/** Expired ones first; each part keeps the order it came in. */
function expiredFirst(
  invitations: ReadonlyArray<InvitationRow>,
): ReadonlyArray<InvitationRow> {
  return [
    ...invitations.filter((invitation) => invitation.status === 'expired'),
    ...invitations.filter((invitation) => invitation.status !== 'expired'),
  ]
}

export function InvitationTable({
  invitations,
  onChange,
  resendAction,
  cancelAction,
}: Props) {
  const { can } = usePermissions()
  const canResend = can('invitation.resend')
  const canCancel = can('invitation.cancel')
  const canManage = canResend || canCancel

  return (
    <div className="flex flex-col gap-4">
      <SectionTitle>Invitations</SectionTitle>
      <DataTable label="Invitations" from="4xl">
        <DataTableHeader>
          <DataTableHead>Email</DataTableHead>
          <DataTableHead>Role</DataTableHead>
          <DataTableHead>Properties</DataTableHead>
          <DataTableHead>Expires</DataTableHead>
          <DataTableHead>Sent</DataTableHead>
          {canManage ? <DataTableHead actions /> : null}
        </DataTableHeader>
        <DataTableBody>
          {expiredFirst(invitations).map((inv) => (
            <DataTableRow key={inv.id}>
              <DataTableCell className="col-start-1 row-start-1 min-w-0 font-semibold wrap-break-word whitespace-normal">
                {inv.email}
              </DataTableCell>
              <DataTableCell className="col-start-1 row-start-2">
                <RoleBadge role={inv.role} rawRole={inv.rawRole} />
              </DataTableCell>
              <DataTableCell className="col-span-2 min-w-0 whitespace-normal">
                <InvitedProperties invitation={inv} />
              </DataTableCell>
              <DataTableCell className="col-span-2">
                <Expiry invitation={inv} />
              </DataTableCell>
              <DataTableCell className="col-span-2 min-w-0 text-muted-foreground wrap-break-word whitespace-normal">
                {/* The name is an element of its own, so it can be found by its exact text. */}
                {`Sent ${formatDate(inv.createdAt)}`}
                {inv.inviterName ? (
                  <>
                    {' by '}
                    <span>{inv.inviterName}</span>
                  </>
                ) : null}
              </DataTableCell>
              {canManage ? (
                <DataTableCell actions className="col-start-2 row-start-1">
                  <InvitationRowActions
                    invitationId={inv.id}
                    email={inv.email}
                    onChange={
                      onChange &&
                      canCancel &&
                      can('invitation.create') &&
                      (inv.role === 'PropertyManager' || inv.role === 'AccountAdmin')
                        ? () => onChange(inv)
                        : undefined
                    }
                    expired={inv.status === 'expired'}
                    resendAction={canResend ? resendAction : null}
                    cancelAction={canCancel ? cancelAction : null}
                  />
                </DataTableCell>
              ) : null}
            </DataTableRow>
          ))}
        </DataTableBody>
      </DataTable>
    </div>
  )
}
