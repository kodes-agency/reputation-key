// What the Ratings page says around its bands: how far the figures run, what
// today has added so far, and what is loading while the old report stays on
// screen. Dates come from the report's own windows, so the words and the figures
// cannot disagree. Pure.
import { RATINGS_PERIOD_PROFILE } from '#/shared/dashboard/ratings-search'
import { planPeriod } from '#/shared/domain/period/period-plan'
import { isPeriodMonth } from '#/shared/domain/period/period-vocabulary'
import { periodLabel, type PeriodSelection } from '#/components/ui/period-control-words'
import { isPeriodPreset } from '#/shared/domain/period/period-vocabulary'
import type { RatingsCheckIn } from '../contracts'
import {
  dayText,
  newReviewsText,
  starsListText,
  windowText,
  yearOf,
} from './ratings-words'

/** "Nov 4 – Dec 1": the dates the report on screen covers. */
export function ratingsShownDates(report: RatingsCheckIn): string {
  return windowText(report.period.current, yearOf(report.period.throughLocalDate))
}

/** "Reviews through Dec 1": the last whole day the figures cover. */
export function ratingsThroughText(report: RatingsCheckIn): string {
  return `Reviews through ${dayText(report.period.throughLocalDate)}`
}

/** "Today so far: 1 new review (1★) · counted from tomorrow". */
export function todaySoFarText(report: RatingsCheckIn): string {
  const { stars } = report.today
  if (stars.length === 0) return 'Today so far: no new reviews'
  return `Today so far: ${newReviewsText(stars.length)} (${starsListText(stars)}) · counted from tomorrow`
}

function loadingWhat(pending: PeriodSelection, report: RatingsCheckIn): string {
  if (pending.period !== report.period.key) {
    return isPeriodPreset(pending.period)
      ? `the last ${periodLabel(pending.period, false)}`
      : periodLabel(pending.period, false)
  }
  if (pending.compare === report.period.compare) return 'fresh figures'
  if (pending.compare === 'off') return 'this period on its own'
  if (isPeriodMonth(pending.compare)) return periodLabel(pending.compare, false)
  // The comparison is named by its dates, never by its place in time.
  const outcome = planPeriod({
    period: pending.period,
    compare: pending.compare,
    throughLocalDate: report.period.throughLocalDate,
    profile: RATINGS_PERIOD_PROFILE,
  })
  return outcome.status === 'planned' && outcome.plan.comparison
    ? windowText(outcome.plan.comparison, yearOf(report.period.throughLocalDate))
    : 'the comparison'
}

/** "Loading October 2026… still showing Nov 4 – Dec 1". */
export function ratingsLoadingWords(
  pending: PeriodSelection,
  report: RatingsCheckIn,
): string {
  return `Loading ${loadingWhat(pending, report)}… still showing ${ratingsShownDates(report)}`
}
