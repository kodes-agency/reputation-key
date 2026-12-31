import { createFileRoute, Navigate } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import {
  queryOptions,
  useQuery,
  useSuspenseQuery,
  type QueryClient,
} from '@tanstack/react-query'
import { can } from '#/shared/domain/permissions'
import { isBetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import { listGoalPrograms } from '#/contexts/reporting/server/goal-programs'
import { goalsLiveQuery } from './-portal-goal-progress'
import { listPortalGroups } from '#/contexts/portal/server/portal-groups'
import { listPortals } from '#/contexts/portal/server/portals'
import type { GoalSubject } from '#/contexts/reporting/public-api'
import { goalKeys, portalKeys } from '#/shared/queries/query-keys'
import { propertyQuery } from '#/routes/-queries/route-queries'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import { goalAssignmentSubjectLabel } from '#/contexts/reporting/monthly-goals/ui/goal-assignment-subject-label'
import { portalNextStepOf } from '#/contexts/reporting/rating-goals/ui/rating-goal-portal-step'
import { PortalGoalResultsLinks } from '#/contexts/reporting/monthly-goals/ui/portal-goal-results-links'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { goalForResult, resolveGoalForResult } from './-goal-for-result'
import { RatingGoalPanel } from './-rating-goal-panel'
import { PortalGoalTable } from '#/contexts/reporting/monthly-goals/ui/portal-goal-table'
import { goalsCalendar } from '#/contexts/reporting/monthly-goals/ui/portal-goal-table-view'
import { useServedNow } from '#/components/hooks/served-clock'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import { PortalGoalPanel } from './-portal-goal-panel'
import { PortalGoalAddDoor } from './-portal-goal-add-host'
import { focusPortalGoalCardTitle } from '../../../../../contexts/reporting/monthly-goals/ui/portal-goal-sheet-host'
import { goalListSearchSchema } from './-goal-list-search'

const goalsQuery = (propertyId: string) =>
  queryOptions({
    queryKey: goalKeys.list({ propertyId, model: 'program' }),
    queryFn: () => listGoalPrograms({ data: { propertyId } }),
    staleTime: 30_000,
  })
const goalResultQuery = (
  propertyId: string,
  result: string | undefined,
  queryClient: QueryClient,
) => {
  const findResultGoal = async () => {
    if (result === undefined) return null
    const summary = await queryClient.ensureQueryData(goalsQuery(propertyId))
    return resolveGoalForResult(summary.programs, result, async () => {
      const queries = await import('./-portal-goal-queries')
      return (
        await queryClient.ensureQueryData(
          queries.portalGoalResultsQueries(propertyId, queryClient).goals,
        )
      ).programs
    })
  }
  return queryOptions({
    queryKey: [...goalKeys.list({ propertyId, model: 'program' }), 'result', result],
    queryFn: findResultGoal,
    staleTime: 30_000,
  })
}
const subjectNamesQuery = (propertyId: string) =>
  queryOptions({
    queryKey: portalKeys.goalSubjectNames(propertyId),
    queryFn: async () => {
      const [groups, portals] = await Promise.all([
        listPortalGroups({ data: { propertyId } }),
        listPortals({ data: { propertyId } }),
      ])
      return { groups: groups.groups, portals: portals.portals }
    },
  })

export const Route = createFileRoute('/_authenticated/properties/$propertyId/goals/')({
  staticData: {
    page: { title: 'Goals', tier: 'dashboard', under: 'property', loading: 'cards' },
  },
  beforeLoad: ({ context }) => {
    const { role } = context
    // Match both manager API gates before rendering: goal.read alone admits Staff,
    // whose loader would then fail after the page has committed.
    if (!can(role, 'goal.read') || !isBetaInteractiveRole(role)) {
      throw roleUnavailable('Goals', 'properties')
    }
  },
  validateSearch: goalListSearchSchema,
  loaderDeps: ({ search }) => ({ result: search.result }),
  loader: async ({ params: { propertyId }, context, deps }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(goalsQuery(propertyId)),
      context.queryClient.ensureQueryData(subjectNamesQuery(propertyId)),
      // Keep goal reads out of first paint and failures within their own section.
      import('./-goals-page-prefetch').then((prefetch) =>
        prefetch.prefetchGoalsPage(context.queryClient, propertyId, context.role),
      ),
    ])
    if (deps.result !== undefined) {
      await context.queryClient.ensureQueryData(
        goalResultQuery(propertyId, deps.result, context.queryClient),
      )
    }
  },
  component: GoalsRoute,
})

function GoalsRoute() {
  const { propertyId } = Route.useParams()
  const { queryClient } = Route.useRouteContext()
  const { view, result, start } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { can: canDo } = usePermissions()
  const { data: propData } = useSuspenseQuery(propertyQuery(propertyId))
  const { data } = useSuspenseQuery(goalsQuery(propertyId))
  const { data: subjectNames } = useSuspenseQuery(subjectNamesQuery(propertyId))
  const live = useQuery({ ...goalsLiveQuery(propertyId), retry: false })
  const now = useServedNow()
  const calendar = goalsCalendar(now, propData.property.timezone)
  const resultGoal = useQuery({
    ...goalResultQuery(propertyId, result, queryClient),
    enabled: result !== undefined,
  })
  const goalId =
    result === undefined
      ? null
      : (goalForResult(data.programs, result) ?? resultGoal.data ?? null)
  if (goalId !== null) {
    return (
      <Navigate
        to="/properties/$propertyId/goals/$goalId"
        params={{ propertyId, goalId }}
        replace
      />
    )
  }
  // The URL view affects only Google goals; ended Portal goals have their own page.
  const subjectName = (subject: GoalSubject) =>
    goalAssignmentSubjectLabel(
      subject,
      propData.property.name,
      subjectNames.groups,
      subjectNames.portals,
    )

  return (
    <PageShell tier="dashboard">
      <PageHeader
        title={calendar.title}
        meta={calendar.meta}
        actions={
          <>
            {canDo('goal.update') ? (
              <PortalGoalResultsLinks
                header
                propertyId={propertyId}
                programs={data.programs}
              />
            ) : null}
            {canDo('goal.create') ? (
              <PortalGoalAddDoor
                propertyId={propertyId}
                focusTitle={focusPortalGoalCardTitle}
              />
            ) : null}
          </>
        }
        breadcrumbs={trailCrumbs(
          'property',
          { propertyId, propertyName: propData.property.name },
          NAV_LABEL.goals,
        )}
      />

      <PortalGoalPanel
        propertyId={propertyId}
        overview={{
          propertyName: propData.property.name,
          rating: (
            <RatingGoalPanel
              propertyId={propertyId}
              timezone={propData.property.timezone}
              view={view}
              hasPortals={subjectNames.portals.length > 0}
              portalNextStep={portalNextStepOf(subjectNames.portals)}
              startOnArrival={start !== undefined}
              // Answered once: off the address, so a reload or Back does not open it again.
              onArrivalHandled={() =>
                void navigate({
                  search: (prev) => ({ ...prev, start: undefined }),
                  replace: true,
                })
              }
            />
          ),
        }}
        extras={(monthlyGoalId) => (
          <PortalGoalTable
            failure={
              hasFailed(live)
                ? { onRetry: () => void live.refetch(), retrying: isRetrying(live) }
                : undefined
            }
            propertyId={propertyId}
            goals={data.programs}
            monthlyGoalId={monthlyGoalId}
            month={calendar.month}
            now={now}
            timezone={propData.property.timezone}
            subjectName={subjectName}
            progress={
              live.isLoading ? undefined : live.isError ? [] : (live.data?.goals ?? [])
            }
          />
        )}
      />
    </PageShell>
  )
}
