import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import {
  NotificationRecipients,
  PrivateFeedbackRecipients,
  RecipientReadStatus,
  type FeedbackRecipients,
} from '#/contexts/feed/preferences/ui/notification-recipients'
import { membersQuery } from '#/routes/-queries/route-queries'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { responsibleManagersQuery } from './properties/$propertyId/-settings-queries'
import { portalOverviewQuery } from './properties/$propertyId/portals/-portal-overview-data'
import type { listMembers } from '#/contexts/identity/server/organizations.query'
import type { listPortalOverview } from '#/contexts/portal/server/portals'
import type { listPropertyResponsibleManagers } from '#/contexts/property/server/property-responsible-managers'

type Overview = Awaited<ReturnType<typeof listPortalOverview>>

function portalNote(row: Overview['portals'][number]) {
  if (row.publicationState === 'draft') return 'Draft portal'
  if (row.publicationState === 'disabled') return 'Paused portal'
  if (row.skipPrivateRating) return 'Set to skip private ratings'
  return undefined
}

function feedbackRecipients(
  propertyId: string,
  portals: UseQueryResult<Overview>,
  recipients: (ids: readonly string[]) => string,
): FeedbackRecipients {
  if (hasFailed(portals)) {
    return {
      status: 'failed',
      retrying: isRetrying(portals),
      onRetry: () => void portals.refetch(),
    }
  }
  if (!portals.data) return { status: 'loading' }
  return {
    status: 'ready',
    portals: portals.data.portals
      .filter(
        (row) => row.propertyId === propertyId && row.publicationState !== 'archived',
      )
      .map((row) => ({
        portalId: row.portalId,
        name: row.name,
        recipients: recipients(row.responsibleManagerUserIds),
        note: portalNote(row),
      })),
  }
}

// Assignments can outlive a manager's access. Check eligibility for both review
// and portal alerts, and only name people when the directory is available.
function recipientLabels(
  userId: string,
  managers: Awaited<ReturnType<typeof listPropertyResponsibleManagers>>,
  directory: Awaited<ReturnType<typeof listMembers>> | undefined,
) {
  const names = new Map(
    directory
      ? directory.members
          .filter((row) => row.role === 'AccountAdmin' || row.role === 'PropertyManager')
          .map((row) => [row.userId, row.name])
      : [],
  )
  const eligible = new Map(managers.eligibleManagers.map((row) => [row.userId, row.role]))
  return (ids: readonly string[]) => {
    const assigned = ids.filter((id) => eligible.has(id))
    if (!assigned.length) {
      return eligible.get(userId) === 'AccountAdmin'
        ? 'Account admins by default (including you)'
        : 'Account admins by default'
    }
    const others = assigned.filter((id) => id !== userId)
    const personal = assigned.includes(userId)
    if (!directory) {
      if (!others.length) return 'You'
      return personal ? 'You and other managers' : 'Other managers'
    }
    const labels = others.map((id) => names.get(id)?.trim() || 'Another manager')
    if (personal) labels.unshift('You')
    return labels.join(', ')
  }
}

function useRecipientQueries(propertyId: string) {
  const { can } = usePermissions()
  const { has } = useCapabilities()
  const scope = useTenantScope()
  const canRead = can('property.read')
  const canOpenTeam = canRead && can('member.list')
  const canReadPortals = canRead && can('portal.read') && has('portal.read')
  const managers = useQuery({ ...responsibleManagersQuery(propertyId), enabled: canRead })
  const members = useQuery({ ...membersQuery(scope), enabled: canOpenTeam })
  const portals = useQuery({
    ...portalOverviewQuery(propertyId),
    enabled: canReadPortals,
  })
  // Disabled queries can still carry cached data from a previous permission set.
  return {
    userId: scope.userId,
    managers: canRead ? managers : undefined,
    directory: canOpenTeam ? members : undefined,
    portals: canReadPortals ? portals : undefined,
  }
}

/** Team already shows the property selection beside the manager list. */
export function AlertRecipients({
  propertyId,
  feedbackOnly = false,
}: Readonly<{ propertyId: string; feedbackOnly?: boolean }>) {
  const { userId, managers, directory, portals } = useRecipientQueries(propertyId)
  if (!managers || (feedbackOnly && !portals)) return null
  const failed = [managers, ...(directory ? [directory] : [])].filter(hasFailed)
  if (failed.length) {
    return (
      <RecipientReadStatus
        read={{
          status: 'failed',
          retrying: isRetrying(failed),
          onRetry: () => failed.forEach((read) => void read.refetch()),
        }}
      />
    )
  }
  if (!managers.data || (directory && !directory.data)) {
    return <RecipientReadStatus read={{ status: 'loading' }} />
  }

  const recipients = recipientLabels(userId, managers.data, directory?.data)
  const feedback = portals
    ? feedbackRecipients(propertyId, portals, recipients)
    : undefined
  if (feedbackOnly)
    return feedback ? (
      <PrivateFeedbackRecipients feedback={feedback} defaultOpen={false} />
    ) : null
  return (
    <NotificationRecipients
      propertyId={propertyId}
      canOpenTeam={!!directory}
      review={recipients(managers.data.assignments.map((row) => row.userId))}
      feedback={feedback}
    />
  )
}
