// "Are more guests reviewing?": how many new reviews came, week by week and by
// stars. Below 10 reviews a sentence that names the days replaces the bars: a
// bar of 0 or 1 says less than the dates do. Pure.
import {
  MIN_EVENTS,
  countChange,
  type StarMix,
} from '#/shared/domain/period/period-change'
import type { RatingsBar, RatingsCheckIn } from '../contracts'
import {
  changeSentence,
  countChangeView,
  dayText,
  earlierWords,
  listText,
  newReviewsText,
  noiseNote,
  reviewsText,
  starsListText,
  windowText,
  yearOf,
  type ChangeView,
  type EarlierWords,
} from './ratings-words'

/** Below this many reviews a pattern is not worth drawing. */
const FEW_REVIEWS = 10

export type VolumeBarView = Readonly<{
  /** "Nov 3" or "Nov 3 – Nov 9". */
  label: string
  startLocalDate: string
  stars: StarMix
  count: number
  /** The bar's average, from 5 reviews; null below. */
  average: number | null
  /** The earlier period's bar in the same place while comparing; null otherwise. */
  earlier: Readonly<{ label: string; count: number }> | null
}>

export type VolumeBandView = Readonly<{
  answer: string
  hint: string
  tone: 'positive' | 'neutral'
  change: ChangeView | null
  /** What the evidence is: a sentence naming the days, or bars (with a table). */
  evidence:
    | Readonly<{ kind: 'dates'; sentence: string }>
    | Readonly<{ kind: 'bars'; unit: 'day' | 'week'; bars: readonly VolumeBarView[] }>
}>

const sum = (mix: StarMix): number => mix.reduce((total, count) => total + count, 0)

function labelOf(bar: RatingsBar, referenceYear: number): string {
  return bar.unit === 'day'
    ? dayText(bar.startLocalDate)
    : windowText(
        {
          startLocalDate: bar.startLocalDate,
          endLocalDate: bar.endLocalDate,
          dayCount: 0,
        },
        referenceYear,
      )
}

function barOf(
  bar: RatingsBar,
  earlier: RatingsBar | null,
  referenceYear: number,
): VolumeBarView {
  const count = sum(bar.stars)
  const stars = bar.stars.reduce((total, n, index) => total + n * (index + 1), 0)
  return {
    label: labelOf(bar, referenceYear),
    earlier:
      earlier === null
        ? null
        : { label: labelOf(earlier, referenceYear), count: sum(earlier.stars) },
    startLocalDate: bar.startLocalDate,
    stars: bar.stars,
    count,
    average: count >= MIN_EVENTS ? stars / count : null,
  }
}

function datesSentence(report: RatingsCheckIn): string {
  if (report.reviewDays.length === 0) return 'None in these days.'
  const days = report.reviewDays.map(
    (day) => `${dayText(day.localDate)} (${starsListText(day.stars)})`,
  )
  return `They came on ${listText(days)}.`
}

/** " October: 3 reviews." for the sentence that names the days, while comparing. */
function earlierCount(words: EarlierWords | null, before: number | null): string {
  if (words === null || before === null) return ''
  return ` ${words.noun.charAt(0).toUpperCase()}${words.noun.slice(1)}: ${reviewsText(before)}.`
}

function answerOf(count: number, before: number | null, nounWhen: string | null): string {
  if (before === null || nounWhen === null) return newReviewsText(count)
  const change = countChange(count, before)
  if (change.diff === 0) return `${newReviewsText(count)}, the same as ${nounWhen}`
  if (change.noise) return `${newReviewsText(count)}, much like ${nounWhen}`
  return `${Math.abs(change.diff)} ${change.diff > 0 ? 'more' : 'fewer'} reviews than ${nounWhen}`
}

function hintOf(
  report: RatingsCheckIn,
  count: number,
  before: number | null,
  change: ChangeView | null,
): string {
  const words = earlierWords(report.period)
  if (before === null || change === null || words === null) {
    const perWeek = (count / Math.max(1, report.period.current.dayCount)) * 7
    return `About ${Number(perWeek.toFixed(1))} a week.`
  }
  return `${count} against ${before} ${words.when}: ${changeSentence(change)}${noiseNote(change)}.`
}

export function volumeBandView(report: RatingsCheckIn): VolumeBandView {
  const count = sum(report.stars.current)
  const before = report.stars.comparison === null ? null : sum(report.stars.comparison)
  const words = earlierWords(report.period)
  const change = before === null ? null : countChangeView(countChange(count, before))
  const noun = words === null || before === null ? null : words.noun
  const referenceYear = yearOf(report.period.throughLocalDate)
  return {
    answer: answerOf(count, before, noun),
    hint: count === 0 && before === null ? '' : hintOf(report, count, before, change),
    tone: change?.direction === 'up' && change.moved ? 'positive' : 'neutral',
    change,
    evidence:
      count < FEW_REVIEWS
        ? {
            kind: 'dates',
            sentence: `Too few for a pattern. ${datesSentence(report)}${earlierCount(words, before)}`,
          }
        : {
            kind: 'bars',
            unit: report.bars[0]?.unit ?? 'week',
            bars: report.bars.map((bar, index) =>
              barOf(bar, report.comparisonBars?.[index] ?? null, referenceYear),
            ),
          },
  }
}
