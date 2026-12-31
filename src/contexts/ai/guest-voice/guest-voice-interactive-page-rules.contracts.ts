// The page rules of a `coverage-v1` answer, after its schema: the variant is the
// design's first matching row; recent rows and serious reports stay in the selection;
// a ready page's sections, cards, "In short" lines, staff link and rating trend agree
// with each other and with the Property and range that asked. Nothing moves without a
// supported comparison.
//
// Browser-safe and pure.
import {
  REVIEW_TOPIC_LABELS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import {
  hasPendingWork,
  isFullyAssessed,
  type GuestVoiceCoverage,
  type PeriodCoverage,
} from '../domain/guest-voice-coverage'
import {
  CHANGE_BASELINE_MIN_REVIEWS,
  CHANGE_WINDOW_MIN_REVIEWS,
} from '../domain/guest-voice-statistics'
import {
  guestVoiceReadRange,
  type GuestVoiceFullRead,
  type GuestVoiceInShortLine,
  type GuestVoicePageExpectation,
  type GuestVoicePageRead,
  type GuestVoicePeriodPageRead,
  type GuestVoiceRatingTrend,
  type IssueStatistics,
  type RatingTrendPeriod,
} from './contracts'
import {
  assessedCeiling,
  causeRowsHold,
  concernCoverageOf,
  coverageRefusal,
  coversMonths,
  malformed,
  mismatch,
  within,
  type Dates,
  type Refusal,
} from './guest-voice-interactive-rules.contracts'
import { WINDOW_DAYS, distinct } from './guest-voice-interactive-schema.contracts'
import { isApprovedGuestVoiceSentence } from './guest-voice-sentences.contracts'
import { addDays, dailyReportWindow } from './local-date.contracts'

type PageVariant = GuestVoicePeriodPageRead['status']

/** The design's first matching row for the selected period. */
function variantOf(coverage: GuestVoiceCoverage): PageVariant {
  const { breakdown } = coverage.selected
  if (breakdown.status === 'unknown')
    return breakdown.reason === 'starting' ? 'preparing' : 'coverage_only'
  if (breakdown.analysedTextReviewCount === 0) return 'coverage_only'
  return coverage.annual.status === 'qualified' ? 'ready' : 'not_enough_reviews'
}

function variantRefusal(read: GuestVoicePeriodPageRead): Refusal | null {
  if (read.status !== variantOf(read.coverage)) return malformed('variant')
  // Nothing assessed proves no report: counts only.
  const { breakdown } = read.coverage.selected
  return read.status === 'coverage_only' &&
    breakdown.status === 'known' &&
    read.seriousConcerns !== null
    ? malformed('variant')
    : null
}

function recentRefusal(read: GuestVoicePeriodPageRead): Refusal | null {
  if (!('latestReviews' in read)) return null
  const { selected, annual } = read.coverage
  const rows = read.latestReviews
  if (
    read.allReviewCount !== selected.liveReviewCount ||
    read.latestReviewCount !== rows.length ||
    rows.length > read.allReviewCount
  )
    return malformed('recent counts')
  if (rows.length === 0) return null
  if (read.inboxSearch !== 'permitted') return malformed('search refused')
  const held =
    annual.status === 'below_ten' &&
    distinct(rows.map((row) => row.inboxItemId)) &&
    rows.every((row) => within(row.reviewedAt, selected))
  return held ? null : malformed('recent rows')
}

function seriousRefusal(read: GuestVoicePeriodPageRead): Refusal | null {
  if (!('seriousConcerns' in read) || read.seriousConcerns === null) return null
  const reports = read.seriousConcerns
  const { selected } = read.coverage
  if (reports.coverage !== concernCoverageOf(selected))
    return malformed('serious coverage')
  return [...reports.items, ...reports.additionalItems].every((group) =>
    within(group.lastReportedLocalDate, selected),
  )
    ? null
    : malformed('serious dates')
}

/** Without a supported comparison nothing may move: no card, line or badge. */
function changeRefusal(read: GuestVoiceFullRead): Refusal | null {
  if (read.coverage.comparisonSupport.status === 'supported') return null
  const statistics = [
    ...read.fixFirst,
    ...read.guestsLove,
    ...read.whatChanged,
    ...read.everyTopic,
  ].map((entry) => entry.statistics)
  const claimsChange =
    read.whatChanged.length > 0 ||
    read.inShort.some((line) => line.kind === 'change') ||
    statistics.some((entry) => entry.change !== 'unknown')
  return claimsChange ? malformed('unsupported change') : null
}

const SECTIONS = ['fixFirst', 'guestsLove', 'watch'] as const

function sectionRefusal(read: GuestVoiceFullRead): Refusal | null {
  const balanced = SECTIONS.every((section) => {
    const total = read.sectionTotals[section]
    const shown = read[section].length
    return shown <= total && read.remainingCounts[section] === total - shown
  })
  return balanced ? null : malformed('section counts')
}

function cardsRefusal(read: GuestVoiceFullRead): Refusal | null {
  const { selected } = read.coverage
  const cards = [...read.fixFirst, ...read.guestsLove, ...read.watch, ...read.whatChanged]
  const named = cards.every(
    (card) =>
      within(card.lastMentionedLocalDate, selected) &&
      card.answerName === REVIEW_TOPIC_LABELS_V3[card.topic],
  )
  if (!named) return malformed('cards')
  const caused =
    read.fixFirst.every((card) =>
      causeRowsHold(card.causeRows, card.topic, 'complaint', card.statistics.reviewCount),
    ) &&
    read.guestsLove.every((card) =>
      causeRowsHold(card.causeRows, card.topic, 'praise', card.statistics.reviewCount),
    )
  if (!caused) return malformed('cause rows')
  // A card's urgency comes from the serious-report groups of its own issue alone.
  const groups = [...read.seriousConcerns.items, ...read.seriousConcerns.additionalItems]
  return read.fixFirst.every(
    (card) =>
      card.urgentReason === null ||
      groups.some(
        (group) =>
          group.issueId === card.issueId && group.urgentReason === card.urgentReason,
      ),
  )
    ? null
    : malformed('urgent reason')
}

type StatedCard = Readonly<{
  issueId: string
  topic: ReviewTopicV3
  statistics: IssueStatistics
}>

function linedCards(
  read: GuestVoiceFullRead,
  kind: GuestVoiceInShortLine['kind'],
): readonly StatedCard[] {
  if (kind === 'fix_first') return read.fixFirst
  if (kind === 'protect') return read.guestsLove
  return read.whatChanged
}

/** One line per kind, each about a card of its section, in template words. */
function inShortRefusal(read: GuestVoiceFullRead): Refusal | null {
  if (!distinct(read.inShort.map((line) => line.kind))) return malformed('in short')
  const held = read.inShort.every((line) => {
    const card = linedCards(read, line.kind).find(
      (entry) => entry.issueId === line.issueId && entry.topic === line.topic,
    )
    return (
      card !== undefined &&
      isApprovedGuestVoiceSentence(line.text, line.label, [
        card.statistics.reviewCount,
        card.statistics.textReviewCount,
      ])
    )
  })
  return held ? null : malformed('in short')
}

function inboxSearchHref(propertyId: string, dates: Dates): string {
  return `/inbox?propertyId=${propertyId}&since=${dates.startLocalDate}&until=${dates.endLocalDate}`
}

function staffRefusal(
  read: GuestVoiceFullRead,
  expected: GuestVoicePageExpectation,
): Refusal | null {
  const praise = read.staffPraise
  if (praise === null) return null
  const { selected } = read.coverage
  if (praise.reviewCount > assessedCeiling(selected)) return malformed('staff praise')
  if (praise.inboxHref === null) return null
  if (read.inboxSearch !== 'permitted') return malformed('search refused')
  return praise.inboxHref === inboxSearchHref(expected.propertyId, selected)
    ? null
    : mismatch('staff search')
}

// The rating trend's own method (`domain/guest-voice-rating-trend.ts`, v1): the last
// quarter of the selected dates, 7 to 90 days, is recent; a verdict needs every selected
// comment assessed, then 20 earlier and 10 recent comments; it improves or slips only
// with recent stars 0.20 above or below the earlier ones.
const RECENT_SHARE = 4
const RECENT_MIN_DAYS = 7
const RECENT_MAX_DAYS = 90
const VERDICT_MOVE = 0.2
/** Averages arrive as floating-point quotients, so a move on the boundary may read short. */
const AVERAGE_SLACK = 1e-9

function recentStartOf(selected: Dates, days: number): string {
  const recentDays = Math.min(
    RECENT_MAX_DAYS,
    Math.max(RECENT_MIN_DAYS, Math.floor(days / RECENT_SHARE)),
  )
  return addDays(selected.endLocalDate, -(recentDays - 1))
}

/** The halves split the selected dates where the method splits them; months tile them. */
function trendDatesHold(
  trend: GuestVoiceRatingTrend,
  selected: Dates,
  days: number,
): boolean {
  const { before, recent } = trend
  const recentStart = recentStartOf(selected, days)
  return (
    before.startLocalDate === selected.startLocalDate &&
    before.endLocalDate === addDays(recentStart, -1) &&
    recent.startLocalDate === recentStart &&
    recent.endLocalDate === selected.endLocalDate &&
    coversMonths(trend.months, selected)
  )
}

type TrendCount = 'reviewCount' | 'happyReviewCount'
const TREND_COUNTS: readonly TrendCount[] = ['reviewCount', 'happyReviewCount']

function sumOf(periods: readonly RatingTrendPeriod[], key: TrendCount): number {
  return periods.reduce((sum, period) => sum + period[key], 0)
}

/**
 * The months hold every selected comment and the halves share them out. Which side of
 * the split a shared month's comments fall on is not on the wire, so the earlier half
 * holds the months wholly its own and at most all of the month it shares.
 */
function trendCountsHold(
  trend: GuestVoiceRatingTrend,
  selected: PeriodCoverage,
): boolean {
  const { before, recent, months } = trend
  const split = recent.startLocalDate
  const own = months.filter((month) => month.endLocalDate < split)
  const shared = months.filter(
    (month) => month.startLocalDate < split && month.endLocalDate >= split,
  )
  const shareOut = (key: TrendCount) => {
    const least = sumOf(own, key)
    return (
      sumOf(months, key) === before[key] + recent[key] &&
      before[key] >= least &&
      before[key] <= least + sumOf(shared, key)
    )
  }
  return (
    sumOf(months, 'reviewCount') === selected.textReviewCount &&
    TREND_COUNTS.every(shareOut) &&
    [before, recent, ...months].every(
      (period) =>
        period.happyReviewCount <= period.reviewCount &&
        (period.averageStars === null) === (period.reviewCount === 0),
    )
  )
}

/** The reason the method gives these counts; the comparison year plays no part. */
function trendReason(
  trend: GuestVoiceRatingTrend,
  selected: PeriodCoverage,
): GuestVoiceRatingTrend['reason'] {
  if (!isFullyAssessed(selected)) return 'analysis_incomplete'
  return trend.before.reviewCount < CHANGE_BASELINE_MIN_REVIEWS ||
    trend.recent.reviewCount < CHANGE_WINDOW_MIN_REVIEWS
    ? 'too_few_reviews'
    : 'assessed'
}

/** Improving and slipping move the recent average; a steady verdict may hold any. */
function directionHolds(trend: GuestVoiceRatingTrend): boolean {
  const { verdict, before, recent } = trend
  if (verdict !== 'improving' && verdict !== 'slipping') return true
  if (before.averageStars === null || recent.averageStars === null) return false
  const move = recent.averageStars - before.averageStars
  return (verdict === 'improving' ? move : -move) >= VERDICT_MOVE - AVERAGE_SLACK
}

function trendRefusal(
  trend: GuestVoiceRatingTrend,
  selected: PeriodCoverage,
  days: number,
): Refusal | null {
  if (!trendDatesHold(trend, selected, days)) return malformed('rating dates')
  if (!trendCountsHold(trend, selected)) return malformed('rating counts')
  const judged = trend.reason === 'assessed'
  return trend.reason === trendReason(trend, selected) &&
    judged === (trend.verdict !== 'not_enough') &&
    directionHolds(trend)
    ? null
    : malformed('rating verdict')
}

function fullRefusal(
  read: GuestVoiceFullRead,
  expected: GuestVoicePageExpectation,
): Refusal | null {
  return (
    changeRefusal(read) ??
    sectionRefusal(read) ??
    cardsRefusal(read) ??
    inShortRefusal(read) ??
    staffRefusal(read, expected) ??
    trendRefusal(read.ratingTrend, read.coverage.selected, WINDOW_DAYS[read.window]) ??
    (distinct(read.everyTopic.map((row) => row.topic)) ? null : malformed('topics'))
  )
}

function dailyConcernRefusal(
  read: GuestVoicePeriodPageRead,
  automatic: boolean,
): Refusal | null {
  const daily = read.dailyConcern
  if (daily === undefined) return null
  if (!automatic || read.inboxSearch !== 'permitted')
    return malformed('daily concern access')
  const { selected } = read.coverage
  if (
    daily === 'checking' &&
    selected.breakdown.status === 'known' &&
    !hasPendingWork(selected)
  )
    return malformed('daily concern pending')
  if (daily === null || typeof daily === 'string') return null
  if (!('seriousConcerns' in read) || !read.seriousConcerns)
    return malformed('daily concern access')
  const { items, additionalItems } = read.seriousConcerns
  const group = [...items, ...additionalItems].find((item) => item.key === daily.key)
  const end = selected.endLocalDate
  if (
    !group ||
    daily.openCount > group.reviewCount ||
    daily.lastLocalDate > group.lastReportedLocalDate ||
    !within(daily.lastLocalDate, dailyReportWindow(end))
  )
    return malformed('daily concern membership')
  return null
}

/** Why a schema-valid page cannot answer this Property and range, or null. */
export function pageRefusal(
  read: GuestVoicePageRead,
  expected: GuestVoicePageExpectation,
): Refusal | null {
  if (!('coverage' in read)) return null
  const range = guestVoiceReadRange(expected.range)
  if (range !== 'auto' && read.window !== range) return mismatch('window')
  const { dates } = expected
  if (
    dates &&
    (range === 'auto' ||
      read.coverage.selected.startLocalDate !== dates.startLocalDate ||
      read.coverage.selected.endLocalDate !== dates.endLocalDate)
  )
    return mismatch('dates')
  return (
    dailyConcernRefusal(read, range === 'auto') ??
    coverageRefusal(read.coverage, read.window) ??
    variantRefusal(read) ??
    recentRefusal(read) ??
    seriousRefusal(read) ??
    (read.status === 'ready' ? fullRefusal(read, expected) : null)
  )
}
