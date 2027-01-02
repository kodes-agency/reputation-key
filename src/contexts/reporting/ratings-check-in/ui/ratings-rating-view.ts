// "How did guests rate you?": the average of the period's stars and the star
// mix, with the earlier period beside it when the Compare switch is on. The
// average shows from 5 reviews; below that the answer is the counts and the
// stars themselves (owner decision 3, 2026-12-01). The band's answer is a status,
// so it is never tinted; the star rows share a verdict with their total, so a
// little more of every star is said as a section (owner decision 6). Pure.
import { sectionTotalTest } from '#/shared/domain/period/section-total-test'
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
  /** The compared period's count for the same stars, while comparing. */
  before: number | null
  /** "12 (44%)": the shown count, then its share once there are reviews enough. */
  shownText: string
  /** "3 (25%)": the same for the compared period; null while not comparing. */
  beforeText: string | null
  change: ChangeView | null
}>

export type RatingBandView = Readonly<{
  answer: string
  hint: string
  rows: readonly StarRowView[]
  total: number
  average: string | null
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

/** "12 (44%)", or just "12" while there are too few reviews for a percentage. */
const countWithShare = (count: number, all: number): string =>
  all >= MIN_EVENTS ? `${count} (${percentText(count, all)})` : String(count)

function rowsOf(
  current: StarMix,
  earlier: StarMix | null,
  noneIn: string,
): readonly StarRowView[] {
  const all = total(current)
  return STAR_ORDER.map((stars) => {
    const count = current[stars - 1] ?? 0
    const before = earlier ? (earlier[stars - 1] ?? 0) : null
    return {
      stars,
      count,
      share: all >= MIN_EVENTS ? percentText(count, all) : null,
      before,
      shownText: countWithShare(count, all),
      beforeText:
        before === null || earlier === null
          ? null
          : countWithShare(before, total(earlier)),
      change:
        before === null
          ? null
          : countChangeView(countChange(count, before), {
              risingIsGood: stars > LOW_STARS,
              withPercent: false,
              noneIn,
            }),
    }
  })
}

/**
 * "Each star is an ordinary move alone; together there are 15 more reviews": the
 * rows are all inside their own ordinary range but move one way, and the total is
 * past it. Empty when the rows say it themselves.
 */
function togetherSentence(current: StarMix, earlier: StarMix): string {
  const test = sectionTotalTest(
    STAR_ORDER.map((stars) => ({
      current: current[stars - 1] ?? 0,
      comparison: earlier[stars - 1] ?? 0,
    })),
  )
  if (test.verdict !== 'together') return ''
  const more = test.total.diff > 0
  return `Each star count is an ordinary move alone; together there are ${Math.abs(test.total.diff)} ${more ? 'more' : 'fewer'} reviews.`
}

function earlierHint(report: RatingsCheckIn, current: StarMix, earlier: StarMix): string {
  const words = earlierWords(report.period)
  const noun = words?.noun ?? 'the earlier period'
  const sentenceNoun = noun.charAt(0).toUpperCase() + noun.slice(1)
  if (total(earlier) === 0) return `${sentenceNoun} had no reviews.`
  if (total(current) < MIN_EVENTS || total(earlier) < MIN_EVENTS) {
    return `${sentenceNoun} had ${reviewsText(total(earlier))}: an average shows from ${MIN_EVENTS} reviews in each period.`
  }
  const result = averageChange(current, earlier)
  if (result.status !== 'change') return ''
  const view = averageChangeView(result)
  const together = togetherSentence(current, earlier)
  return [
    `Against ${starsText(result.comparison)} from ${reviewsText(result.comparisonEvents)} ${words?.when ?? noun}: ${changeSentence(view)}${noiseNote(view)}.`,
    together,
  ]
    .filter((part) => part !== '')
    .join(' ')
}

function plainHint(current: StarMix): string {
  return total(current) >= MIN_EVENTS
    ? 'The average of the stars customers gave in these days. The public rating covers the whole listing.'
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
  const words = earlierWords(report.period)
  return {
    answer: answerOf(current),
    hint: earlier
      ? earlierHint(report, current, earlier)
      : total(current) === 0
        ? ''
        : plainHint(current),
    rows: rowsOf(current, earlier, words?.noun ?? 'the compared period'),
    total: total(current),
    average: total(current) >= MIN_EVENTS ? mean(current).toFixed(1) : null,
    beforeTotal: earlier && total(earlier) > 0 ? total(earlier) : null,
  }
}
