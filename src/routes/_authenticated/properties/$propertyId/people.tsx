import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { can } from '#/shared/domain/permissions'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { isUnavailableRead } from '#/shared/security/expected-refusal'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import { PeoplePage } from '#/contexts/identity/staff/ui/people/people-page'
import {
  TeamManagers,
  ManagersUnavailable,
  teamRoster,
} from '#/contexts/identity/staff/ui/people/team-managers'
import { peopleSearchSchema } from '#/contexts/identity/staff/ui/people/people-search-schema'
import { gateControlledRoute } from '#/shared/shell-context/remembered-route-gate'
import {
  propertyQuery,
  membersQuery,
  propertiesQuery,
} from '#/routes/-queries/route-queries'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { usePermissions } from '#/shared/hooks/usePermissions'
import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import {
  useMemberActions,
  invitationsQuery,
  memberPropertyAccessQuery,
} from '#/routes/_authenticated/settings/-member-actions'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '#/components/ui/dialog'
import { MemberAccessReadError } from '#/contexts/identity/members/ui/member-access-sheet'
import { ChangeRoleDialog } from '#/contexts/identity/members/ui/change-role-dialog'
import {
  InviteMemberForm,
  ReplaceInvitationDialog,
} from '#/contexts/identity/members/ui/invite-member-form'
import { propertyIdsByUser } from '#/contexts/identity/members/ui/member-rows'
import { roleLabel } from '#/contexts/identity/members/ui/role-utils'
import { MemberAccessContainer } from '#/routes/_authenticated/settings/-member-access-container'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import { ReviewAlerts } from './-review-alerts'
import { AlertRecipients } from '#/routes/_authenticated/-alert-recipients'
import { responsibleManagersQuery } from './-settings-queries'

export const Route = createFileRoute('/_authenticated/properties/$propertyId/people')({
  staticData: {
    page: {
      title: 'Team',
      tier: 'dashboard',
      under: 'property',
      loading: 'list',
      headerLines: 0,
    },
  },
  beforeLoad: async ({ context }) => {
    // Manager access remains available when the staff capability is paused.
    if (can(context.role, 'member.list')) return
    if (!can(context.role, 'staff.read')) throw roleUnavailable('Team', 'properties')
    await gateControlledRoute({
      context,
      data: { capability: 'staff.accounts', featureLabel: 'Staff' },
    })
  },
  validateSearch: (search: Record<string, unknown>) => peopleSearchSchema.parse(search),
  component: PeopleRoute,
})

function PeopleRoute() {
  const guided = Route.useSearch().setup === 'invite'
  const { propertyId } = Route.useParams()
  const { data } = useSuspenseQuery(propertyQuery(propertyId))
  const { can: allowed } = usePermissions()
  // Switching properties closes the previous property's dialogs and clears selection.
  return allowed('member.list') ? (
    <PropertyTeam
      key={propertyId}
      propertyId={propertyId}
      propertyName={data.property.name}
    />
  ) : (
    <PeoplePage
      startWithRoles={guided}
      key={propertyId}
      propertyId={propertyId}
      propertyName={data.property.name}
    />
  )
}

function useManagerRoster(propertyId: string) {
  const scope = useTenantScope()
  const { can: allowed } = usePermissions()
  const canListInvitations = allowed('invitation.list')
  const members = useQuery(membersQuery(scope))
  const responsible = useQuery(responsibleManagersQuery(propertyId))
  const invitations = useQuery({
    ...invitationsQuery(scope),
    enabled: canListInvitations,
  })
  const roster = teamRoster(
    propertyId,
    members.data?.members ?? [],
    responsible.data?.eligibleManagers ?? [],
    canListInvitations ? (invitations.data?.invitations ?? []) : [],
  )
  const failed = hasFailed(members) || hasFailed(responsible)
  const refused = [members.error, responsible.error].some(isUnavailableRead)
  return {
    directory:
      !refused && members.data && responsible.data
        ? { members: members.data.members, responsible: responsible.data }
        : undefined,
    roster,
    failed,
    retrying: members.isFetching || responsible.isFetching,
    retry() {
      void members.refetch()
      void responsible.refetch()
    },
    invitations,
    managerIds: failed ? undefined : roster.managerIds,
    admins: failed
      ? []
      : roster.managers
          .filter((row) => row.role === 'AccountAdmin')
          .map((row) => row.name),
  }
}

function useTeamAccess(propertyId: string) {
  const scope = useTenantScope()
  const { can: allowed } = usePermissions()
  const invite = allowed('invitation.create')
  const change = allowed('member.update')
  const manageOrganization = allowed('organization.update')
  const grants = useQuery({ ...memberPropertyAccessQuery(scope), enabled: change })
  const properties = useQuery({
    ...propertiesQuery,
    enabled: invite || change || manageOrganization,
  })
  const available = !isUnavailableRead(properties.error) && properties.data
  const { workspace } = partitionWorkspaceProperties(
    available ? available.properties : [],
  )
  const options = workspace.map((p) => ({ id: String(p.id), name: p.name }))
  const inWorkspace = options.some((p) => p.id === propertyId)
  const canInvite = invite && inWorkspace
  return {
    options,
    change,
    canInvite,
    canReplace: canInvite && allowed('invitation.cancel'),
    canPromote: change && inWorkspace,
    canRemove: allowed('member.delete'),
    allProperties: manageOrganization && options.length > 1,
    // Keep an open sheet mounted across a transient refresh failure. Only
    // offer a new edit once both reads have succeeded.
    canEditAccess: change && grants.isSuccess && properties.isSuccess,
    propertyAccess:
      available && !isUnavailableRead(grants.error) ? grants.data?.access : undefined,
    failures: [grants, properties].filter((read) => read.isEnabled && hasFailed(read)),
  }
}

const inviteTitle: Record<BetaInteractiveRole, string> = {
  PropertyManager: 'Add a manager',
  AccountAdmin: `Add an ${roleLabel('AccountAdmin')}`,
}

function useTeamEditors(
  team: ReturnType<typeof useManagerRoster>,
  access: ReturnType<typeof useTeamAccess>,
) {
  const showAccess =
    !!team.directory && access.change && access.propertyAccess !== undefined
  const showRole = access.canPromote && !!team.directory
  const actions = useMemberActions(showAccess, team.invitations)
  // Keep the draft through an outage. Losing an editor's underlying data
  // ends the edit, so recovery cannot reopen it with stale choices.
  if (actions.inviteRole && !access.canInvite) actions.closeInvitation()
  if (actions.roleTarget && !showRole) actions.closeRoleEditor()
  if (actions.replacement && !access.canReplace) actions.closeInvitation()
  return {
    showAccess,
    showRole,
    actions,
    onInvite: access.canInvite ? actions.openInvitation : undefined,
    onReplace: access.canReplace ? actions.openInvitation : undefined,
    onPromote: showRole ? actions.setRoleTarget : undefined,
  }
}

function TeamReadErrors({
  team,
  access,
}: Readonly<{
  team: ReturnType<typeof useManagerRoster>
  access: ReturnType<typeof useTeamAccess>
}>) {
  const { invitations } = team
  const invitationsFailed = invitations.isEnabled && hasFailed(invitations)
  const failures = invitationsFailed ? [...access.failures, invitations] : access.failures
  if (!failures.length) return null
  return (
    <MemberAccessReadError
      access={access.failures.length > 0}
      invitations={invitationsFailed}
      retrying={isRetrying(failures)}
      onRetry={() => failures.forEach((read) => void read.refetch())}
    />
  )
}

function PropertyTeam({
  propertyId,
  propertyName,
}: Readonly<{ propertyId: string; propertyName: string }>) {
  const { user, reportUnexpectedFailure } = Route.useRouteContext()
  const guided = Route.useSearch().setup === 'invite'
  const team = useManagerRoster(propertyId)
  const { directory, roster } = team
  const access = useTeamAccess(propertyId)
  const { options } = access
  const editors = useTeamEditors(team, access)
  const { actions } = editors
  const role = actions.inviteRole
  const unavailable = team.failed ? (
    <ManagersUnavailable retrying={team.retrying} onRetry={team.retry} />
  ) : null
  const managerGroup = directory ? (
    <TeamManagers
      roster={roster}
      refreshError={unavailable}
      propertyName={propertyName}
      assignments={directory.responsible.assignments}
      currentUserId={user.id}
      actions={{
        ...actions,
        setRoleTarget: editors.onPromote,
        setReplacement: editors.onReplace,
      }}
      canEditAccess={access.canEditAccess}
      reviewAlerts={
        <ReviewAlerts
          propertyId={propertyId}
          state={directory.responsible}
          members={directory.members}
          refreshError={unavailable}
        />
      }
    />
  ) : (
    (unavailable ?? <p role="status">Loading managers…</p>)
  )
  return (
    <>
      <PeoplePage
        startWithRoles={guided}
        propertyId={propertyId}
        propertyName={propertyName}
        managerIds={team.managerIds}
        admins={team.admins}
        managers={
          <>
            <TeamReadErrors team={team} access={access} />
            {managerGroup}
            {!team.failed && directory ? (
              <AlertRecipients propertyId={propertyId} feedbackOnly />
            ) : null}
          </>
        }
        allProperties={access.allProperties}
        onReplace={editors.onReplace}
        onPromote={editors.onPromote}
        onInvite={editors.onInvite}
      />
      {access.canInvite && role ? (
        <Dialog
          open
          busy={actions.inviteMutation.isPending}
          onOpenChange={(open) => {
            if (!open) actions.closeInvitation()
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{inviteTitle[role]}</DialogTitle>
              <DialogDescription>
                They’ll receive an email with a link to join your organization.
              </DialogDescription>
            </DialogHeader>
            <InviteMemberForm
              reviewBeforeSend={guided}
              allowedRoles={[role]}
              initialPropertyId={propertyId}
              properties={options}
              mutation={actions.inviteMutation}
            />
          </DialogContent>
        </Dialog>
      ) : null}
      {access.canReplace ? (
        <ReplaceInvitationDialog
          properties={options}
          replacement={actions.replacement}
          onClose={actions.closeInvitation}
          mutation={actions.inviteMutation}
          allowedRoles={['PropertyManager', 'AccountAdmin']}
        />
      ) : null}
      {editors.showRole ? (
        <ChangeRoleDialog
          properties={options}
          initialPropertyId={propertyId}
          member={actions.roleTarget}
          onClose={actions.closeRoleEditor}
          allowedRoles={['PropertyManager', 'AccountAdmin']}
          updateRoleAction={actions.updateRoleMutation}
        />
      ) : null}
      {editors.showAccess ? (
        <MemberAccessContainer
          key={actions.accessEditorKey}
          member={actions.accessTarget}
          onClose={actions.closeAccessEditor}
          properties={options}
          propertyIdsByUser={propertyIdsByUser(access.propertyAccess)}
          canRemove={access.canRemove}
          removeMemberAction={actions.removeMemberMutation}
          reportFailure={reportUnexpectedFailure}
        />
      ) : null}
    </>
  )
}
