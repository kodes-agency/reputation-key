import { type ReactNode, useState } from 'react'
import { ArrowRight, Hotel, Users } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { StaffAccountsProvider } from '../accounts/staff-accounts-provider'
import { StaffAccountsList } from '../accounts/staff-accounts-list'
import { useStaffAccounts } from '../accounts/staff-accounts-context'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import { PageShell } from '#/components/layout/page-shell'
import { AddAction } from '#/components/ui/add-action'
import { Button } from '#/components/ui/button'
import { EmptyState } from '#/components/ui/empty-state'
import type { StaffMember } from '../accounts/staff-account-view'
import type { ReplaceInviteTarget } from '#/contexts/identity/members/ui/invite-member-form'
import type { RoleChangeTarget } from '#/contexts/identity/members/ui/change-role-dialog'
import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import { AddPerson } from './add-person'

export type PeoplePageProps = Readonly<{
  propertyId: string
  propertyName: string
  startWithRoles?: boolean
  managers?: ReactNode
  managerIds?: ReadonlySet<string>
  admins?: readonly string[]
  allProperties?: boolean
  onReplace?: (target: ReplaceInviteTarget) => void
  onPromote?: (member: RoleChangeTarget) => void
  onInvite?: (role: BetaInteractiveRole) => void
}>

function TeamHeader({
  propertyId,
  propertyName,
  allProperties,
  onAdd,
}: Pick<PeoplePageProps, 'propertyId' | 'propertyName' | 'allProperties'> &
  Readonly<{ onAdd: (() => void) | undefined }>) {
  return (
    <PageHeader
      title="Team"
      breadcrumbs={trailCrumbs('property', { propertyId, propertyName }, NAV_LABEL.staff)}
      titleAside={
        <span className="hidden min-w-0 items-center gap-2 text-sm md:flex">
          <Hotel aria-hidden className="size-4 shrink-0" />
          People at {propertyName}
        </span>
      }
      actions={
        <>
          {allProperties ? (
            <Button asChild variant="ghost">
              <Link to="/settings/members">
                Team, all properties <ArrowRight aria-hidden />
              </Link>
            </Button>
          ) : null}
          {onAdd ? <AddAction onClick={onAdd}>Add person</AddAction> : null}
        </>
      }
    />
  )
}

function PeoplePageBody({
  propertyId,
  startWithRoles = false,
  propertyName,
  managers,
  managerIds,
  admins,
  allProperties,
  onPromote,
  onReplace,
  onInvite,
}: PeoplePageProps) {
  const accounts = useStaffAccounts()
  const [choosing, setChoosing] = useState(startWithRoles)
  const addStaff = accounts?.canInvite
    ? () => {
        setChoosing(false)
        accounts.openAdd()
      }
    : undefined
  const canAdd = Boolean(addStaff || onInvite)
  return (
    <PageShell tier="dashboard">
      {choosing && canAdd ? (
        <AddPerson
          back={() => setChoosing(false)}
          addStaff={addStaff}
          admins={admins ?? []}
          invite={
            onInvite
              ? (role) => {
                  setChoosing(false)
                  onInvite(role)
                }
              : undefined
          }
        />
      ) : (
        <>
          <TeamHeader
            propertyId={propertyId}
            propertyName={propertyName}
            allProperties={allProperties}
            onAdd={canAdd ? () => setChoosing(true) : undefined}
          />
          {managers}
          {accounts ? (
            <StaffAccountsList
              managerIds={managerIds}
              renderActions={(member) => (
                <StaffManagerAccess
                  member={member}
                  onPromote={onPromote}
                  onReplace={onReplace}
                />
              )}
            />
          ) : (
            <EmptyState icon={Users} title="Staff accounts are unavailable" />
          )}
        </>
      )}
    </PageShell>
  )
}
export function PeoplePage(props: PeoplePageProps) {
  return (
    <StaffAccountsProvider propertyId={props.propertyId}>
      <PeoplePageBody {...props} />
    </StaffAccountsProvider>
  )
}

function StaffManagerAccess({
  member,
  onPromote,
  onReplace,
}: Pick<PeoplePageProps, 'onPromote' | 'onReplace'> & Readonly<{ member: StaffMember }>) {
  const accounts = useStaffAccounts()
  const { email, access, displayName, portalId, participationId, staffMemberId } = member
  if (!accounts?.ready) return null
  const onClick =
    onPromote && staffMemberId && access === 'active'
      ? () =>
          onPromote({
            id: staffMemberId,
            name: displayName,
            role: 'Member',
            hasStaffCode: true,
          })
      : onReplace &&
          accounts.canRemove &&
          email &&
          portalId &&
          (access === 'invited' || access === 'invite_expired')
        ? () =>
            onReplace({
              email,
              role: 'PropertyManager',
              propertyIds: [accounts.propertyId],
              target: {
                kind: 'staff',
                participationId,
                propertyId: accounts.propertyId,
                portalId,
              },
            })
        : null
  return onClick ? (
    <Button variant="link" size="inline" touch onClick={onClick}>
      Give manager access
    </Button>
  ) : null
}
