// What Guest voice 2.0 says, as plain functions: the labels of the twelve topics, the
// way a figure is worded, the sentence that names the window. A component draws these
// and decides nothing about them, so each is tested by itself.
import type {
  GuestVoiceDisplayLabel,
  GuestVoiceWindow,
  ReviewTopicV3,
} from '../contracts'
import { automaticIssueGroup } from '../guest-voice-labels.contracts'
import {
  formatDate,
  formatLocalDate,
  formatMonthName,
  formatMonthYear,
  formatNumber,
} from '#/shared/format/format'
import { RANGE_PRESET_LABELS } from '#/shared/dashboard/dashboard-range'
import { REVIEW_TOPIC_LABELS_V3 } from '#/shared/analysis/review-topic-taxonomy'

export function topicLabel(topic: ReviewTopicV3): string {
  return REVIEW_TOPIC_LABELS_V3[topic]
}

/** "1 review", "19 reviews". */
export function reviewsPhrase(count: number): string {
  return `${formatNumber(count)} ${count === 1 ? 'review' : 'reviews'}`
}

/** "2.1★": the glyph is drawn for the eye, and the sentence is read in words. */
export function starsText(value: number): string {
  return `${value.toFixed(1)}★`
}

export type ChangeSense = 'complaint' | 'praise'

/** "1 comment", "1,234 comments": a review with text, the unit of every assessment count. */
export function commentsPhrase(count: number): string {
  return `${formatNumber(count)} ${count === 1 ? 'comment' : 'comments'}`
}

/** "4 star-only ratings": reviews without a comment, always counted apart from comments. */
export function starOnlyPhrase(count: number): string {
  return `${formatNumber(count)} star-only ${count === 1 ? 'rating' : 'ratings'}`
}

/** "1 report", "9 reports": each serious report is one distinct review. */
export function reportsPhrase(count: number): string {
  return `${formatNumber(count)} ${count === 1 ? 'report' : 'reports'}`
}

/**
 * A period's comments and what is known of their assessment, as the coverage rule
 * (`PeriodCoverage`) hands it over: a known breakdown sums to `textReviewCount`; an
 * unknown one carries no figures and is never read as zero.
 */
export type CoverageWords = Readonly<{
  textReviewCount: number
  breakdown:
    | Readonly<{
        status: 'known'
        analysedTextReviewCount: number
        pendingTextReviewCount: number
        unavailableTextReviewCount: number
      }>
    | Readonly<{ status: 'unknown' }>
}>

/** Whether every selected comment is assessed, with at least one comment: the only basis for an all-clear. */
export function isAllAssessed(coverage: CoverageWords): boolean {
  return (
    coverage.breakdown.status === 'known' &&
    coverage.textReviewCount > 0 &&
    coverage.breakdown.analysedTextReviewCount === coverage.textReviewCount
  )
}

/**
 * Whether the 365 days ending on the selected end day hold enough comments for patterns
 * (`AnnualEligibility`). `textReviewCount` is a complete year's total; a qualification
 * proved by a complete shorter window has none. An unknown year never carries a count.
 */
export type AnnualEligibilityWords =
  | Readonly<{ status: 'qualified'; textReviewCount: number | null }>
  | Readonly<{ status: 'below_ten'; textReviewCount: number }>
  | Readonly<{ status: 'unknown' }>

/** How the selected dates came about: chosen by the person, chosen automatically, or the 90-day fallback. */
export type SelectionWords = 'chosen' | 'automatic' | 'automatic_fallback_90d'

const WINDOW_NAMES: Readonly<Record<GuestVoiceWindow, string>> = {
  '30d': RANGE_PRESET_LABELS['30d'].toLowerCase(),
  '90d': RANGE_PRESET_LABELS['90d'].toLowerCase(),
  '180d': RANGE_PRESET_LABELS['180d'].toLowerCase(),
  '365d': RANGE_PRESET_LABELS['365d'].toLowerCase(),
}

/** The comments the automatic window aims to hold (`chooseEvidenceWindow`). */
const AUTOMATIC_TARGET = 60

/** The comments in the year that qualify patterns. */
const PATTERN_MINIMUM = 10

/**
 * One sentence naming the selected dates and what they hold, and no more: whether
 * patterns can be shown is `patternBasisSentence`'s, from the year.
 * "Last 90 days, chosen because it holds 128 comments (plus 96 star-only ratings)."
 */
export function windowSentence({
  selection,
  window,
  textReviewCount,
  starOnlyCount,
}: Readonly<{
  selection: SelectionWords
  window: GuestVoiceWindow
  textReviewCount: number
  starOnlyCount: number
}>): string {
  const period = `Last ${WINDOW_NAMES[window]}`
  const holds = `${textReviewCount === 0 ? 'no comments' : commentsPhrase(textReviewCount)}${
    starOnlyCount > 0 ? ` (plus ${starOnlyPhrase(starOnlyCount)})` : ''
  }`
  if (selection === 'chosen') return `${period}. It holds ${holds}.`
  if (selection === 'automatic_fallback_90d')
    return `${period}, used because longer periods hold more reviews than one read covers. It holds ${holds}.`
  // 12 months is where the choice stops: no shorter period held enough.
  return window === '365d' && textReviewCount < AUTOMATIC_TARGET
    ? `${period}, chosen because no shorter period holds enough comments. It holds ${holds}.`
    : `${period}, chosen because it holds ${holds}.`
}

/**
 * Why patterns are, or are not, shown: always the annual decision, never the selected
 * count. An unknown year is named as unknown and never given a number.
 */
export function patternBasisSentence({
  annual,
  selectedCommentCount,
  selectedStarOnlyCount,
  endLocalDate,
}: Readonly<{
  annual: AnnualEligibilityWords
  selectedCommentCount: number
  selectedStarOnlyCount: number
  endLocalDate: string
}>): string {
  const year = `the 12 months to ${formatLocalDate(endLocalDate) ?? endLocalDate}`
  if (selectedCommentCount === 0)
    return selectedStarOnlyCount > 0
      ? 'This period has star ratings only, so there are no comments to find patterns in.'
      : 'This period has no comments to find patterns in.'
  switch (annual.status) {
    case 'qualified':
      return annual.textReviewCount === null
        ? `Patterns are shown because this period alone holds ${commentsPhrase(selectedCommentCount)}.`
        : `Patterns use ${year}, which hold ${commentsPhrase(annual.textReviewCount)}.`
    case 'below_ten':
      return `Too few comments to spot patterns: ${year} hold ${formatNumber(annual.textReviewCount)}. Patterns need at least ${PATTERN_MINIMUM}.`
    case 'unknown':
      return `Patterns aren’t shown because the comments in ${year} couldn’t be counted.`
  }
}

/** Show both years when the window crosses New Year. */
export function windowDates(startLocalDate: string, endLocalDate: string): string | null {
  const start = formatLocalDate(startLocalDate, {
    year: startLocalDate.slice(0, 4) !== endLocalDate.slice(0, 4),
  })
  const end = formatLocalDate(endLocalDate)
  return start === null || end === null ? null : `${start} to ${end}`
}

const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/u

/** The day a review was left: "Oct 18, 2026", from a day or an instant. */
export function reviewDay(reviewedAt: string): string | null {
  return LOCAL_DAY.test(reviewedAt) ? formatLocalDate(reviewedAt) : formatDate(reviewedAt)
}

/** "Oct" labels a bar and "October 2026" names it, from a series month such as `2026-10`. */
export function monthLabel(month: string): Readonly<{ short: string; long: string }> {
  const first = `${month}-01T00:00:00.000Z`
  const name = formatMonthName(first)
  return {
    short: name === null ? month : name.slice(0, 3),
    long: formatMonthYear(first) ?? month,
  }
}

/** An automatic name without the number that only tells it from its twins. */
export function shownName({ text, source }: GuestVoiceDisplayLabel): string {
  if (source !== 'automatic') return text
  return automaticIssueGroup(text)?.label ?? text
}

/** The same words, whatever their capitals: a sheet does not say its title twice. */
export function sameWords(left: string | undefined, right: string): boolean {
  return left?.toLocaleLowerCase('en-US') === right.toLocaleLowerCase('en-US')
}
