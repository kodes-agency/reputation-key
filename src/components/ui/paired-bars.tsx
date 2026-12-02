// Paired rows (VISUAL-SYSTEM §7): the shown period's thick bar on top in its ink, the
// compared period's thin grey bar directly below, each value printed at its bar's end
// (the shown one bold, the compared one grey) so a phone needs no hover. Rows of one
// card share one zero-based scale: callers take it from `pairRows`. The compared bar
// is grey fill with a 1 px outline, because the fill alone is not a 3:1 mark.
import { cn } from '#/shared/class-names/utils'

/** The longest bar's share of its track, leaving room for its value to sit at its end. */
const BAR_SCALE = 82
/** A bar never vanishes: a small count still draws a mark. */
const MIN_BAR_PERCENT = 0.4

export type PairedBarSide = Readonly<{
  /** 0 to 1 of the card's shared scale, from `pairRows`. */
  share: number
  /** The printed value, "344". */
  text: string
}>

export type PairedBarsProps = Readonly<{
  shown: PairedBarSide
  /** Null when there is nothing to compare with: the shown bar draws alone. */
  compared: PairedBarSide | null
  /** The shown bar's ink, a `bg-chart-*` class. A category band passes its group's hue. */
  shownInk?: string
  className?: string
}>

function width(share: number): string {
  return `${Math.max(MIN_BAR_PERCENT, share * BAR_SCALE)}%`
}

function Line({
  side,
  bar,
  value,
}: Readonly<{ side: PairedBarSide; bar: string; value: string }>) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex min-w-0 flex-1 items-center">
        <span className={bar} style={{ width: width(side.share) }} />
      </span>
      <span className={cn('w-12 shrink-0 text-right tabular-nums', value)}>
        {side.text}
      </span>
    </span>
  )
}

export function PairedBars({
  shown,
  compared,
  shownInk = 'bg-chart-1',
  className,
}: PairedBarsProps) {
  return (
    <span
      data-slot="paired-bars"
      aria-hidden="true"
      className={cn('flex min-w-0 flex-col gap-1', className)}
    >
      <Line
        side={shown}
        bar={cn('h-3 rounded-r-sm', shownInk)}
        value="text-xs font-bold text-foreground"
      />
      {compared === null ? null : (
        <Line
          side={compared}
          bar="h-1.5 rounded-r-sm border border-chart-compared bg-chart-compared-fill"
          value="text-xs text-muted-foreground"
        />
      )}
    </span>
  )
}
