import { Button } from '#/components/ui/button'
import { Link } from '@tanstack/react-router'
import { SectionTitle } from '#/components/ui/section-title'
import { periodLabel } from '#/components/ui/period-control-words'
import { formatNumber } from '#/shared/format/format'
import { ratingBandView } from './ratings-rating-view'
import { replyBandView } from './ratings-replies-view'
import { dayText } from './ratings-words'
import { todaySoFarText } from './ratings-status-words'
import { AboutNumbers, type AboutLine } from '#/components/ui/about-numbers'
import type { RatingsCheckIn } from '../contracts'
import { RatingsRatingBand } from './ratings-rating-band'
import { RatingsRepliesBand } from './ratings-replies-band'
import { RatingsShownBand } from './ratings-shown-band'
import { RatingsVolumeBand } from './ratings-volume-band'

const ABOUT_LINES: readonly AboutLine[] = [
  {
    term: 'The days',
    text: 'end yesterday, whole days in your property’s time zone, like Google’s. Reviews that come in today are named on their own line and counted from tomorrow.',
  },
  {
    term: 'An average',
    text: 'shows from 5 reviews. With fewer, the page gives the reviews and their stars, never a percentage or an average.',
  },
  {
    term: 'Reviews',
    text: 'are the ones Google still shows for your property that RepKey holds. A review Google stops showing leaves the history, so an old period is what we still hold.',
  },
  {
    term: 'Replied',
    text: 'counts reviews that have a reply on Google, including replies written there. A reply’s time is when it was last edited on Google, so a reply that was edited later looks slower than it was.',
  },
  {
    term: 'On time',
    text: 'is measured against your organization’s reply target for each review, from October 2026. Earlier reviews were not measured and are never counted.',
  },
  {
    term: 'Red and green',
    text: 'mark only moves bigger than ordinary ups and downs. Smaller moves keep their numbers in gray.',
  },
]

function Figure({
  label,
  value,
  note,
}: Readonly<{ label: string; value: string; note: string }>) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 px-2 first:pl-0 last:pr-0 @md:px-5">
      <dt className="text-xs font-medium text-muted-foreground @md:text-sm">{label}</dt>
      <dd className="text-xl font-bold tabular-nums @md:text-3xl">{value}</dd>
      <dd className="text-xs text-muted-foreground @md:text-sm">{note}</dd>
    </div>
  )
}

function ReviewFigures({ report }: Readonly<{ report: RatingsCheckIn }>) {
  const rating = ratingBandView(report)
  const replies = replyBandView(report)
  const share = replies.status === 'ready' ? replies.cells[0] : null
  return (
    <section aria-label="Review totals" className="flex flex-col gap-4">
      <SectionTitle>New Google reviews</SectionTitle>
      <dl className="flex divide-x">
        <Figure
          label="Average"
          value={rating.average ?? '–'}
          note={rating.average === null ? 'Needs at least 5 reviews' : 'out of 5'}
        />
        <Figure
          label="Reviews"
          value={formatNumber(rating.total)}
          note={
            report.written === undefined
              ? 'All ratings'
              : `${formatNumber(report.written)} written`
          }
        />
        {share && report.replies.status === 'ready' && (
          <Figure
            label="Reply rate"
            value={share.value}
            note={`${formatNumber(report.replies.current.replied)} replied`}
          />
        )}
      </dl>
    </section>
  )
}

function PrivateRatings({
  propertyId,
  report,
}: Readonly<{ propertyId: string; report: RatingsCheckIn }>) {
  if (report.privateRatings === undefined) return null
  const through = dayText(report.today.localDate)
  return (
    <section className="flex flex-col gap-3 text-sm">
      <SectionTitle>Private portal ratings this month</SectionTitle>
      {report.privateRatings === null ? (
        <p>Private rating count unavailable</p>
      ) : (
        <p>
          <b className="text-3xl tabular-nums">{formatNumber(report.privateRatings)}</b>{' '}
          so far
        </p>
      )}
      <p>All portals this month through {through}, independent of the dates above.</p>
      <p className="text-muted-foreground">
        Only your team sees this feedback. It does not affect the Google score.
      </p>
      <div>
        <Button variant="link" size="inline" touch asChild>
          <Link
            to="/properties/$propertyId/goals"
            params={{ propertyId }}
            hash="portal-goals"
          >
            See portal goals
          </Link>
        </Button>
      </div>
    </section>
  )
}

/** The windows a longer look is offered from; three months already is one. */
const SHORT_PERIODS: readonly string[] = ['7d', '28d']

/** One line in place of totals, weeks and stars that would all say nothing came. */
function NoNewReviews({
  report,
  propertyId,
}: Readonly<{ report: RatingsCheckIn; propertyId: string }>) {
  const { key, monthInProgress } = report.period
  return (
    <section aria-label="New Google reviews" className="flex flex-col gap-3">
      <p className="text-base font-semibold">
        No new reviews in {periodLabel(key, monthInProgress)}
      </p>
      {SHORT_PERIODS.includes(key) && (
        <div>
          <Button variant="link" size="inline" touch asChild>
            <Link
              to="/properties/$propertyId/ratings"
              params={{ propertyId }}
              search={{ period: '91d', compare: 'off' }}
              replace
            >
              Show last 3 months
            </Link>
          </Button>
        </div>
      )}
    </section>
  )
}

/** Replies sent in the period to older reviews: the one reply figure a quiet period has. */
function hasRepliesDue({ replies }: RatingsCheckIn): boolean {
  if (replies.status !== 'ready') return false
  const { onTime } = replies.current
  return onTime.status === 'measured' && onTime.onTime + onTime.late > 0
}

function NewReviews({
  report,
  propertyId,
}: Readonly<{ report: RatingsCheckIn; propertyId: string }>) {
  // While comparing, the earlier period still has something to show beside a zero.
  const quiet =
    report.period.compare === 'off' && report.stars.current.every((count) => count === 0)
  if (quiet) {
    return (
      <>
        <NoNewReviews report={report} propertyId={propertyId} />
        {hasRepliesDue(report) && (
          <RatingsRepliesBand report={report} propertyId={propertyId} />
        )}
      </>
    )
  }
  return (
    <>
      <ReviewFigures report={report} />
      <RatingsVolumeBand report={report} />
      <RatingsRatingBand report={report} />
      <RatingsRepliesBand report={report} propertyId={propertyId} />
    </>
  )
}

export function RatingsCheckInReport({
  report,
  propertyId,
}: Readonly<{ report: RatingsCheckIn; propertyId: string }>) {
  return (
    <div className="@container">
      {/* The rating Google shows comes first, so a phone reaches it without scrolling. */}
      <div className="grid min-w-0 gap-6 border-t pt-5 @4xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] @4xl:grid-rows-[auto_1fr] @4xl:gap-8 @4xl:gap-y-0">
        <div className="min-w-0 @4xl:col-start-2 @4xl:row-start-1 @4xl:border-l @4xl:pl-8">
          <RatingsShownBand report={report} />
        </div>
        <div className="flex min-w-0 flex-col gap-5 divide-y border-t pt-5 @4xl:col-start-1 @4xl:row-span-2 @4xl:row-start-1 @4xl:border-t-0 @4xl:pt-0 [&>section]:pb-4">
          <NewReviews report={report} propertyId={propertyId} />
        </div>
        <div className="flex min-w-0 flex-col gap-6 border-t pt-5 @4xl:col-start-2 @4xl:row-start-2 @4xl:border-t-0 @4xl:border-l @4xl:pt-6 @4xl:pl-8">
          <PrivateRatings report={report} propertyId={propertyId} />
          <p className="rounded-xl bg-muted p-4 text-sm">{todaySoFarText(report)}</p>
          <AboutNumbers lines={ABOUT_LINES} />
        </div>
      </div>
    </div>
  )
}
