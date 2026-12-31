import { tenantScope } from '#/shared/queries/tenant-scope'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
// Settings → Members: who can sign in to the Organization, what they can do and
// which properties they work. AccountAdmins invite people, change roles, edit a
// Property Manager's properties and remove members; a Property Manager only
// reads the list. Every action is permission-gated here and again inside the
// components and on the server (defense in depth).

import { SectionTitle } from '#/components/ui/section-title'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import {
  useQueries,
  useQuery,
  useSuspenseQuery,
  type UseQueryResult,
} from '@tanstack/react-query'
import { can } from '#/shared/domain/permissions'
import { hasRole } from '#/shared/domain/roles'
import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { AddAction } from '#/components/ui/add-action'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#/components/ui/dialog'
import {
  invitationsQuery,
  memberPropertyAccessQuery,
  useMemberActions,
} from '#/routes/_authenticated/settings/-member-actions'
import { ChangeRoleDialog } from '#/contexts/identity/members/ui/change-role-dialog'
import {
  InviteMemberForm,
  ReplaceInvitationDialog,
  managerReplacement,
} from '#/contexts/identity/members/ui/invite-member-form'
import {
  MemberTable,
  OtherSignIns,
  type PropertyRef,
} from '#/contexts/identity/members/ui/member-table'
import { InvitationTable } from '#/contexts/identity/members/ui/invitation-table'
import type { ListInvitationsOutput } from '#/contexts/identity/members/invitation.contracts'
import { MemberAccessReadError } from '#/contexts/identity/members/ui/member-access-sheet'
import {
  memberRowsWithProperties,
  propertyIdsByUser,
} from '#/contexts/identity/members/ui/member-rows'
import { membersQuery, propertiesQuery } from '#/routes/-queries/route-queries'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import { useStaffRosters } from '#/contexts/identity/staff/ui/accounts/staff-accounts-query'
import {
  directoryManagers,
  StaffDirectory,
} from '#/contexts/identity/staff/ui/people/team-directory'
import { responsibleManagersQuery } from '#/routes/_authenticated/properties/$propertyId/-settings-queries'
import { eligibleAssignments } from '#/contexts/property/responsibility/ui/selection'
import { MemberAccessContainer } from './-member-access-container'

const authRoute = getRouteApi('/_authenticated')
export const Route = createFileRoute('/_authenticated/settings/members')({
  staticData: { page: { title: 'Members', tier: 'narrow', under: 'settings' } },
  beforeLoad: ({ context }) => {
    const { role } = context
    if (!can(role, 'member.list')) throw roleUnavailable('Members', 'profile')
  },
  loader: async ({ context }) => {
    const { role } = context
    // Each read is issued only for a role the server would answer: a Property
    // Manager reads the member list and nothing about invitations or grants.
    await Promise.all([
      context.queryClient.ensureQueryData(membersQuery(tenantScope(context))),
      can(role, 'invitation.list')
        ? context.queryClient.ensureQueryData(invitationsQuery(tenantScope(context)))
        : null,
      can(role, 'member.update')
        ? context.queryClient.ensureQueryData(
            memberPropertyAccessQuery(tenantScope(context)),
          )
        : null,
    ])
    // An inviter may only assign roles at or below their own privilege level.
    // The safe role comes first: an invitation starts as a Property Manager.
    const allowedRoles: ReadonlyArray<BetaInteractiveRole> = hasRole(role, 'AccountAdmin')
      ? ['PropertyManager', 'AccountAdmin']
      : ['PropertyManager']
    return { allowedRoles }
  },
  // Members/invitations change only on mutation; refetch on invalidation.
  staleTime: 30_000,
  component: MembersSettingsRoute,
})

// The two lists have independent permissions. Both keep the property order,
// and a failed read leaves the corresponding staff or alert count unknown.
function useDirectoryProperties(propertyOptions: readonly PropertyRef[]) {
  const { can: canDo } = usePermissions()
  const directory =
    canDo('organization.update') && canDo('member.list') && propertyOptions.length > 1
  const staff = useStaffRosters(directory ? propertyOptions : [])
  const alerts = useQueries({
    queries:
      directory && canDo('property.read')
        ? propertyOptions.map((p) => responsibleManagersQuery(p.id))
        : [],
  })
  if (!directory) return null
  return propertyOptions.map((p, index) => ({
    ...p,
    members: staff[index]?.isSuccess ? staff[index].data.members : undefined,
    alerts: alerts[index]?.isSuccess
      ? eligibleAssignments(alerts[index].data)
      : undefined,
  }))
}

function useDirectoryGrants() {
  const { can } = usePermissions()
  const enabled = can('member.update')
  const { data } = useQuery({ ...memberPropertyAccessQuery(useTenantScope()), enabled })
  return enabled ? data : undefined
}

function DirectoryInvitations({
  read,
  actions,
}: Readonly<{
  read: UseQueryResult<ListInvitationsOutput>
  actions: Pick<
    ReturnType<typeof useMemberActions>,
    'openInvitation' | 'resendMutation' | 'cancelMutation'
  >
}>) {
  if (!read.isEnabled) return null
  return (
    <>
      {hasFailed(read) ? (
        <MemberAccessReadError
          access={false}
          invitations
          retrying={isRetrying(read)}
          onRetry={() => void read.refetch()}
        />
      ) : null}
      {read.data?.invitations.length ? (
        <section>
          <InvitationTable
            invitations={read.data.invitations}
            onChange={
              actions.openInvitation
                ? (invitation) => actions.openInvitation?.(managerReplacement(invitation))
                : undefined
            }
            resendAction={actions.resendMutation}
            cancelAction={actions.cancelMutation}
          />
        </section>
      ) : null}
    </>
  )
}

function MembersSettingsRoute() {
  const scope = useTenantScope()
  const { allowedRoles } = Route.useLoaderData()
  const { data: memberResult } = useSuspenseQuery(membersQuery(scope))
  const { user, reportUnexpectedFailure } = authRoute.useRouteContext()
  const { can: canDo } = usePermissions()
  // Invitations and grants are read only by the roles the server answers; the
  // loader primed both caches for an AccountAdmin, so these hit without a fetch.
  const invitationsResult = useQuery({
    ...invitationsQuery(scope),
    enabled: canDo('invitation.list'),
  })
  const accessResult = useDirectoryGrants()
  const { data: propsData } = useSuspenseQuery(propertiesQuery)
  const members = memberResult.members
  const { workspace } = partitionWorkspaceProperties(propsData.properties)
  const propertyOptions = workspace.map((p) => ({
    id: String(p.id),
    name: p.name,
  }))
  const memberRows = memberRowsWithProperties(
    members,
    accessResult?.access,
    propertyOptions,
  )
  const properties = useDirectoryProperties(propertyOptions)
  const directory = properties !== null
  const title = directory ? 'Team, all properties' : 'Members'
  const actions = useMemberActions(accessResult !== undefined, invitationsResult)
  const {
    replacement,
    inviteRole,
    openInvitation,
    closeInvitation,
    roleTarget,
    setRoleTarget,
    closeRoleEditor,
    accessTarget,
    accessEditorKey,
    closeAccessEditor,
    setAccessTarget,
    inviteMutation,
    updateRoleMutation,
    removeMemberMutation,
  } = actions
  const rowActions = {
    currentUserId: user.id,
    onChangeRole: setRoleTarget,
    onEditAccess: setAccessTarget,
    removeMemberAction: removeMemberMutation,
  }
  return (
    <>
      <PageHeader
        title={title}
        description={
          directory
            ? `Everyone who works at your ${properties.length} properties.`
            : 'Invite people, manage their roles and the properties they can work.'
        }
        breadcrumbs={trailCrumbs('settings', {}, title)}
        actions={
          canDo('invitation.create') ? (
            <Dialog
              open={inviteRole !== null}
              busy={inviteMutation.isPending}
              onOpenChange={(open) =>
                open ? openInvitation?.('PropertyManager') : closeInvitation()
              }
            >
              <DialogTrigger asChild>
                <AddAction disabled={!openInvitation}>Invite member</AddAction>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Invite a new member</DialogTitle>
                  <DialogDescription>
                    They'll receive an email with a link to join your organization.
                  </DialogDescription>
                </DialogHeader>
                <InviteMemberForm
                  mutation={inviteMutation}
                  allowedRoles={allowedRoles}
                  properties={propertyOptions}
                />
              </DialogContent>
            </Dialog>
          ) : null
        }
      />

      <div className="mt-6 flex flex-col gap-8">
        <section>
          <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <SectionTitle>{directory ? 'Managers' : 'Members'}</SectionTitle>
            {directory ? (
              <p className="text-sm text-muted-foreground">
                They answer reviews and run their properties.
              </p>
            ) : null}
          </div>
          <MemberTable
            {...rowActions}
            members={directory ? directoryManagers(memberRows, properties) : memberRows}
            showProperties={accessResult !== undefined}
          />
        </section>

        <DirectoryInvitations read={invitationsResult} actions={actions} />
        {directory ? (
          <>
            <StaffDirectory properties={properties} />
            <OtherSignIns {...rowActions} members={memberRows} />
          </>
        ) : null}
      </div>

      {canDo('invitation.create') && canDo('invitation.cancel') ? (
        <ReplaceInvitationDialog
          properties={propertyOptions}
          replacement={replacement}
          onClose={closeInvitation}
          mutation={inviteMutation}
          allowedRoles={allowedRoles}
        />
      ) : null}
      <ChangeRoleDialog
        properties={propertyOptions}
        member={roleTarget}
        onClose={closeRoleEditor}
        allowedRoles={allowedRoles}
        updateRoleAction={updateRoleMutation}
      />
      <MemberAccessContainer
        key={accessEditorKey}
        member={accessTarget}
        onClose={closeAccessEditor}
        properties={propertyOptions}
        propertyIdsByUser={propertyIdsByUser(accessResult?.access)}
        canRemove={canDo('member.delete')}
        removeMemberAction={removeMemberMutation}
        reportFailure={reportUnexpectedFailure}
      />
    </>
  )
}
