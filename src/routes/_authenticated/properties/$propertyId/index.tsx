import { createFileRoute } from '@tanstack/react-router'
import { queryOptions, useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { getPropertyOverviewFn } from '#/contexts/reporting/server/dashboard'
import {
  getPropertyGooglePerformance,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import { getGuestVoiceV2Fn } from '#/contexts/ai/server/guest-voice-v2'
import { PropertyOverview } from '#/components/features/property/property-overview'
import { dashboardKeys, goalKeys } from '#/shared/queries/query-keys'
import { retainedAccess } from '#/components/layout/route-query-cache'
import { primeWithinGrace } from '#/routes/-queries/prime-within-grace'
import { propertyQuery, propertySetupQuery } from '#/routes/-queries/route-queries'
import { PropertySetupStrip } from '#/components/features/property-setup/property-setup-strip'
import { ratingGoalNotNowChosen } from '#/components/features/property-setup/property-setup-steps'
import { countBlockedPortals } from '#/components/features/portal/portal-overview/portal-attention'
import type { PortalCheck } from '#/contexts/reporting/property-overview/ui/daily-priority'
import { briefRefreshFailed } from '#/contexts/reporting/property-overview/ui/brief-dashboard'
import {
  portalNextStepOf,
  type PortalNextStep,
} from '#/contexts/reporting/rating-goals/ui/rating-goal-portal-step'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { can } from '#/shared/domain/permissions'
import { portalOverviewQuery } from './portals/-portal-overview-data'
import { OverviewRatingGoal } from './goals/-rating-goal-overview'
import { OverviewPortalGoal } from './goals/-portal-goal-overview'
import { useRatingGoalNotNow } from './goals/-rating-goal-not-now'
import type { OverviewRange } from '#/contexts/reporting/property-overview/contracts'

/**
 * Overview has no range control and no `?range=` (redesign row 5): it reads two
 * fixed windows and shows each tile's identity beside its pulse. Two entries of
 * one read model, both cached 60 s and both primed by the loader — no new
 * contract, and the topic pages' own ranges stay separate cache entries. Only
 * the all-time read carries what has no window: Google's own numbers and the
 * reviews waiting for a reply.
 */
const LIFETIME: OverviewRange = 'all'
const PULSE: OverviewRange = '28d'

const overviewQuery = (propertyId: string, timeRange: OverviewRange) =>
  queryOptions({
    ...retainedAccess,
    queryKey: dashboardKeys.property({ propertyId, timeRange }),
    queryFn: async ({ signal }) => {
      // The loader may wait across a property midnight. Completion time
      // alone would then make yesterday’s dashboard look fresh.
      const startedAt = Date.now()
      const overview = await getPropertyOverviewFn({
        data: { propertyId, timeRange },
        signal,
      })
      return { ...overview, startedAt }
    },
    staleTime: 60_000,
  })

/**
 * How long the Overview waits for its side reads once its own reads are in: the
 * setup strip and the goals (the Google rating goal and the Monthly portal
 * goal), read together beside them, so it waits for the slowest, never longer.
 * They are usually there by then, so nothing below them moves; a slower one
 * never holds the page: in the browser it goes on in the background, and on the
 * server it is dropped (`primeWithinGrace`) and read again after hydration.
 */
const RATING_GOAL_GRACE_MS = 300

export const Route = createFileRoute('/_authenticated/properties/$propertyId/')({
  staticData: {
    page: { title: 'Overview', tier: 'dashboard', under: 'property', headerLines: 0 },
  },
  staleTime: 60_000,
  loader: async ({ params: { propertyId }, context }) => {
    const { role, capabilities } = context
    // The Google rating goal and the Monthly portal goal, from one module
    // fetched on demand so their reads stay out of first paint (the Goals
    // page's, which also primes the Overview); a failed read
    // leaves its goal out, no more.
    const goal =
      can(role, 'goal.read') && capabilities.allowed.includes('goal.use')
        ? import('./goals/-goals-page-prefetch')
            .then((prefetch) =>
              prefetch.prefetchOverviewGoals(context.queryClient, propertyId, role),
            )
            .catch(() => undefined)
        : null
    // The setup strip and the goal prompt read this, and drew nothing until it
    // arrived, so the sections below them jumped down (a 170 px shift, the
    // page's whole cold layout shift). Read with the page, so the strip is in
    // the first paint. It is a side read: a failure (no retry, so it does not
    // hold the page) leaves the strip to its own read, never the page in an
    // error, and a slow one waits no longer than the goals do.
    const setupRead = propertySetupQuery(propertyId)
    const setup = context.queryClient.prefetchQuery({ ...setupRead, retry: false })
    await Promise.all([
      context.queryClient.ensureQueryData(overviewQuery(propertyId, LIFETIME)),
      context.queryClient.ensureQueryData(overviewQuery(propertyId, PULSE)),
    ])
    // Neither side read rejects (a failure is caught or settled above). The keys
    // name this loader's own side reads: the setup, and the two goals' families
    // (the module that starts them loads on demand). On the server whatever of
    // them is still pending when the grace ends is dropped, not streamed.
    await primeWithinGrace(
      context.queryClient,
      Promise.all([setup, goal]),
      [
        setupRead.queryKey,
        goalKeys.ratingGoal(propertyId),
        goalKeys.portalGoal(propertyId),
      ],
      RATING_GOAL_GRACE_MS,
    )
  },
  component: PropertyOverviewRoute,
})

function PropertyOverviewRoute() {
  const { propertyId } = Route.useParams()
  const { data: propData } = useSuspenseQuery(propertyQuery(propertyId))
  const lifetime = useSuspenseQuery(overviewQuery(propertyId, LIFETIME))
  const pulse = useSuspenseQuery(overviewQuery(propertyId, PULSE))
  const { data: setup } = useQuery(propertySetupQuery(propertyId))
  const portals = usePortalSummary(propertyId)
  const goals = useGoalsShown()
  const notNow = useRatingGoalNotNow(propertyId)

  return (
    <PropertyOverview
      key={propertyId}
      property={propData.property}
      propertyId={propertyId}
      readStartedAt={Math.min(lifetime.data.startedAt, pulse.data.startedAt)}
      refreshFailed={briefRefreshFailed(lifetime, pulse)}
      lifetime={lifetime.data.dashboard}
      pulse={pulse.data.dashboard}
      google={lifetime.data.google}
      // Attention is a standing count, not a windowed one — the all-time read
      // carries the same signals, so the pulse read's copy is redundant.
      signals={lifetime.data.signals}
      awaitingReply={lifetime.data.awaitingReply}
      blockedPortals={portals.blocked}
      setupStrip={
        <PropertySetupStrip
          compact
          propertyId={propertyId}
          setup={setup}
          ratingGoalNotNow={notNow}
        />
      }
      ratingGoal={
        goals ? (
          <OverviewRatingGoal
            propertyId={propertyId}
            propertyName={propData.property.name}
            timezone={propData.property.timezone}
            portalNextStep={portals.nextStep}
            notNowChosen={ratingGoalNotNowChosen(setup)}
          />
        ) : null
      }
      portalGoal={goals ? <OverviewPortalGoal propertyId={propertyId} /> : null}
      guestVoiceFns={{ getGuestVoice: getGuestVoiceV2Fn }}
      profileViewsFns={{
        getPerformance: getPropertyGooglePerformance,
        renewLease: renewPropertyGooglePerformanceLease,
      }}
    />
  )
}

/**
 * How many portals guests cannot use, for the Daily brief, and the rating
 * goal wizard's one next step: the monthly portal goal once one is live, else a
 * first Portal. A side read, never a reason to hold the page: a reader who may
 * not read portals (or whose portal read is off) is not asked, and a failed read
 * is a note in the brief rather than an error page; the step is then the goal's
 * card, which is never a dead end. It is the Portals page's own read, so the two
 * share one cache entry.
 */
function usePortalSummary(
  propertyId: string,
): Readonly<{ blocked: PortalCheck; nextStep: PortalNextStep }> {
  const { can } = usePermissions()
  const { has } = useCapabilities()
  const enabled = can('portal.read') && has('portal.read')
  const { data, isError } = useQuery({
    ...portalOverviewQuery(propertyId),
    enabled,
    retry: false,
  })
  if (!enabled) return { blocked: 0, nextStep: 'see' }
  if (isError) return { blocked: 'unavailable', nextStep: 'see' }
  if (!data) return { blocked: 'checking', nextStep: 'see' }
  return {
    blocked: countBlockedPortals(data.portals),
    nextStep: portalNextStepOf(data.portals),
  }
}

/**
 * The goals are the viewer's to see: `goal.read`, with Goals on. The Monthly
 * portal goal's slot asks `goal.create` of its own.
 */
function useGoalsShown(): boolean {
  const { can } = usePermissions()
  const { has } = useCapabilities()
  return can('goal.read') && has('goal.use')
}
