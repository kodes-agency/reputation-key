import type {
  GuestVoiceRatingMonth,
  GuestVoiceRatingTrend,
  GuestVoiceTopicStatus,
  GuestVoiceWindow,
  RatingTrendPeriod,
  ReviewTopicV3,
} from '../contracts'
import { formatNumber, formatLocalDate } from '#/shared/format/format'
import { GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL } from '../guest-voice-labels.contracts'
import {
  commentsPhrase,
  isAllAssessed,
  monthLabel,
  reportsPhrase,
  reviewsPhrase,
  windowDates,
  type CoverageWords,
} from './guest-voice-words'

export const FRIENDLY_TOPICS: Readonly<Record<ReviewTopicV3, string>> = {
  staff_service: 'your team',
  speed_waiting: 'waiting times',
  booking_arrival: 'booking and arrival',
  main_service: 'the main service',
  food_drink: 'food and drink',
  cleanliness: 'cleanliness',
  facilities_equipment: 'the facilities',
  price_billing: 'prices',
  atmosphere_noise: 'the atmosphere',
  location_access: 'the location',
  safety: 'safety',
  communication: 'communication',
}
const SMALL_NUMBERS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
]
export const countWord = (count: number) => SMALL_NUMBERS[count] ?? formatNumber(count)

/**
 * Serious reports, as reviews and groups separately: "Yes — one serious report",
 * "Yes — three serious reports in one group", "Yes — nine serious reports in two groups".
 * A report is one distinct review; a group is one reported reason and issue.
 */
export function seriousAnswer({
  groupCount,
  reviewCount,
}: Readonly<{ groupCount: number; reviewCount: number }>): string {
  const reports = `${countWord(reviewCount)} serious ${reviewCount === 1 ? 'report' : 'reports'}`
  if (reviewCount <= 1) return `Yes — ${reports}`
  return `Yes — ${reports} in ${countWord(groupCount)} ${groupCount === 1 ? 'group' : 'groups'}`
}

/**
 * No serious report. An all-clear only when every selected comment is assessed; otherwise
 * the zero is qualified by what was assessed, and an unknown breakdown says so.
 */
export function seriousNoneText({
  coverage,
  window,
}: Readonly<{ coverage: CoverageWords; window: GuestVoiceWindow }>): string {
  if (isAllAssessed(coverage)) return `No serious reports in ${periodWords(window)}`
  if (coverage.textReviewCount === 0) return 'No comments in this period'
  const { breakdown } = coverage
  if (breakdown.status === 'unknown') return 'Serious reports can’t be checked yet'
  const assessed = breakdown.analysedTextReviewCount
  if (assessed === 0)
    return breakdown.pendingTextReviewCount > 0
      ? 'No comments assessed yet'
      : 'No comments could be assessed'
  return `None found in the ${formatNumber(assessed)} assessed ${
    assessed === 1 ? 'comment' : 'comments'
  } · ${formatNumber(coverage.textReviewCount - assessed)} not assessed`
}

/** "Reported health concern · 1 review": the server's fixed title and its distinct reviews. */
export const seriousGroupText = (title: string, reviewCount: number) =>
  `${title} · ${reviewsPhrase(reviewCount)}`

/** "3 more groups · 5 reports": the groups after the first ten, from the same response. */
export function remainingSeriousText({
  groupCount,
  reviewCount,
}: Readonly<{ groupCount: number; reviewCount: number }>): string {
  return `${formatNumber(groupCount)} more ${groupCount === 1 ? 'group' : 'groups'} · ${reportsPhrase(reviewCount)}`
}

export function trendAnswer(verdict: GuestVoiceRatingTrend['verdict']): string {
  return {
    improving: 'Yes, it’s getting better',
    steady: 'About the same',
    slipping: 'It’s slipping',
    not_enough: 'Too early to tell',
  }[verdict]
}
function answer(
  items: readonly Readonly<{ topic: ReviewTopicV3 }>[],
  empty: string,
): string {
  const names = [...new Set(items.slice(0, 3).map((item) => FRIENDLY_TOPICS[item.topic]))]
  if (names.length === 0) return empty
  const joined =
    names.length < 2
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return joined.charAt(0).toUpperCase() + joined.slice(1)
}
/** The finding covers assessed comments only, even after processing has stopped. */
const assessedScope = (coverage: CoverageWords | undefined) =>
  coverage === undefined || isAllAssessed(coverage) ? '' : ' in the assessed comments'
export const fixAnswer = (
  items: readonly Readonly<{ topic: ReviewTopicV3 }>[],
  coverage?: CoverageWords,
) => answer(items, `No recurring concern stands out${assessedScope(coverage)}`)
export const praiseAnswer = (
  items: readonly Readonly<{ topic: ReviewTopicV3 }>[],
  coverage?: CoverageWords,
) => answer(items, `No repeated praise stands out${assessedScope(coverage)}`)
export const otherConcernsLabel = (count: number) =>
  `${formatNumber(count)} other ${count === 1 ? 'concern' : 'concerns'} customers raised`
export const morePraiseLabel = (count: number) =>
  `${formatNumber(count)} more ${count === 1 ? 'thing' : 'things'} customers love`
export const lastReportedText = (day: string) =>
  `Last reported ${formatLocalDate(day, { year: false }) ?? day}`
export const lastMentionedText = (day: string) =>
  `last in ${monthLabel(day.slice(0, 7)).short}`
export function ratingComparisonLabels(period: RatingTrendPeriod): string {
  return `${windowDates(period.startLocalDate, period.endLocalDate)} · ${reviewsPhrase(period.reviewCount)}`
}
/** The rating chart counts only reviews that carry a comment, and says so. */
export function commentReviewsPhrase(count: number): string {
  return `${count === 0 ? 'no reviews' : reviewsPhrase(count)} with a comment`
}
export function partialMonthText(point: GuestVoiceRatingMonth): string {
  const covered =
    point.partialStart || point.partialEnd
      ? ` · ${point.partialStart ? `from ${formatLocalDate(point.startLocalDate, { year: false })}` : ''}${point.partialStart && point.partialEnd ? ' ' : ''}${point.partialEnd ? `through ${formatLocalDate(point.endLocalDate, { year: false })}` : ''}`
      : ''
  return `${monthLabel(point.month).short}: ${commentReviewsPhrase(point.reviewCount)}${covered}`
}
export const topicStatusWords: Readonly<Record<GuestVoiceTopicStatus, string>> = {
  needs_attention: 'Needs attention',
  mixed: 'Mixed',
  doing_well: 'Doing well',
  great: 'Great',
  unjudged: 'Not enough reviews yet',
}
/** Every review that mentions the topic is neutral: shown plainly, without a warning or a share. */
export const NEUTRAL_ONLY_WORDS = GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL
export const isNeutralOnly = (
  assessment: Readonly<{ mentionedReviewCount: number; neutralOnlyReviewCount: number }>,
) =>
  assessment.mentionedReviewCount > 0 &&
  assessment.neutralOnlyReviewCount === assessment.mentionedReviewCount
/** The rating trend's sample rule: earlier and recent comments within the selected period. */
const TREND_MIN_BEFORE = 20
const TREND_MIN_RECENT = 10

/** Why the rating trend has no verdict, each reason in its own words. */
export function trendWithheldText({
  reason,
  before,
  recent,
  coverage,
}: Readonly<{
  reason: 'too_few_reviews' | 'analysis_incomplete'
  before: RatingTrendPeriod
  recent: RatingTrendPeriod
  coverage: CoverageWords
}>): string {
  if (reason === 'analysis_incomplete') {
    const { breakdown } = coverage
    if (breakdown.status === 'known' && breakdown.pendingTextReviewCount === 0)
      return 'Ratings aren’t compared because some comments in this period can’t be assessed'
    return 'Ratings are compared once every comment in this period is assessed'
  }
  if (before.reviewCount < TREND_MIN_BEFORE || recent.reviewCount < TREND_MIN_RECENT)
    return `Comparing needs ${TREND_MIN_BEFORE} comments dated ${windowDates(before.startLocalDate, before.endLocalDate)} and ${TREND_MIN_RECENT} dated ${windowDates(recent.startLocalDate, recent.endLocalDate)}. You have ${formatNumber(before.reviewCount)} and ${formatNumber(recent.reviewCount)}.`
  return trendAnswer('not_enough')
}

/**
 * One month of a detail's history: its supporting reviews against what was assessed
 * and what the month holds. A true zero only for an assessed month; an unknown month
 * gives no figure for support.
 */
export function monthSupportText({
  support,
  assessed,
  comments,
  pending = null,
  unavailable = null,
  unit = 'reports',
}: Readonly<{
  support: number
  assessed: number | null
  comments: number
  pending?: number | null
  unavailable?: number | null
  unit?: 'reports' | 'reviews'
}>): string {
  if (comments === 0) return 'No comments'
  if (assessed === null) return `Coverage unknown · ${commentsPhrase(comments)}`
  const supported = unit === 'reports' ? reportsPhrase(support) : reviewsPhrase(support)
  if (assessed === 0) {
    const parts = [
      pending ? `${formatNumber(pending)} waiting` : null,
      unavailable ? `${formatNumber(unavailable)} unavailable` : null,
    ].filter((part) => part !== null)
    const state = pending ? 'none assessed yet' : 'none assessed'
    return `${commentsPhrase(comments)} · ${state}${parts.length ? ` (${parts.join(', ')})` : ''}`
  }
  return assessed === comments
    ? `${supported} among ${formatNumber(assessed)} assessed`
    : `${supported} among ${formatNumber(assessed)} assessed · ${commentsPhrase(comments)}`
}
export const periodWords = (window: GuestVoiceWindow) =>
  ({
    '30d': 'the last 30 days',
    '90d': 'the last 90 days',
    '180d': 'the last 6 months',
    '365d': 'the last 12 months',
  })[window]
