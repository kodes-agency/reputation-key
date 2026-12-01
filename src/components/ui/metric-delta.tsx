import { ArrowDown, ArrowUp } from 'lucide-react'
import { formatNumber, formatSignedPercent } from '#/shared/format/format'
import { cn } from '#/shared/class-names/utils'

export type MetricDeltaDirection = 'up' | 'down' | 'flat'

export type MetricDeltaProps = Readonly<{
  /** The signed change from the comparison period: positive is up, negative is down. */
  value: number
  /**
   * `percent` prints a trailing % and drops trailing zeros ("12%"). `points` (the
   * default, a rating) prints the bare figure and keeps its decimals ("1.0"), as
   * the headline figure it qualifies does ("4.0"). `share` is the change of a
   * share in whole percentage points ("9 pts").
   */
  unit?: 'points' | 'percent' | 'count' | 'share'
  /**
   * `count` only: the change as a percent of the earlier figure, or `null` when
   * the earlier figure was zero ("+5 · none before"). The count (`value`) is
   * always shown, at any size.
   */
  percent?: number | null
  /**
   * The move is within what chance explains. It keeps its number and its arrow
   * but drops the red / green for neutral ink.
   */
  noise?: boolean
  /** The decimals to keep, at most for `percent` and exactly for `points`. Defaults to one. */
  fractionDigits?: number
  /** Names the baseline, e.g. `dashboardRangeComparisonLabel(range)`: "vs the previous 30 days". */
  comparisonLabel: string
  className?: string
}>

const DEFAULT_FRACTION_DIGITS = 1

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

function countText(value: number, percent: number | null): string {
  const count = signed(value, formatNumber(Math.abs(value), { maximumFractionDigits: 0 }))
  if (percent === null) return `${count} \u00b7 none before`
  return `${count} \u00b7 ${formatSignedPercent(percent)}`
}

const DIRECTION_STYLE = {
  up: { Icon: ArrowUp, ink: 'text-positive', word: 'Up' },
  down: { Icon: ArrowDown, ink: 'text-negative', word: 'Down' },
} as const

/**
 * A period-over-period change: an arrow, the size, the baseline, and the direction
 * in words. The ink is the text-grade direction pair (`--positive` / `--negative`)
 * and never the only carrier of meaning: the arrow and the screen-reader word say
 * the same. The words give the box its baseline (`items-baseline`), so a change
 * inside a sentence sits on the sentence's baseline. Callers own the cases around
 * it (no comparable period, too few ratings).
 *
 * `unit="count"` is the always-shown change of a counted figure: "−3 · −50%",
 * "+5 · none before", "No change". It never hides a small change; a move inside
 * noise (`noise`) only loses its colour.
 */
export function MetricDelta({
  value,
  unit = 'points',
  percent = null,
  noise = false,
  fractionDigits = DEFAULT_FRACTION_DIGITS,
  comparisonLabel,
  className,
}: MetricDeltaProps) {
  const isCount = unit === 'count'
  const digits = isCount || unit === 'share' ? 0 : fractionDigits
  const direction = metricDeltaDirection(value, digits)
  if (direction === 'flat') {
    return (
      <span data-slot="metric-delta" data-direction="flat" className={className}>
        {`No change ${comparisonLabel}`}
      </span>
    )
  }

  const { Icon, ink, word } = DIRECTION_STYLE[direction]
  if (isCount) {
    return (
      <span
        data-slot="metric-delta"
        data-direction={direction}
        data-noise={noise || undefined}
        className={cn(
          'inline-flex items-baseline gap-1 tabular-nums',
          noise ? 'text-muted-foreground' : ink,
          className,
        )}
      >
        <Icon aria-hidden="true" className="size-3.5 shrink-0 self-center" />
        <span>
          <span className="sr-only">{word} </span>
          {`${countText(value, percent)} ${comparisonLabel}`}
        </span>
      </span>
    )
  }
  const size = formatNumber(Math.abs(value), {
    maximumFractionDigits: digits,
    ...(unit === 'points' ? { minimumFractionDigits: digits } : {}),
  })
  const suffix = unit === 'percent' ? '%' : unit === 'share' ? ' pts' : ''
  return (
    <span
      data-slot="metric-delta"
      data-direction={direction}
      data-noise={noise || undefined}
      className={cn(
        'inline-flex items-baseline gap-1 tabular-nums',
        noise ? 'text-muted-foreground' : ink,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0 self-center" />
      <span>
        <span className="sr-only">{word} </span>
        {`${size}${suffix} ${comparisonLabel}`}
      </span>
    </span>
  )
}
