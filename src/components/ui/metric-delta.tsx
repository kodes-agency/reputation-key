import { ArrowDown, ArrowUp } from 'lucide-react'
import { formatNumber, formatSignedPercent } from '#/shared/format/format'
import { cn } from '#/shared/class-names/utils'

export type MetricDeltaDirection = 'up' | 'down' | 'flat'

export type MetricDeltaUnit = 'points' | 'percent' | 'count' | 'share' | 'stars' | 'time'

export type MetricDeltaProps = Readonly<{
  /**
   * The signed change from the compared period: positive is up, negative is down.
   * For `time` it is hours, and negative is faster.
   */
  value: number
  /**
   * The one way a change is written (VISUAL-SYSTEM §5):
   * - `count`: "+4,710 · +34%", or "+5 · none in November" when the compared figure was zero.
   * - `stars`: a rating's change, "+0.2★".
   * - `share`: whole percentage points, "+9 pts".
   * - `time`: a typical time in words, "24 hours faster": green when faster, never an arrow.
   * - `percent` prints a trailing % and drops trailing zeros ("12%"). `points` (the default)
   *   prints the bare figure and keeps its decimals ("1.0"), as the headline figure it
   *   qualifies does ("4.0"). Both are the older writing and carry no sign; new callers
   *   use `count`, `stars` or `share`.
   */
  unit?: MetricDeltaUnit
  /**
   * `count` only: the change as a percent of the compared figure, or `null` when that
   * figure was zero. The count (`value`) is always shown, at any size.
   */
  percent?: number | null
  /**
   * `count` with a `null` percent: names the compared window, "none in November".
   * Never its place in time: the compared month can be the later one.
   */
  noneIn?: string
  /**
   * The move is within what chance explains. It keeps its number but drops the arrow
   * and the red / green for neutral ink: arrow and colour come together, and only
   * when the move matters.
   */
  noise?: boolean
  /**
   * A rise is bad news (1 to 3 stars): the red and green swap. The arrow still points
   * the way the figure went. Ignored for `time`, where faster is always the good way.
   */
  riseIsBad?: boolean
  /** The decimals to keep, at most for `percent` and exactly for `points`. Defaults to one. */
  fractionDigits?: number
  /**
   * A count beside its own share ("12 (44%)") leaves the percent change out: "+9".
   * A compared zero still says "none in …", because there is no percent to leave.
   */
  withPercent?: boolean
  /**
   * What a count counts ("ratings"), written after the number when the compared
   * figure was zero: "+5 ratings · none in last month". Ignored otherwise.
   */
  noun?: string
  /** Names the compared window, e.g. "than in November" or "vs the 28 days before". */
  comparisonLabel: string
  className?: string
}>

const DEFAULT_FRACTION_DIGITS = 1
const HOURS_PER_DAY = 24
const MINUTES_PER_HOUR = 60
const DAYS_FROM_HOURS = 48

/**
 * Which way a change went. A move too small to show at the digits kept is flat,
 * because "up 0" is not a change a reader can act on.
 */
export function metricDeltaDirection(
  value: number,
  fractionDigits: number = DEFAULT_FRACTION_DIGITS,
): MetricDeltaDirection {
  const shown = Number(Math.abs(value).toFixed(fractionDigits))
  if (shown === 0) return 'flat'
  return value > 0 ? 'up' : 'down'
}

const MINUS = '\u2212'

function signed(value: number, text: string): string {
  return `${value < 0 ? MINUS : '+'}${text}`
}

function countText(
  value: number,
  percent: number | null,
  noneIn: string | undefined,
  noun: string | undefined,
  withPercent: boolean,
): string {
  const count = signed(value, formatNumber(Math.abs(value), { maximumFractionDigits: 0 }))
  if (percent === null)
    return `${noun ? `${count} ${noun}` : count} \u00b7 none in ${noneIn ?? 'the compared period'}`
  return withPercent ? `${count} \u00b7 ${formatSignedPercent(percent)}` : count
}

function plural(count: number, one: string): string {
  return `${count} ${count === 1 ? one : `${one}s`}`
}

/** A span of hours in words: "30 minutes", "24 hours", "3 days". Null when it rounds to nothing. */
export function timeSpanWords(hours: number): string | null {
  const size = Math.abs(hours)
  if (size >= DAYS_FROM_HOURS) return plural(Math.round(size / HOURS_PER_DAY), 'day')
  if (size >= 1) return plural(Math.round(size), 'hour')
  const minutes = Math.round(size * MINUTES_PER_HOUR)
  return minutes >= 1 ? plural(minutes, 'minute') : null
}

type Reading = Readonly<{ text: string; direction: MetricDeltaDirection; good: boolean }>

function readChange(
  value: number,
  unit: MetricDeltaUnit,
  {
    percent,
    noneIn,
    noun,
    withPercent,
    fractionDigits,
  }: {
    percent: number | null
    noneIn?: string
    noun?: string
    withPercent: boolean
    fractionDigits: number
  },
): Reading {
  if (unit === 'time') {
    const words = timeSpanWords(value)
    if (words === null) return { text: '', direction: 'flat', good: true }
    return {
      text: `${words} ${value < 0 ? 'faster' : 'slower'}`,
      direction: value < 0 ? 'down' : 'up',
      good: value < 0,
    }
  }
  const digits =
    unit === 'count' || unit === 'share' ? 0 : unit === 'stars' ? 1 : fractionDigits
  const direction = metricDeltaDirection(value, digits)
  const good = value > 0
  if (unit === 'count')
    return { text: countText(value, percent, noneIn, noun, withPercent), direction, good }
  if (unit === 'stars')
    return { text: signed(value, `${Math.abs(value).toFixed(1)}\u2605`), direction, good }
  if (unit === 'share')
    return { text: signed(value, `${Math.round(Math.abs(value))} pts`), direction, good }
  const size = formatNumber(Math.abs(value), {
    maximumFractionDigits: digits,
    ...(unit === 'points' ? { minimumFractionDigits: digits } : {}),
  })
  return {
    text: signed(value, `${size}${unit === 'percent' ? '%' : ''}`),
    direction,
    good,
  }
}

const DIRECTION_STYLE = {
  up: { Icon: ArrowUp, word: 'Up' },
  down: { Icon: ArrowDown, word: 'Down' },
} as const

const inkOf = (noise: boolean, isGood: boolean): string =>
  noise ? 'text-muted-foreground' : isGood ? 'text-positive' : 'text-negative'

/**
 * A period-over-period change, the one renderer every page uses (VISUAL-SYSTEM §5).
 * A move that matters has an arrow, the size, the compared window and a
 * green / red ink (the text-grade `--positive` / `--negative` pair), with the
 * direction in words for a reader who cannot see either. A move inside ordinary
 * ups and downs (`noise`) keeps its number and loses both the arrow and the colour.
 * A time (`unit="time"`) says its direction in its own words and takes no arrow.
 * The words give the box its baseline (`items-baseline`), so a change inside a
 * sentence sits on the sentence's baseline. Callers own the cases around it (no
 * comparable period, too few ratings).
 */
export function MetricDelta({
  value,
  unit = 'points',
  percent = null,
  noneIn,
  noun,
  withPercent = true,
  noise = false,
  riseIsBad = false,
  fractionDigits = DEFAULT_FRACTION_DIGITS,
  comparisonLabel,
  className,
}: MetricDeltaProps) {
  const { text, direction, good } = readChange(value, unit, {
    percent,
    noneIn,
    noun,
    withPercent,
    fractionDigits,
  })
  if (direction === 'flat') {
    return (
      <span data-slot="metric-delta" data-direction="flat" className={className}>
        No change
        {comparisonLabel === '' ? null : (
          <>
            {' '}
            <span className="inline-block">{comparisonLabel}</span>
          </>
        )}
      </span>
    )
  }

  const { Icon, word } = DIRECTION_STYLE[direction]
  const ink = inkOf(noise, riseIsBad && unit !== 'time' ? !good : good)
  const showsArrow = !noise && unit !== 'time'
  // "none in <window>" already names the window; saying it again would repeat it.
  const label = unit === 'count' && percent === null ? '' : comparisonLabel
  return (
    <span
      data-slot="metric-delta"
      data-direction={direction}
      data-noise={noise || undefined}
      className={cn(
        'inline-flex flex-wrap items-baseline gap-x-1 tabular-nums',
        ink,
        className,
      )}
    >
      <span className="inline-flex items-baseline gap-1">
        {showsArrow ? (
          <Icon aria-hidden="true" className="size-3.5 shrink-0 self-center" />
        ) : null}
        <span>
          {unit === 'time' ? null : <span className="sr-only">{word} </span>}
          {text}
        </span>
      </span>
      {label === '' ? null : (
        <>
          {' '}
          {/* Moves to the next line whole, under the arrow, so a date is never split. */}
          <span>{label}</span>
        </>
      )}
    </span>
  )
}
