// "How did guests rate you?": the average of the period's stars and the star
// mix, with the earlier period beside it when the Compare switch is on. The
// average shows from 5 reviews; below that the answer is the counts and the
// stars themselves (owner decision 3, 2026-12-01). Pure.
import {
  MIN_EVENTS,
  averageChange,
  countChange,
  type StarMix,
} from '#/shared/domain/period/period-change'
import type { RatingsCheckIn } from '../contracts'
import {
  averageChangeView,
  changeSentence,
  countChangeView,
  earlierWords,
  newReviewsText,
  noiseNote,
  percentText,
  reviewsText,
  starsListText,
  starsText,
  type ChangeView,
} from './ratings-words'

const STAR_ORDER = [5, 4, 3, 2, 1] as const
/** A rise in these stars is not good news. */
const LOW_STARS = 3

export type StarRowView = Readonly<{
  stars: number
  count: number
  /** "40%", or null while there are too few reviews for a percentage. */
  share: string | null
  /** The earlier period's count for the same stars, while comparing. */
  before: number | null
  change: ChangeView | null
}>

export type RatingBandView = Readonly<{
  answer: string
  hint: string
  tone: 'positive' | 'neutral'
  rows: readonly StarRowView[]
  total: number
  /** The earlier period's total, while comparing and it had reviews. */
  beforeTotal: number | null
}>

const total = (mix: StarMix): number => mix.reduce((sum, count) => sum + count, 0)

const mean = (mix: StarMix): number =>
  mix.reduce((sum, count, index) => sum + count * (index + 1), 0) / total(mix)

function starsOf(mix: StarMix): readonly number[] {
  return STAR_ORDER.flatMap((stars) =>
    Array.from({ length: mix[stars - 1] ?? 0 }, () => stars),
  )
}

function rowsOf(current: StarMix, earlier: StarMix | null): readonly StarRowView[] {
  const all = total(current)
  return STAR_ORDER.map((stars) => {
    const count = current[stars - 1] ?? 0
    const before = earlier ? (earlier[stars - 1] ?? 0) : null
    return {
      stars,
      count,
      share: all >= MIN_EVENTS ? percentText(count, all) : null,
      before,
      change:
        before === null
          ? null
          : countChangeView(countChange(count, before), {
              risingIsGood: stars > LOW_STARS,
            }),
    }
  })
}

function earlierHint(
  report: RatingsCheckIn,
  current: StarMix,
  earlier: StarMix,
): Readonly<{ hint: string; positive: boolean }> {
  const words = earlierWords(report.period)
  const noun = words?.noun ?? 'the earlier period'
  const sentenceNoun = noun.charAt(0).toUpperCase() + noun.slice(1)
  if (total(earlier) === 0)
    return { hint: `${sentenceNoun} had no reviews.`, positive: false }
  if (total(current) < MIN_EVENTS || total(earlier) < MIN_EVENTS) {
    return {
      hint: `${sentenceNoun} had ${reviewsText(total(earlier))}: an average shows from ${MIN_EVENTS} reviews in each period.`,
      positive: false,
    }
  }
  const result = averageChange(current, earlier)
  if (result.status !== 'change') return { hint: '', positive: false }
  const view = averageChangeView(result)
  return {
    hint: `Against ${starsText(result.comparison)} from ${reviewsText(result.comparisonEvents)} ${words?.when ?? noun}: ${changeSentence(view)}${noiseNote(view)}.`,
    positive: view.direction === 'up' && view.moved,
  }
}

function plainHint(current: StarMix): string {
  return total(current) >= MIN_EVENTS
    ? 'The average of the stars guests gave in these days. Google’s own figure is further down.'
    : `An average shows from ${MIN_EVENTS} reviews. The stars are below.`
}

function answerOf(current: StarMix): string {
  const count = total(current)
  if (count === 0) return 'No new reviews in these days'
  if (count < MIN_EVENTS)
    return `${newReviewsText(count)} (${starsListText(starsOf(current))})`
  return `${starsText(mean(current))} from ${reviewsText(count)}`
}

export function ratingBandView(report: RatingsCheckIn): RatingBandView {
  const current = report.stars.current
  const earlier = report.stars.comparison
  const earlierPart = earlier ? earlierHint(report, current, earlier) : null
  return {
    answer: answerOf(current),
    hint: earlierPart ? earlierPart.hint : total(current) === 0 ? '' : plainHint(current),
    tone: earlierPart?.positive ? 'positive' : 'neutral',
    rows: rowsOf(current, earlier),
    total: total(current),
    beforeTotal: earlier && total(earlier) > 0 ? total(earlier) : null,
  }
}
