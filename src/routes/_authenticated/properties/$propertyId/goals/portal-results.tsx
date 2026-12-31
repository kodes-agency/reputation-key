import { z } from 'zod/v4'
import { goalsLiveQuery } from './-portal-goal-progress'
import { withRunningFigures } from '#/contexts/reporting/monthly-goals/ui/portal-goal-results-grid-view'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import { useServedNow } from '#/components/hooks/served-clock'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
// Keep the results gate at goal.use and goal.update. Load shared reads on demand so no
// results query joins first paint.

import { Navigate, createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { can } from '#/shared/domain/permissions'
import { usePermissions } from '#/shared/hooks/usePermissions'
// From its own module, not the barrel: the barrel's modules would ride along.
import { buildGoalResultsMatrix } from '#/contexts/reporting/application/goal-results-matrix'
import { membersQuery, propertyQuery } from '#/routes/-queries/route-queries'
import { goalAssignmentSubjectLabel } from '#/contexts/reporting/monthly-goals/ui/goal-assignment-subject-label'
import { goalPersonNames } from '#/contexts/reporting/monthly-goals/ui/goal-target-marker'
import { PortalGoalResults } from '#/contexts/reporting/monthly-goals/ui/portal-goal-results'
import {
  endedPortalGoals,
  hasPortalGoalResults,
} from '#/contexts/reporting/monthly-goals/ui/portal-goal-results-view'
import { portalGoalResultsQueries } from './-portal-goal-queries'

const TITLE = 'Portal goal results'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/goals/portal-results',
)({
  validateSearch: z.object({
    monthResult: z.string().min(1).max(128).optional().catch(undefined),
    through: z
      .string()
      .regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/)
      .optional()
      .catch(undefined),
  }),
  staticData: { page: { title: TITLE, under: 'goals' } },
  // Of the built-in roles only the two interactive manager roles hold
  // `goal.update`, so the Member is answered here.
  beforeLoad: ({ context }) => {
    if (!can(context.role, 'goal.update')) {
      throw roleUnavailable(TITLE, 'properties')
    }
  },
  loader: async ({ params, context }) => {
    const queries = await import('./-portal-goal-queries')
    await queries.prefetchPortalGoalResults(context.queryClient, params.propertyId)
  },
  component: PortalGoalResultsRoute,
})

function PortalGoalResultsRoute() {
  const { propertyId } = Route.useParams()
  const { can: canDo } = usePermissions()
  const now = useServedNow()
  const queries = portalGoalResultsQueries(propertyId)
  const { data: propData } = useSuspenseQuery(propertyQuery(propertyId))
  const { data } = useSuspenseQuery(queries.goals)
  const { data: names } = useSuspenseQuery(queries.subjectNames)
  // Who changed a month's number, by name. A side read that never holds the
  // page back: until it is read, the change is told without one.
  const members = useQuery({
    ...membersQuery(useTenantScope()),
    enabled: canDo('member.list'),
    retry: false,
  })
  const progress = useQuery({
    ...goalsLiveQuery(propertyId),
    enabled: data.programs.some(({ program }) => program.status === 'active'),
    retry: false,
  })
  const { name } = propData.property
  const matrix = buildGoalResultsMatrix({
    programs: data.programs,
    property: { id: propertyId, name },
    portalGroups: names.groups,
    portals: names.portals,
  })
  const ended = endedPortalGoals(data.programs, {
    now,
    subjectName: (subject) =>
      goalAssignmentSubjectLabel(subject, name, names.groups, names.portals),
  })
  // Nothing to show yet: every way here appears only once there is, so this is
  // an address typed or kept from before. The Portal goals section says what
  // there is, and its title takes the focus.
  if (!hasPortalGoalResults({ matrix, ended })) {
    return (
      <Navigate
        to="/properties/$propertyId/goals"
        params={{ propertyId }}
        hash="portal-goals"
        state={{ focusPortalGoals: true }}
        replace
      />
    )
  }
  return (
    <PortalGoalResults
      propertyId={propertyId}
      propertyName={name}
      failure={
        hasFailed(progress)
          ? { onRetry: () => void progress.refetch(), retrying: isRetrying(progress) }
          : undefined
      }
      matrix={withRunningFigures(
        matrix,
        hasFailed(progress) ? undefined : progress.data?.goals,
        now,
      )}
      ended={ended}
      now={now}
      personName={goalPersonNames(members.data?.members)}
    />
  )
}
