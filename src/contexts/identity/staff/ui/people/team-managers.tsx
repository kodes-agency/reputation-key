import type { ReactNode } from 'react'
import { Bell, Mail, QrCode } from 'lucide-react'
import { OwnerDisc } from '#/components/ui/owner-disc'
import { personInitials } from '#/components/ui/person-initials'
import { SectionTitle } from '#/components/ui/section-title'
import {
  DataTable,
  DataTableBody,
  DataTableRow,
  DataTableCell,
} from '#/components/ui/data-table'
import { formatDayMonthYear } from '#/shared/format/format'
import { usePermissions } from '#/shared/hooks/usePermissions'
import {
  managerReplacement,
  type ReplaceInviteTarget,
} from '#/contexts/identity/members/ui/invite-member-form'
import type { RoleChangeTarget } from '#/contexts/identity/members/ui/change-role-dialog'
import type { MemberRow } from '#/contexts/identity/members/ui/member-table'
import type { OrganizationInvitation } from '#/contexts/identity/members/invitation.contracts'
import type { Action } from '#/components/hooks/use-action'
import { RegionError } from '#/components/ui/region-error'
import { RoleBadge } from '#/contexts/identity/members/ui/role-badge'
import { MemberRowActions } from '#/contexts/identity/members/ui/member-row-actions'
import { InvitationRowActions } from '#/contexts/identity/members/ui/invitation-row-actions'
import { useStaffAccounts } from '../accounts/staff-accounts-context'

type Manager = Readonly<{ userId: string }>

// Access comes from current property eligibility. The alert list can be empty,
// or still contain a former manager. Neither changes who works here.
export function teamRoster(
  propertyId: string,
  members: readonly MemberRow[],
  eligible: readonly Manager[],
  invitations: readonly OrganizationInvitation[],
) {
  const ids = new Set(eligible.map((row) => row.userId))
  const managers = members.filter(
    (member) =>
      ids.has(member.userId) &&
      (member.role === 'AccountAdmin' || member.role === 'PropertyManager'),
  )
  return {
    managers,
    managerIds: new Set(managers.map((member) => member.userId)),
    invitations: invitations.filter(
      (row) =>
        row.role === 'AccountAdmin' ||
        (row.role === 'PropertyManager' &&
          row.properties.some((property) => property.id === propertyId)),
    ),
  }
}

type Props = Readonly<{
  roster: ReturnType<typeof teamRoster>
  propertyName: string
  assignments: readonly Manager[]
  currentUserId: string
  actions: Readonly<{
    setReplacement?: (target: ReplaceInviteTarget) => void
    setRoleTarget?: (member: RoleChangeTarget) => void
    setAccessTarget: (member: MemberRow) => void
    removeMemberMutation: Action<{ data: { memberId: string } }>
    cancelMutation: Action<{ data: { invitationId: string } }>
    resendMutation: Action<{ data: { invitationId: string } }>
  }>
  canEditAccess: boolean
  reviewAlerts: ReactNode
  refreshError?: ReactNode
}>

export function TeamManagers({
  roster,
  propertyName,
  assignments,
  currentUserId,
  actions,
  canEditAccess,
  reviewAlerts,
  refreshError,
}: Props) {
  const { can } = usePermissions()
  const accounts = useStaffAccounts()
  const assigned = new Set(assignments.map((row) => row.userId))
  const personalCodes = new Set(
    accounts?.members.flatMap((row) =>
      row.managerUserId && row.portalId && row.access === 'active'
        ? [row.managerUserId]
        : [],
    ),
  )
  const canEdit = can('member.update')
  const changeRole = canEdit ? actions.setRoleTarget : undefined
  const canRemove = can('member.delete')
  const table = refreshError ?? (
    <DataTable label="Managers" from="4xl">
      <DataTableBody>
        {roster.managers.map((member) => {
          const isSelf = currentUserId === member.userId
          const editAccess = canEdit && canEditAccess && member.role === 'PropertyManager'
          return (
            <DataTableRow key={member.id}>
              <DataTableCell className="col-start-1 row-start-1 min-w-0 whitespace-normal">
                <div className="flex items-center gap-3">
                  <OwnerDisc
                    initials={personInitials(member.name)}
                    isAssigned
                    tone={member.role === 'AccountAdmin' ? 'accent' : 'neutral'}
                    size="person"
                  />
                  <div className="min-w-0 wrap-break-word">
                    <p className="font-semibold">
                      {member.name}
                      {isSelf ? ' (you)' : ''}
                    </p>
                    <p className="text-sm text-muted-foreground">{member.email}</p>
                  </div>
                </div>
              </DataTableCell>
              <DataTableCell className="col-start-1 row-start-2">
                <RoleBadge role={member.role} rawRole={member.rawRole} />
              </DataTableCell>
              <DataTableCell className="hidden @4xl:table-cell">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="bg-positive size-2 rounded-full" />
                  Signed in
                </span>
              </DataTableCell>
              {/* In a stacked row a fact that is missing leaves no empty line. */}
              <DataTableCell className="col-span-2 text-sm whitespace-normal text-muted-foreground @max-4xl:empty:hidden">
                {assigned.has(member.userId) ? (
                  <span className="inline-flex items-center gap-1">
                    <Bell aria-hidden className="size-3.5 shrink-0" />
                    Gets review alerts
                  </span>
                ) : null}
              </DataTableCell>
              <DataTableCell className="col-span-2 text-sm whitespace-normal text-muted-foreground @max-4xl:empty:hidden">
                {personalCodes.has(member.userId) ? (
                  <span className="inline-flex items-center gap-1">
                    <QrCode aria-hidden className="size-3.5 shrink-0" />
                    Also has a QR code
                  </span>
                ) : null}
              </DataTableCell>
              <DataTableCell actions className="col-start-2 row-start-1">
                {!isSelf && (changeRole || editAccess || canRemove) ? (
                  <MemberRowActions
                    memberId={member.id}
                    name={member.name}
                    email={member.email}
                    onChangeRole={
                      changeRole
                        ? () =>
                            changeRole({
                              ...member,
                              hasStaffCode: personalCodes.has(member.userId),
                            })
                        : null
                    }
                    onEditAccess={
                      editAccess ? () => actions.setAccessTarget(member) : null
                    }
                    removeMemberAction={canRemove ? actions.removeMemberMutation : null}
                  />
                ) : null}
              </DataTableCell>
            </DataTableRow>
          )
        })}
        {can('invitation.list')
          ? roster.invitations.map((invite) => {
              const expired = invite.status === 'expired'
              return (
                <DataTableRow key={invite.id}>
                  <DataTableCell className="col-start-1 row-start-1 min-w-0 whitespace-normal">
                    <div className="flex items-center gap-3">
                      <Mail className="size-5 shrink-0 text-primary" aria-hidden />
                      <div className="min-w-0 wrap-break-word">
                        <p className="font-semibold">{invite.email}</p>
                        <p className="text-sm text-muted-foreground">
                          {invite.role === 'AccountAdmin'
                            ? 'All properties'
                            : propertyName}
                        </p>
                      </div>
                    </div>
                  </DataTableCell>
                  <DataTableCell className="col-start-1 row-start-2">
                    <RoleBadge role={invite.role} rawRole={invite.rawRole} />
                  </DataTableCell>
                  <DataTableCell
                    colSpan={3}
                    className="col-span-2 text-sm text-muted-foreground"
                  >
                    {expired ? 'Expired' : 'Invited'} ·{' '}
                    {formatDayMonthYear(expired ? invite.expiresAt : invite.createdAt)}
                  </DataTableCell>
                  <DataTableCell actions className="col-start-2 row-start-1">
                    {can('invitation.resend') || can('invitation.cancel') ? (
                      <InvitationRowActions
                        invitationId={invite.id}
                        email={invite.email}
                        onChange={
                          actions.setReplacement &&
                          can('invitation.create') &&
                          can('invitation.cancel')
                            ? () => actions.setReplacement?.(managerReplacement(invite))
                            : undefined
                        }
                        expired={expired}
                        resendAction={
                          can('invitation.resend') ? actions.resendMutation : null
                        }
                        cancelAction={
                          can('invitation.cancel') ? actions.cancelMutation : null
                        }
                      />
                    ) : null}
                  </DataTableCell>
                </DataTableRow>
              )
            })
          : null}
      </DataTableBody>
    </DataTable>
  )
  return (
    <section aria-label="Managers" className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <SectionTitle>Managers</SectionTitle>
        <p className="text-sm text-muted-foreground">
          They answer reviews and run this property.
        </p>
        <div className="min-w-0 md:ml-auto">{reviewAlerts}</div>
      </div>
      {table}
    </section>
  )
}

export function ManagersUnavailable({
  retrying,
  onRetry,
}: Readonly<{ retrying: boolean; onRetry: () => void }>) {
  return (
    <RegionError
      message="Managers could not be loaded."
      retrying={retrying}
      onRetry={onRetry}
    />
  )
}
