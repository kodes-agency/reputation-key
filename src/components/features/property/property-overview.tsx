import { useServedNow } from '#/components/hooks/served-clock'
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from 'react'
import { localDateOf, localMidnight } from '#/shared/domain/local-days'
import { propertyWallClockAt } from '#/shared/domain/property-calendar'
import { Link } from '@tanstack/react-router'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { aiKeys, goalKeys, portalKeys } from '#/shared/queries/query-keys'
import type {
  AttentionSignals,
  DashboardData,
  GoogleNumbersView,
} from '#/contexts/reporting/public-api'
import { Button } from '#/components/ui/button'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import { DailyBrief } from '../../../contexts/reporting/property-overview/ui/daily-brief'
import { refreshBriefDashboard } from '../../../contexts/reporting/property-overview/ui/brief-dashboard'
import {
  AttentionBand,
  type AttentionBandProps,
} from '../../../contexts/reporting/property-overview/ui/attention-band'
import { OverviewTile, PULSE_COMPARISON_LABEL, TileCaption } from './overview-tile'
import {
  OverviewGuestVoiceContent,
  useOverviewGuestVoice,
  overviewReport,
  type OverviewGuestVoiceServerFns,
} from '../../../contexts/ai/guest-voice/ui/overview-guest-voice'
import { ReviewRow } from '../../../contexts/reporting/property-overview/ui/property-dashboard-review-row'
import {
  OverviewProfileViews,
  type OverviewProfileViewsServerFns,
} from '../../../contexts/integration/performance/ui/overview-profile-views'
import { formatNumber, formatShortDate } from '#/shared/format/format'
import { MetricDelta } from '#/components/ui/metric-delta'
import { RatingFigure } from '#/components/ui/rating-figure'
import type { GoogleBindingState } from '../../../contexts/property/lifecycle/ui/property-lifecycle-model'
import { overviewRatingMissing } from './overview-rating-missing'
import { replyTimeMissing } from '../../../contexts/reporting/property-overview/ui/reply-time-missing'

import { reviewPace } from '../../../contexts/reporting/property-overview/ui/review-pace'

const ReviewPaceChart = lazy(
  () => import('../../../contexts/reporting/property-overview/ui/review-pace-chart'),
)

export interface PropertyOverviewProps {
  /**
   * The Property's zone (Google's date is on its clock) and its Google link
   * (what the Rating tile says when there is no Google number).
   */
  property: Readonly<{
    id: string
    name: string
    timezone: string
    googleBindingState: GoogleBindingState
  }>
  propertyId: string
  /** Earliest start of the two dashboard reads, including a loader prefetch. */
  readStartedAt?: number
  refreshFailed?: boolean
  /** All-time read: the numbers a manager recognises. */
  lifetime: DashboardData
  /** Last 30 days against the 30 before: the pulse. */
  pulse: DashboardData
  /**
   * Google's own rating and review count (decision 16): the Rating tile leads
   * with it. Null when Google never sent numbers for the current binding.
   */
  google: GoogleNumbersView | null
  signals: AttentionSignals
  /** Portals guests cannot use, for the attention band's one portal chip; left out: no chip. */
  blockedPortals?: AttentionBandProps['blockedPortals']
  guestVoiceFns: OverviewGuestVoiceServerFns
  profileViewsFns: OverviewProfileViewsServerFns
  /** What is left to set the property up; renders nothing once it is done. */
  setupStrip?: ReactNode
  /** Goal cards share the same column, in reading order. */
  ratingGoal?: ReactNode
  portalGoal?: ReactNode
}

/** "812 reviews on Google", and Google's date while its numbers are not current. */
function googleCaption(
  google: GoogleNumbersView,
  timezone: string,
  now: Date,
): React.ReactNode {
  const count = `${formatNumber(google.reviewCount)} ${
    google.reviewCount === 1 ? 'review' : 'reviews'
  } on Google`
  const asOf = google.current ? null : formatShortDate(google.asOf, timezone, now)
  return asOf === null ? count : <TileCaption caption={count} detail={`as of ${asOf}`} />
}

/**
 * Google's own number and count lead (decision 16), never RepKey's average of
 * the reviews it holds. Numbers more than a day old, or read while Google is not
 * linked, are Google's last ones and keep their date; a Property Google never
 * sent numbers for says why (still on its way, or the link to fix). The
 * Ratings page keeps RepKey's period averages.
 */
function ratingTile(
  google: GoogleNumbersView | null,
  property: PropertyOverviewProps['property'],
  propertyId: string,
  now: Date,
) {
  let context: React.ReactNode
  if (google === null) {
    context = overviewRatingMissing(property.googleBindingState)
  } else if (google.shows === null) {
    context = 'No Google reviews yet.'
  } else {
    context = googleCaption(google, property.timezone, now)
  }

  return (
    <OverviewTile
      label="Rating"
      value={
        google?.shows == null ? null : <RatingFigure value={google.shows} size="lg" />
      }
      context={context}
      link={{ to: '/properties/$propertyId/ratings', params: { propertyId } }}
      linkLabel="Rating — open Ratings"
    />
  )
}

function reviewsTile(
  lifetime: DashboardData,
  pulse: DashboardData,
  google: GoogleNumbersView | null,
  propertyId: string,
) {
  // Pulse leads here: the all-time count is trivia, the recent count is news.
  // The all-time count is Google's own where Google sent one, as the Rating
  // tile's is, so the two tiles never name two totals.
  const recent = pulse.kpis.reviews.value
  const allTime = google?.reviewCount ?? lifetime.kpis.reviews.value

  return (
    <OverviewTile
      label="Reviews"
      value={recent === 0 ? null : formatNumber(recent)}
      context={
        recent === 0 ? (
          allTime === 0 ? (
            'No reviews yet.'
          ) : (
            `None in the last 30 days · ${formatNumber(allTime)} all time`
          )
        ) : (
          <TileCaption
            caption="in the last 30 days"
            detail={
              pulse.kpis.reviews.trend === null ? (
                `${formatNumber(allTime)} all time`
              ) : (
                <MetricDelta
                  value={pulse.kpis.reviews.trend}
                  unit="percent"
                  fractionDigits={0}
                  comparisonLabel={PULSE_COMPARISON_LABEL}
                />
              )
            }
          />
        )
      }
      link={{ to: '/properties/$propertyId/ratings', params: { propertyId } }}
      linkLabel="Reviews — open Ratings"
    />
  )
}

function replyTile(pulse: DashboardData, propertyId: string) {
  const { replyRate } = pulse.replyPerformance
  const hadReviews = pulse.kpis.reviews.value > 0

  return (
    <OverviewTile
      label="Reply rate"
      value={hadReviews ? `${replyRate}%` : null}
      context={replyTileContext(hadReviews, pulse.replyPerformance)}
      link={{ to: '/properties/$propertyId/ratings', params: { propertyId } }}
      linkLabel="Reply rate — open Ratings"
    />
  )
}

function replyTileContext(
  hadReviews: boolean,
  replyPerformance: DashboardData['replyPerformance'],
): string {
  const missing = replyTimeMissing(hadReviews, replyPerformance)
  if (missing === 'no_reviews') return 'No reviews needed a reply in the last 30 days.'
  if (missing === 'no_replies') return 'in the last 30 days · nothing replied to yet'
  const { avgReplyHours } = replyPerformance
  return avgReplyHours === null
    ? 'in the last 30 days'
    : `in the last 30 days · typically within ${formatReplyTime(avgReplyHours)}`
}

function formatReplyTime(hours: number): string {
  if (hours < 1) return 'the hour'
  if (hours < 24) return `${Math.round(hours)}h`
  const days = hours / 24
  return `${days < 10 ? days.toFixed(1) : Math.round(days)} days`
}

function reportLinks(propertyId: string, report: ReturnType<typeof overviewReport>) {
  if (typeof report !== 'object') return undefined
  const target = {
    to: '/properties/$propertyId/guests',
    params: { propertyId },
    search: report.search,
  } as const
  const label = report.count === 1 ? 'report' : 'reports'
  return {
    evidence: <Link {...target}>Check {label}</Link>,
    action: (
      <Link {...target}>
        {report.count} open {label} · {report.title}
      </Link>
    ),
  }
}

// A settled Customer voice page stops polling. Its open reports still age
// out on the property's calendar, even when this tab never loses focus.
function useBriefClock(
  propertyId: string,
  timezone: string,
  checkReports: boolean,
  readStartedAt: number | undefined,
) {
  const client = useQueryClient()
  const served = useServedNow()
  const [refreshedAt, setRefreshedAt] = useState<Date>()
  // The loader may have handed an unfinished Goals request to Overview.
  const pendingGoals = useIsFetching({ queryKey: goalKeys.all })
  useEffect(() => {
    // Goals shares these reads with Overview. A card read seconds ago can
    // still belong to last month even when both dashboards started today.
    const { year, month, day } = propertyWallClockAt(new Date(), timezone)
    const today = localMidnight(year, month, day, timezone).getTime()
    for (const queryKey of [
      goalKeys.portalGoal(propertyId),
      goalKeys.ratingGoal(propertyId),
    ]) {
      void client.resetQueries({
        queryKey,
        predicate: ({ state: { data, dataUpdatedAt } }) => {
          // A slow card may have finished on the new day.
          const startedAt =
            data &&
            typeof data === 'object' &&
            'readStartedAt' in data &&
            typeof data.readStartedAt === 'number'
              ? data.readStartedAt
              : dataUpdatedAt
          return startedAt > 0 && startedAt < today
        },
      })
    }
  }, [client, propertyId, timezone, pendingGoals])
  const refresh = useEffectEvent(() => {
    // Reset cancels a read started yesterday, even the first one with no
    // cached answer. A normal recheck would join it and accept yesterday's work.
    const active = { type: 'active' } as const
    if (checkReports)
      void client.resetQueries({
        ...active,
        queryKey: aiKeys.guestVoiceV2Property(propertyId),
      })
    void client.resetQueries({ ...active, queryKey: portalKeys.overview(propertyId) })
    void refreshBriefDashboard(client, propertyId)
    void client.resetQueries({ queryKey: goalKeys.portalGoal(propertyId) })
    void client.resetQueries({ queryKey: goalKeys.ratingGoal(propertyId) })
    setRefreshedAt(new Date())
  })
  useEffect(() => {
    // Catch a day change during navigation immediately, then schedule from
    // the refresh even while one of the old reads is still on screen.
    const now = Date.now()
    const since = Math.max(readStartedAt ?? now, refreshedAt?.getTime() ?? 0)
    const { year, month, day } = propertyWallClockAt(
      new Date(Math.min(since, now)),
      timezone,
    )
    const midnight = localMidnight(year, month, day + 1, timezone)
    const timer = setTimeout(() => refresh(), Math.max(0, midnight.getTime() - now))
    return () => clearTimeout(timer)
  }, [timezone, readStartedAt, refreshedAt])
  return refreshedAt ?? served
}

function shouldRecheckReports(reading: ReturnType<typeof useOverviewGuestVoice>) {
  if (reading.status === 'failed') return !reading.reload && reading.retry.retrying
  return reading.status === 'ready' || reading.status === 'loading'
}

function briefDate(
  readStartedAt: number | undefined,
  timezone: string,
  now: Date,
  refreshFailed: boolean,
) {
  const readAt = new Date(readStartedAt ?? now)
  const previous =
    refreshFailed || localDateOf(readAt, timezone) < localDateOf(now, timezone)
  const date = formatShortDate(readAt, timezone, now)
  return { previous, label: previous ? `As of ${date}` : date }
}

export function PropertyOverview({
  property,
  propertyId,
  readStartedAt,
  refreshFailed = false,
  lifetime,
  pulse,
  google,
  signals,
  blockedPortals,
  guestVoiceFns,
  profileViewsFns,
  setupStrip,
  ratingGoal,
  portalGoal,
}: PropertyOverviewProps) {
  const pace = reviewPace(pulse)
  const reading = useOverviewGuestVoice({ propertyId, serverFns: guestVoiceFns })
  const now = useBriefClock(
    propertyId,
    property.timezone,
    shouldRecheckReports(reading),
    readStartedAt,
  )
  const report = overviewReport(reading)
  const links = reportLinks(propertyId, report)
  const { previous, label } = briefDate(
    readStartedAt,
    property.timezone,
    now,
    refreshFailed,
  )
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title={NAV_LABEL.overview}
        titleAside={<span className="text-sm text-muted-foreground">{label}</span>}
        breadcrumbs={trailCrumbs(
          'property',
          { propertyId, propertyName: property.name },
          NAV_LABEL.overview,
        )}
      />

      <DailyBrief
        propertyId={propertyId}
        previous={previous}
        refreshFailed={refreshFailed}
        signals={signals}
        blockedPortals={blockedPortals}
        report={report}
        evidence={links?.evidence}
      />
      {setupStrip}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="overview-scorecard" className="space-y-3">
          <h2 id="overview-scorecard" className="text-lg font-semibold tracking-tight">
            Performance
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
            {ratingTile(google, property, propertyId, now)}
            {reviewsTile(lifetime, pulse, google, propertyId)}
            {replyTile(pulse, propertyId)}
            <OverviewProfileViews propertyId={propertyId} serverFns={profileViewsFns} />
          </div>
          <p className="text-sm text-muted-foreground">
            Last 30 days against the 30 before (profile views: 28 against 28) · the rating
            is Google’s own.
          </p>
          {pace && (
            <Suspense fallback={<div className="h-52" aria-hidden="true" />}>
              <ReviewPaceChart rows={pace} />
            </Suspense>
          )}
        </section>
        <div className="min-w-0 lg:border-l lg:pl-6">
          <OverviewGuestVoiceContent propertyId={propertyId} reading={reading} />
        </div>
      </div>
      <div className="grid gap-6 border-t pt-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <AttentionBand
          propertyId={propertyId}
          previous={previous}
          signals={signals}
          blockedPortals={blockedPortals}
          reportStatus={typeof report === 'object' ? 'none' : report}
          reportAction={links?.action}
        />
        {(ratingGoal || portalGoal) && (
          <div className="min-w-0 space-y-4 lg:border-l lg:pl-6">
            {ratingGoal}
            {portalGoal}
          </div>
        )}
      </div>

      <section aria-labelledby="overview-recent" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="overview-recent" className="text-lg font-semibold tracking-tight">
            Latest reviews
          </h2>
          <Button variant="outline" asChild>
            <Link to="/inbox" search={{ propertyId }}>
              All reviews
            </Link>
          </Button>
        </div>
        {lifetime.recentReviews.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No reviews yet. They appear here as soon as Google sends them.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 xl:grid-cols-3">
            {lifetime.recentReviews.map((review) => (
              <ReviewRow key={review.id} review={review} propertyId={propertyId} />
            ))}
          </div>
        )}
      </section>
    </PageShell>
  )
}

export type { OverviewGuestVoiceServerFns, OverviewProfileViewsServerFns }
