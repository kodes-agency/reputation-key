// "Are more guests reviewing?": how many new reviews came, week by week and by
// stars. Below 10 reviews a sentence that names the days replaces the bars: a
// bar of 0 or 1 says less than the dates do. When the two windows differ in
// length by more than 10% the per-day rate joins the totals, and the headline,
// the arrow and the tint need both to agree (owner decision 4). Pure.
import {
  compareKeyWords,
  windowDays,
  windowWords,
  type CompareKeyWords,
} from '#/shared/domain/period/compare-window-words'
import { lengthRule, type LengthRule } from '#/shared/domain/period/period-length-rule'
import {
  MIN_EVENTS,
  countChange,
  type StarMix,
} from '#/shared/domain/period/period-change'
import type { RatingsBar, RatingsCheckIn } from '../contracts'
import { formatSignedPercent } from '#/shared/format/format'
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
  yearOf,
  type ChangeView,
  type EarlierWords,
} from './ratings-words'

/** Below this many reviews a pattern is not worth drawing. */
const FEW_REVIEWS = 10

export type VolumeBarView = Readonly<{
  /** "Nov 3" or "Nov 3 – Nov 9". */
  label: string
  /** The same days without the year, for under a narrow column; the header names it. */
  axisLabel: string
  startLocalDate: string
  stars: StarMix
  count: number
  /** The bar's average, from 5 reviews; null below. */
  average: number | null
  /** The compared period's bar in the same place while comparing; null otherwise. */
  compared: Readonly<{ label: string; count: number }> | null
}>

export type VolumeBandView = Readonly<{
  answer: string
  hint: string
  /** Tinted only when the headline states a change that matters. */
  tone: 'positive' | 'negative' | 'neutral'
  change: ChangeView | null
  /** The key's two chips (dates, with lengths when they differ); null while not comparing. */
  key: CompareKeyWords | null
  /** What the evidence is: a sentence naming the days, or bars (with a table). */
  evidence:
    | Readonly<{ kind: 'dates'; sentence: string }>
    | Readonly<{ kind: 'bars'; unit: 'day' | 'week'; bars: readonly VolumeBarView[] }>
}>

const sum = (mix: StarMix): number => mix.reduce((total, count) => total + count, 0)

function axisLabelOf(bar: RatingsBar): string {
  if (bar.unit === 'day') return dayText(bar.startLocalDate)
  // A week over New Year would name its first year even when no year is asked for.
  return yearOf(bar.startLocalDate) === yearOf(bar.endLocalDate)
    ? windowWords(bar)
    : `${dayText(bar.startLocalDate)} – ${dayText(bar.endLocalDate)}`
}

// The header line states the years; a week needs its own only where the page spans
// so long that the same days come round twice.
function labelOf(bar: RatingsBar, yearsInLabels: boolean): string {
  return yearsInLabels && bar.unit === 'week' ? windowWords(bar, true) : axisLabelOf(bar)
}

const LONGEST_YEAR_DAYS = 366

function spansOverAYear({ current, comparison }: RatingsCheckIn['period']): boolean {
  const windows = comparison === null ? [current] : [current, comparison]
  // ISO dates sort in calendar order.
  const dates = windows
    .flatMap((window) => [window.startLocalDate, window.endLocalDate])
    .sort()
  const startLocalDate = dates[0] ?? current.startLocalDate
  const endLocalDate = dates.at(-1) ?? current.endLocalDate
  return windowDays({ startLocalDate, endLocalDate }) > LONGEST_YEAR_DAYS
}

function barOf(
  bar: RatingsBar,
  earlier: RatingsBar | null,
  yearsInLabels: boolean,
): VolumeBarView {
  const count = sum(bar.stars)
  const stars = bar.stars.reduce((total, n, index) => total + n * (index + 1), 0)
  return {
    label: labelOf(bar, yearsInLabels),
    axisLabel: axisLabelOf(bar),
    compared:
      earlier === null
        ? null
        : { label: labelOf(earlier, yearsInLabels), count: sum(earlier.stars) },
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

function answerOf(
  count: number,
  before: number | null,
  nounWhen: string | null,
  rule: LengthRule | null,
): string {
  if (before === null || nounWhen === null || rule === null) return newReviewsText(count)
  const change = countChange(count, before)
  if (rule.wording === 'per_day_change' && rule.perDayPercent !== null) {
    const percent = Math.round(Math.abs(rule.perDayPercent))
    return `About ${percent}% ${rule.perDayPercent > 0 ? 'more' : 'fewer'} reviews a day than ${nounWhen}`
  }
  if (rule.wording === 'much_like_day_for_day')
    return `${newReviewsText(count)}, much like ${nounWhen}, day for day`
  if (change.diff === 0) return `${newReviewsText(count)}, the same as ${nounWhen}`
  if (change.noise) return `${newReviewsText(count)}, much like ${nounWhen}`
  return `${Math.abs(change.diff)} ${change.diff > 0 ? 'more' : 'fewer'} reviews than ${nounWhen}`
}

const oneDecimal = (value: number): string => String(Number(value.toFixed(1)))

/** "Reviews a day: 1.1 against 1.4 · −21% a day", printed when one period is far longer. */
function perDayText(rule: LengthRule | null): string {
  if (rule === null || !rule.far) return ''
  const percent =
    rule.perDayPercent === null
      ? ''
      : ` · ${formatSignedPercent(rule.perDayPercent)} a day`
  return ` Reviews a day: ${oneDecimal(rule.shownPerDay)} against ${oneDecimal(rule.comparedPerDay)}${percent}.`
}

function hintOf(
  report: RatingsCheckIn,
  count: number,
  before: number | null,
  change: ChangeView | null,
  rule: LengthRule | null,
): string {
  const words = earlierWords(report.period)
  if (before === null || change === null || words === null) {
    const perWeek = (count / Math.max(1, report.period.current.dayCount)) * 7
    return `About ${Number(perWeek.toFixed(1))} a week.`
  }
  return `${count} against ${before} ${words.when}: ${changeSentence(change)}${noiseNote(change)}.${perDayText(rule)}`
}

function toneOf(change: ChangeView | null): VolumeBandView['tone'] {
  if (change === null || !change.moved) return 'neutral'
  return change.direction === 'up'
    ? 'positive'
    : change.direction === 'down'
      ? 'negative'
      : 'neutral'
}

export function volumeBandView(report: RatingsCheckIn): VolumeBandView {
  const count = sum(report.stars.current)
  const before = report.stars.comparison === null ? null : sum(report.stars.comparison)
  const compared = report.period.comparison
  const words = earlierWords(report.period)
  const rule =
    before === null || compared === null
      ? null
      : lengthRule(
          { total: count, days: report.period.current.dayCount },
          { total: before, days: compared.dayCount },
        )
  const change =
    before === null
      ? null
      : countChangeView(countChange(count, before), {
          noneIn: words?.noun ?? 'the compared period',
          ...(rule === null ? {} : { moved: rule.matters }),
        })
  const noun = words === null || before === null ? null : words.noun
  const referenceYear = yearOf(report.period.throughLocalDate)
  return {
    answer: answerOf(count, before, noun, rule),
    hint:
      count === 0 && before === null ? '' : hintOf(report, count, before, change, rule),
    tone: toneOf(change),
    change,
    key:
      compared === null
        ? null
        : compareKeyWords(report.period.current, compared, referenceYear),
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
              barOf(
                bar,
                report.comparisonBars?.[index] ?? null,
                spansOverAYear(report.period),
              ),
            ),
          },
  }
}
