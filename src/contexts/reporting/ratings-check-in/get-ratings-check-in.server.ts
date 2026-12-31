// The Ratings check-in: one period of a Property's reviews and replies, and
// what Google showed, with an optional earlier period beside it. Windows end
// yesterday (whole Property-local days, like Google); today's new reviews come
// as their own line, counted from tomorrow.
//
// Every figure here is read live from what Review already serves, never stored:
// star counts per day, the replied count and typical reply time, the reply
// targets, and Google's shown numbers. Reply figures go only to a reader who
// may reply to reviews.
import type { InboxPublicApi } from '#/contexts/reputation/public-api'
import type {
  ReviewGoogleRatingReads,
  ReviewServingStats,
} from '#/contexts/reputation/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import { METRIC_VERSION_IDS } from '../readings/contracts'
import type {
  GovernedGoalMetricQuery,
  GovernedGoalMetricResult,
} from '../readings/query-goal-metric.server'
import { readingOf } from '../monthly-goals/goal-progress.server'
import { localDateOf, localMidnight } from '#/shared/domain/local-days'
import { canForContext } from '#/shared/domain/permissions'
import { mayUsePermissionOnProperties } from '#/shared/domain/property-access'
import {
  periodThroughLocalDate,
  planPeriod,
  type LocalDateWindow,
  type PeriodPlan,
} from '#/shared/domain/period/period-plan'
import {
  isComparing,
  type Period,
  type PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'
import { dashboardError } from '../domain/dashboard-errors'
import {
  bucketStarMixes,
  localWindowInstants,
  ratingsBuckets,
  reviewDaysOf,
  rowsWithin,
  singleDayWindow,
  starMixOf,
  starsListOf,
  weekStartsOnOf,
} from '../domain/ratings-check-in'
import { readShownNumbers } from '../domain/ratings-shown-number'
import {
  requirePropertyOverviewAccess,
  type DashboardPropertyAccess,
} from '../property-overview/dashboard-property-access.server'
import { RATINGS_PERIOD_PROFILE } from '#/shared/dashboard/ratings-search'
import {
  type RatingsCheckIn,
  type RatingsCheckInResult,
  type RatingsOnTime,
  type RatingsReplies,
  type RatingsReplyFigures,
} from './contracts'
import type { LoggerPort } from '#/shared/domain/logger.port'
import type { ReadRatingsPropertyFacts } from './property-facts.server'

export type GetRatingsCheckInInput = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  goalReadEnabled: boolean
  period: Period
  compare: PeriodCompareChoice
}>

export type GetRatingsCheckIn = (
  input: GetRatingsCheckInInput,
  ctx: AuthContext,
) => Promise<RatingsCheckInResult>

type Deps = Readonly<{
  logger: Pick<LoggerPort, 'warn'>
  queryGoalMetric: (
    query: GovernedGoalMetricQuery,
  ) => Promise<Pick<GovernedGoalMetricResult, 'state' | 'exactValue' | 'sampleCount'>>
  serving: Pick<
    ReviewServingStats,
    'getStarCountsByDay' | 'getReplyFigures' | 'getFirstReviewLocalDate'
  >
  shownNumbers: Pick<ReviewGoogleRatingReads, 'getShownNumberChanges'>
  inbox: Pick<InboxPublicApi, 'getGoogleReviewTargetAnalytics'>
  facts: ReadRatingsPropertyFacts
  propertyAccess: DashboardPropertyAccess
  clock: () => Date
}>

type Scope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  timezone: string
}>

// Read the same governed count as Goals. A historical Google period never
// moves the private total away from the property’s current month.
async function privateRatingsThisMonth(
  deps: Deps,
  ctx: AuthContext,
  scope: Scope,
  today: string,
  now: Date,
) {
  const allowed = await mayUsePermissionOnProperties(
    deps.propertyAccess,
    ctx,
    'goal.read',
    {
      organizationId: scope.organizationId,
      propertyIds: [scope.propertyId],
    },
  )
  if (!allowed) return undefined
  const periodStart = localMidnight(
    Number(today.slice(0, 4)),
    Number(today.slice(5, 7)),
    1,
    scope.timezone,
  )
  if (now <= periodStart) return null
  // A failure of this companion count can leave the Google figures intact.
  try {
    const result = await deps.queryGoalMetric({
      organizationId: scope.organizationId,
      propertyId: scope.propertyId,
      subject: { kind: 'property', propertyId: scope.propertyId },
      definitionVersionId: METRIC_VERSION_IDS.portalRatingCountGoal,
      periodStart,
      periodEnd: now,
    })
    const reading = readingOf(
      { metric: 'portal_rating_count', metricMinimumSample: 1 },
      result,
    )
    return reading.kind === 'live' ? reading.value : null
  } catch (error) {
    deps.logger.warn({ error }, 'Private rating count unavailable for the Ratings report')
    return null
  }
}

const isForbidden = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === 'forbidden'

/** The comparison window to read: only when the switch is on and the period offers one. */
function comparisonWindowOf(plan: PeriodPlan): LocalDateWindow | null {
  return isComparing(plan.compare) && plan.comparisonKind !== 'none'
    ? plan.comparison
    : null
}

/**
 * The star counts of the current window, the comparison and today in ONE read.
 * The reviews have no index on their review time, so every read walks the
 * Property's reviews: one read over the span from the earliest window to the end
 * of today, cut into its windows by local date, costs one walk instead of three.
 */
async function starRowsOf(
  deps: Deps,
  scope: Scope,
  windows: readonly LocalDateWindow[],
  todayLocalDate: string,
) {
  const first = windows.reduce((a, b) => (b.startLocalDate < a.startLocalDate ? b : a))
  const span: LocalDateWindow = {
    startLocalDate: first.startLocalDate,
    endLocalDate: todayLocalDate,
    dayCount: 0,
  }
  const { from, to } = localWindowInstants(span, scope.timezone)
  return deps.serving.getStarCountsByDay(scope.organizationId, scope.propertyId, from, to)
}

/** The Organization's reply target result for the window; a reader without access sees none. */
async function onTimeOf(
  deps: Deps,
  scope: Scope,
  ctx: AuthContext,
  window: LocalDateWindow,
): Promise<Readonly<{ onTime: RatingsOnTime; targetMinutes: number | null }>> {
  try {
    const analytics = await deps.inbox.getGoogleReviewTargetAnalytics(
      {
        propertyId: scope.propertyId,
        window: localWindowInstants(window, scope.timezone),
      },
      ctx,
    )
    return {
      targetMinutes: analytics.latestTargetMinutes,
      onTime:
        analytics.measuredCycleCount === 0
          ? { status: 'not_measured' }
          : {
              status: 'measured',
              onTime: analytics.respondedOnTimeCount,
              late: analytics.respondedLateCount,
            },
    }
  } catch (error) {
    if (!isForbidden(error)) throw error
    return { onTime: { status: 'unavailable' }, targetMinutes: null }
  }
}

async function replyFiguresOf(
  deps: Deps,
  scope: Scope,
  ctx: AuthContext,
  window: LocalDateWindow,
): Promise<Readonly<{ figures: RatingsReplyFigures; targetMinutes: number | null }>> {
  const { from, to } = localWindowInstants(window, scope.timezone)
  const [served, target] = await Promise.all([
    deps.serving.getReplyFigures(scope.organizationId, scope.propertyId, from, to),
    onTimeOf(deps, scope, ctx, window),
  ])
  return {
    targetMinutes: target.targetMinutes,
    figures: {
      reviews: served.totalReviews,
      replied: served.repliedCount,
      medianReplyHours: served.medianReplyHours,
      timedReplies: served.medianTimedCount,
      onTime: target.onTime,
    },
  }
}

async function repliesOf(
  deps: Deps,
  scope: Scope,
  ctx: AuthContext,
  current: LocalDateWindow,
  comparison: LocalDateWindow | null,
): Promise<RatingsReplies> {
  if (!canForContext(ctx, 'reply.manage')) return { status: 'hidden' }
  const [now, before] = await Promise.all([
    replyFiguresOf(deps, scope, ctx, current),
    comparison ? replyFiguresOf(deps, scope, ctx, comparison) : null,
  ])
  return {
    status: 'ready',
    targetMinutes: now.targetMinutes,
    current: now.figures,
    comparison: before?.figures ?? null,
  }
}

/**
 * Google's shown numbers are read once, from the earlier of the comparison's end
 * and the window's start, so the one read answers the step line, the number in
 * force when the window opened and the number the comparison ends on.
 */
async function shownOf(
  deps: Deps,
  scope: Scope,
  plan: PeriodPlan,
  comparison: LocalDateWindow | null,
) {
  const window = localWindowInstants(plan.current, scope.timezone)
  const comparisonAt = comparison
    ? localWindowInstants(comparison, scope.timezone).to
    : null
  const since =
    comparisonAt !== null && comparisonAt < window.from ? comparisonAt : window.from
  const records = await deps.shownNumbers.getShownNumberChanges(
    scope.organizationId,
    scope.propertyId,
    since,
  )
  return readShownNumbers({
    records,
    timezone: scope.timezone,
    windowFrom: window.from,
    windowTo: window.to,
    comparison:
      comparisonAt !== null
        ? { at: comparisonAt }
        : isComparing(plan.compare)
          ? 'unavailable'
          : 'off',
  })
}

export const getRatingsCheckIn =
  (deps: Deps): GetRatingsCheckIn =>
  async (input, ctx) => {
    const { organizationId, propertyId } = input
    await requirePropertyOverviewAccess(deps.propertyAccess, ctx, {
      organizationId,
      propertyIds: [propertyId],
    })
    const facts = await deps.facts(organizationId, propertyId)
    if (facts === null) throw dashboardError('not_found', 'Property not found')
    const scope: Scope = { organizationId, propertyId, timezone: facts.timezone }

    const now = deps.clock()
    const throughLocalDate = periodThroughLocalDate(
      now,
      facts.timezone,
      RATINGS_PERIOD_PROFILE,
    )
    const dataStartLocalDate = await deps.serving.getFirstReviewLocalDate(
      organizationId,
      propertyId,
    )
    const outcome = planPeriod({
      period: input.period,
      compare: input.compare,
      throughLocalDate,
      profile: RATINGS_PERIOD_PROFILE,
      dataStartLocalDate,
    })
    if (outcome.status === 'out_of_range') {
      return { status: 'out_of_range', throughLocalDate, dataStartLocalDate }
    }
    const { plan } = outcome
    const comparison = comparisonWindowOf(plan)
    const weekStartsOn = weekStartsOnOf(facts.countryCode)
    const todayLocalDate = localDateOf(now, facts.timezone)

    const [starRows, replies, shown, privateRatings] = await Promise.all([
      starRowsOf(
        deps,
        scope,
        comparison ? [plan.current, comparison] : [plan.current],
        todayLocalDate,
      ),
      repliesOf(deps, scope, ctx, plan.current, comparison),
      shownOf(deps, scope, plan, comparison),
      input.goalReadEnabled
        ? privateRatingsThisMonth(deps, ctx, scope, todayLocalDate, now)
        : undefined,
    ])
    const currentRows = rowsWithin(starRows, plan.current)
    const comparisonRows = comparison ? rowsWithin(starRows, comparison) : null
    const todayRows = rowsWithin(starRows, singleDayWindow(todayLocalDate))
    const buckets = (window: LocalDateWindow) =>
      bucketStarMixes(starRows, ratingsBuckets(window, plan.kind, weekStartsOn)).map(
        ({ bucket, stars }) => ({ ...bucket, stars }),
      )

    const report: RatingsCheckIn = {
      period: {
        key: plan.key,
        kind: plan.kind,
        compare: plan.compare,
        comparisonKind: plan.comparisonKind,
        monthInProgress: plan.monthInProgress,
        throughLocalDate: plan.throughLocalDate,
        current: plan.current,
        comparison,
      },
      timezone: facts.timezone,
      weekStartsOn,
      today: { localDate: todayLocalDate, stars: starsListOf(starMixOf(todayRows)) },
      stars: {
        current: starMixOf(currentRows),
        comparison: comparisonRows ? starMixOf(comparisonRows) : null,
      },
      bars: buckets(plan.current),
      comparisonBars: comparison ? buckets(comparison) : null,
      dataStartLocalDate,
      reviewDays: reviewDaysOf(currentRows),
      written: currentRows.reduce((sum, row) => sum + row.written, 0),
      ...(privateRatings === undefined ? {} : { privateRatings }),
      replies,
      shown,
    }
    return { status: 'ready', report }
  }
