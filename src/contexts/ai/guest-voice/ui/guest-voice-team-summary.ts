import type { ReviewTopicV3 } from '../contracts'
import { REVIEW_TOPIC_LABELS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { formatNumber } from '#/shared/format/format'
import { periodCoverageText, starOnlyText } from './guest-voice-coverage'
import {
  isAllAssessed,
  reviewsPhrase,
  windowDates,
  type CoverageWords,
} from './guest-voice-words'

/** The selected period as the page read carries it (`coverage.selected`). */
export type TeamSummaryPeriod = CoverageWords &
  Readonly<{ startLocalDate: string; endLocalDate: string; starOnlyCount: number }>

/**
 * What a team note may be built from: the dates and coverage of the selected period,
 * fixed topics and distinct review counts. Titles, causes, manager labels, item IDs,
 * links and comparisons are not part of it, so they cannot reach the clipboard.
 */
export type TeamSummaryInput = Readonly<{
  coverage: Readonly<{ selected: TeamSummaryPeriod }>
  guestsLove: readonly Readonly<{ topic: ReviewTopicV3 }>[]
  fixFirst: readonly Readonly<{ topic: ReviewTopicV3 }>[]
  everyTopic: readonly Readonly<{
    topic: ReviewTopicV3
    praiseReviews: number
    complaintReviews: number
  }>[]
  seriousConcerns: Readonly<{ groupCount: number; reviewCount: number }>
}>

/** The first three ranked items' fixed topics, each with its distinct reviews in that sense. */
function topicLine(
  read: TeamSummaryInput,
  items: readonly Readonly<{ topic: ReviewTopicV3 }>[],
  sense: 'praiseReviews' | 'complaintReviews',
): string {
  return [...new Set(items.slice(0, 3).map((item) => item.topic))]
    .map((topic) => {
      const count = read.everyTopic.find((row) => row.topic === topic)?.[sense] ?? 0
      return `${REVIEW_TOPIC_LABELS_V3[topic]} — ${reviewsPhrase(count)}`
    })
    .join('; ')
}

/** Serious reports as distinct reviews in groups; a zero is an all-clear only when every comment is assessed. */
function seriousLine(
  period: TeamSummaryPeriod,
  serious: TeamSummaryInput['seriousConcerns'],
): string {
  const { groupCount, reviewCount } = serious
  if (reviewCount > 0)
    return `Serious reports: ${reviewsPhrase(reviewCount)} in ${formatNumber(groupCount)} ${groupCount === 1 ? 'group' : 'groups'}.`
  if (isAllAssessed(period)) return 'Serious reports: none in this period.'
  if (period.textReviewCount === 0) return 'Serious reports: no comments in this period.'
  const { breakdown } = period
  if (breakdown.status === 'unknown') return 'Serious report count unavailable.'
  if (breakdown.analysedTextReviewCount === 0)
    return breakdown.pendingTextReviewCount > 0
      ? 'Serious reports can be checked once comments are assessed.'
      : 'Serious reports could not be checked.'
  const assessed = breakdown.analysedTextReviewCount
  return `Serious reports: none found in the ${formatNumber(assessed)} assessed ${assessed === 1 ? 'comment' : 'comments'}.`
}

/** Only fixed product labels, dates, distinct counts and coverage can enter the clipboard. */
export function guestVoiceTeamSummary(read: TeamSummaryInput): string {
  const { selected: period } = read.coverage
  const praise = topicLine(read, read.guestsLove, 'praiseReviews')
  const fix = topicLine(read, read.fixFirst, 'complaintReviews')
  const pending =
    period.breakdown.status === 'known' && period.breakdown.pendingTextReviewCount > 0
  return [
    `Customer voice · ${windowDates(period.startLocalDate, period.endLocalDate) ?? `${period.startLocalDate} to ${period.endLocalDate}`}`,
    periodCoverageText(period),
    ...(period.starOnlyCount > 0 ? [starOnlyText(period.starOnlyCount)] : []),
    ...(praise ? [`What customers praised: ${praise}.`] : []),
    ...(fix ? [`What to work on: ${fix}.`] : []),
    seriousLine(period, read.seriousConcerns),
    ...(pending ? ['Figures can change while comments are still being assessed.'] : []),
  ].join('\n')
}
