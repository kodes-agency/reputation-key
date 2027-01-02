// The small words every Ratings band shares: how a count, an average and a share
// are written, what the earlier period is called, and how a change reads. Pure.
// The rules for when a change is news (noise) and when a figure shows only its
// counts live in `#/shared/domain/period/period-change`.
import {
  MIN_EVENTS,
  type AverageChange,
  type CountChange,
  type ShareChange,
  type TimeChange,
} from '#/shared/domain/period/period-change'
import type { LocalDateWindow } from '#/shared/domain/period/period-plan'
import { windowWords } from '#/shared/domain/period/compare-window-words'
import {
  formatLocalDate,
  formatMonthName,
  formatNumber,
  formatSignedPercent,
} from '#/shared/format/format'
import type { RatingsPeriodReport } from '../contracts'

const MINUS = '−'

/** The star glyph after a figure kept to one decimal: "4.4★". */
export const starsText = (value: number): string => `${value.toFixed(1)}★`

export const reviewsText = (count: number): string =>
  `${formatNumber(count)} ${count === 1 ? 'review' : 'reviews'}`

export const newReviewsText = (count: number): string =>
  `${formatNumber(count)} new ${count === 1 ? 'review' : 'reviews'}`

/** "Nov 3": a Property-local date, without its year. */
export const dayText = (localDate: string): string =>
  formatLocalDate(localDate, { year: false }) ?? localDate

export const percentText = (part: number, whole: number): string =>
  `${Math.round((part / whole) * 100)}%`

/** "71%", or "2 of 3" while there are too few for a percentage. */
export const shareText = (part: number, whole: number): string =>
  whole < MIN_EVENTS ? `${part} of ${whole}` : percentText(part, whole)

/** "about 5 hours", "about 2.5 days": a half-way time is an estimate, so it says so. */
export function aboutHoursText(hours: number): string {
  if (hours < 1) return 'under 1 hour'
  if (hours < 48) {
    const rounded = Math.round(hours)
    return `about ${rounded} ${rounded === 1 ? 'hour' : 'hours'}`
  }
  const days = Math.round((hours / 24) * 10) / 10
  return `about ${formatNumber(days)} days`
}

/** "Nov 3, Nov 9 and Nov 21". */
export function listText(items: readonly string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

/** "5★, 4★": each review's stars, highest first. */
export const starsListText = (stars: readonly number[]): string =>
  stars.map((value) => `${value}★`).join(', ')

const monthName = (localDate: string): string => {
  const [year = 0, month = 1] = localDate.split('-').map(Number)
  return formatMonthName(new Date(Date.UTC(year, month - 1, 1)), 'UTC') ?? localDate
}

/** Both ends of a window, "Nov 3 – 30", years only when it is not this year's. */
export function windowText(window: LocalDateWindow, referenceYear: number): string {
  const withYear =
    Number(window.startLocalDate.slice(0, 4)) !== referenceYear ||
    Number(window.endLocalDate.slice(0, 4)) !== referenceYear
  return windowWords(window, withYear)
}

/**
 * What the compared window is called in a sentence: "the 28 days before" for
 * the default 28 days (VISUAL-SYSTEM.md line 131: "A headline says 'than in
 * November' or 'than the 28 days before'"), its dates for any other length,
 * "October" for a month.
 */
export type EarlierWords = Readonly<{
  /** "the 28 days before", "Oct 28 – Nov 3", "October", "the same days last year". */
  noun: string
  /** After "against 4.2★": "in October", "in Oct 28 – Nov 3", "the 28 days before". */
  when: string
}>

export function earlierWords(period: RatingsPeriodReport): EarlierWords | null {
  const earlier = period.comparison
  if (earlier === null) return null
  switch (period.comparisonKind) {
    case 'previous': {
      if (period.key === '28d') {
        return { noun: 'the 28 days before', when: 'the 28 days before' }
      }
      const dates = windowText(earlier, Number(period.current.startLocalDate.slice(0, 4)))
      return { noun: dates, when: `in ${dates}` }
    }
    case 'month_before': {
      const month = monthName(earlier.startLocalDate)
      return { noun: month, when: `in ${month}` }
    }
    case 'month': {
      // A picked month, earlier or later: the year is named when it is not the shown one.
      const sameYear =
        earlier.startLocalDate.slice(0, 4) === period.current.startLocalDate.slice(0, 4)
      const month = sameYear
        ? monthName(earlier.startLocalDate)
        : `${monthName(earlier.startLocalDate)} ${earlier.startLocalDate.slice(0, 4)}`
      return { noun: month, when: `in ${month}` }
    }
    case 'last_year':
      return period.kind === 'month'
        ? lastYearMonthWords(earlier.startLocalDate)
        : { noun: 'the same days last year', when: 'the same days last year' }
    default:
      return null
  }
}

function lastYearMonthWords(startLocalDate: string): EarlierWords {
  const label = `${monthName(startLocalDate)} ${startLocalDate.slice(0, 4)}`
  return { noun: label, when: `in ${label}` }
}

/** How a change reads: its text, which way it went, and whether it is news. */
export type ChangeView = Readonly<{
  /** "+3 · +50%", "+0.2★", "+9 pts", "No change". */
  text: string
  /** For a screen reader: "Up", "Down", "No change". */
  lead: string
  direction: 'up' | 'down' | 'flat'
  /** Past ordinary ups and downs: green or red ink; a smaller move stays grey. */
  moved: boolean
  /** Whether a rise is good news; false for the stars that are bad when they grow. */
  risingIsGood: boolean
  /** What `MetricDelta` draws, so one renderer writes every change (VISUAL-SYSTEM §5). */
  delta: Readonly<{
    value: number
    unit: 'count' | 'stars' | 'share' | 'time'
    percent?: number | null
    withPercent?: boolean
    noneIn?: string
  }>
}>

const signOf = (value: number): string => (value < 0 ? MINUS : '+')

function directionOf(value: number): ChangeView['direction'] {
  if (value === 0) return 'flat'
  return value > 0 ? 'up' : 'down'
}

const leadOf = (direction: ChangeView['direction']): string =>
  direction === 'up' ? 'Up' : direction === 'down' ? 'Down' : 'No change'

export function countChangeView(
  change: CountChange,
  options: Readonly<{
    risingIsGood?: boolean
    /** The compared window by name, "October": what "none in …" says when it had none. */
    noneIn?: string
    /** Leave the percent out of a count that sits beside its own share: "+9". */
    withPercent?: boolean
    /** Overrides the noise test when another rule (the per-day rule) decides what matters. */
    moved?: boolean
  }> = {},
): ChangeView {
  const direction = directionOf(change.diff)
  const count = `${signOf(change.diff)}${formatNumber(Math.abs(change.diff))}`
  const withPercent = options.withPercent ?? true
  const tail =
    change.percent === null
      ? ` · none in ${options.noneIn ?? 'the compared period'}`
      : withPercent
        ? ` · ${formatSignedPercent(change.percent)}`
        : ''
  return {
    text: direction === 'flat' ? 'No change' : `${count}${tail}`,
    lead: leadOf(direction),
    direction,
    moved: options.moved ?? !change.noise,
    risingIsGood: options.risingIsGood ?? true,
    delta: {
      value: change.diff,
      unit: 'count',
      percent: change.percent,
      withPercent,
      ...(options.noneIn === undefined ? {} : { noneIn: options.noneIn }),
    },
  }
}

export function averageChangeView(change: AverageChange): ChangeView {
  const direction = directionOf(change.diff)
  return {
    text:
      direction === 'flat'
        ? 'No change'
        : `${signOf(change.diff)}${Math.abs(change.diff).toFixed(1)}★`,
    lead: leadOf(direction),
    direction,
    moved: !change.noise,
    risingIsGood: true,
    delta: { value: change.diff, unit: 'stars' },
  }
}

export function shareChangeView(change: ShareChange): ChangeView {
  const direction = directionOf(change.diffPoints)
  return {
    text:
      direction === 'flat'
        ? 'No change'
        : `${signOf(change.diffPoints)}${Math.abs(change.diffPoints)} pts`,
    lead: leadOf(direction),
    direction,
    moved: !change.noise,
    risingIsGood: true,
    delta: { value: change.diffPoints, unit: 'share' },
  }
}

/**
 * A change in the typical reply time: "7 hours faster". Hours falling is the
 * good direction, so a rise is not good news.
 */
export function timeChangeView(change: TimeChange): ChangeView {
  const direction = directionOf(change.diffHours)
  const hours = Math.abs(change.diffHours)
  return {
    text:
      direction === 'flat'
        ? 'No change'
        : `${formatNumber(hours)} ${hours === 1 ? 'hour' : 'hours'} ${direction === 'down' ? 'faster' : 'slower'}`,
    lead: leadOf(direction),
    direction,
    moved: !change.noise,
    risingIsGood: false,
    delta: { value: change.diffHours, unit: 'time' },
  }
}

/** A change in a figure Google rounds itself (the shown tenth): never noise, always news. */
export function shownChangeView(from: number, to: number): ChangeView {
  const diff = Math.round((to - from) * 10) / 10
  const direction = directionOf(diff)
  return {
    text:
      direction === 'flat' ? 'No change' : `${signOf(diff)}${Math.abs(diff).toFixed(1)}★`,
    lead: leadOf(direction),
    direction,
    moved: direction !== 'flat',
    risingIsGood: true,
    delta: { value: diff, unit: 'stars' },
  }
}

/** The change, spelt out for a sentence: "up 0.2★", "down 3 · 50%", "no change". */
export function changeSentence(view: ChangeView): string {
  if (view.direction === 'flat') return 'no change'
  const body = view.text.replace(/^[+−]/u, '')
  return `${view.direction === 'up' ? 'up' : 'down'} ${body}`
}

/** "(a small move)" when a change is inside ordinary ups and downs. */
export const noiseNote = (view: ChangeView): string =>
  view.direction !== 'flat' && !view.moved
    ? ' (a small move, within the usual ups and downs)'
    : ''

export const yearOf = (localDate: string): number => Number(localDate.slice(0, 4))
