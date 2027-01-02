// Paired rows: a few totals side by side on one zero-based scale (VISUAL-SYSTEM
// §3, §7). The period you picked is the thick bar on top, the one you compare it
// with is the thin grey bar below it, and each prints its own value at its end,
// so a phone reads both without a tap. The rows share one scale and one value
// column, so a longer bar always means a bigger number.
import type { CSSProperties, ReactNode } from 'react'
import { cn } from '#/shared/class-names/utils'
import { formatNumber } from '#/shared/format/format'
import { pairRows } from '#/shared/domain/period/paired-columns'

export type PairedBarRow = Readonly<{
  key: string
  /** What the row counts: "5★". */
  label: string
  /** Null draws no shown bar and no value: a count that is not ready is never a zero. */
  shown: number | null
  /** The shown value as printed at its end ("12 (44%)"); the plain count when left out. */
  shownValue?: string
  /** The compared count; null draws no grey bar (nothing to compare, or not counted). */
  compared: number | null
  comparedValue?: string
  /** The change beside the shown value, drawn by `MetricDelta`. */
  change?: ReactNode
  /** Under the bars: a share, a longer change line. */
  detail?: ReactNode
}>

export type PairedBarsProps = Readonly<{
  rows: readonly PairedBarRow[]
  /** The ink of the shown bars: the period colour, or the row's category hue. */
  shownInk?: (row: PairedBarRow) => string
  /** The width of the label column; "2.25rem" fits "5★", a step name needs more. */
  labelWidth?: string
  'aria-label': string
  className?: string
}>

const DEFAULT_SHOWN_INK = 'var(--chart-1)'

/** A zero of either period is a 2 px grey stub on the baseline, so zero is a mark and not a gap. */
const STUB_PX = 2
/** The grey the compared period is drawn in. */
const GREY_BAR_CLASS = 'border border-chart-compared bg-chart-compared-fill'
/** Room kept after the longest bar for its value; below 22rem the values move to a text line. */
const VALUE_ROOM = '5rem'
const MIN_BAR_PX = 2

export function PairedBars({
  rows,
  shownInk,
  labelWidth = '2.25rem',
  className,
  'aria-label': ariaLabel,
}: PairedBarsProps) {
  const bars = pairRows(
    rows.map((row) => ({ shown: row.shown ?? 0, compared: row.compared })),
  )
  return (
    <ul
      data-slot="paired-bars"
      aria-label={ariaLabel}
      className={cn(
        '@container grid items-start gap-x-3 gap-y-3 text-sm [grid-template-columns:var(--paired-label-width)_minmax(0,1fr)]',
        className,
      )}
      style={{ '--paired-label-width': labelWidth } as CSSProperties}
    >
      {rows.map((row, index) => {
        const share = bars[index]
        const shownText =
          row.shown === null ? null : (row.shownValue ?? formatNumber(row.shown))
        const comparedText =
          row.compared === null ? null : (row.comparedValue ?? formatNumber(row.compared))
        return (
          <li
            key={row.key}
            data-slot="paired-bars-row"
            className="col-span-2 grid grid-cols-subgrid items-center gap-y-1"
          >
            <span className="font-medium tabular-nums">{row.label}</span>
            <span className="flex min-w-0 items-center gap-1.5 border-l border-border">
              {row.shown === null ? null : (
                <>
                  <span
                    data-period="shown"
                    className={cn(
                      'block h-3 rounded-r-sm',
                      row.shown === 0 && GREY_BAR_CLASS,
                    )}
                    style={
                      row.shown === 0
                        ? { width: `${STUB_PX}px`, minWidth: `${MIN_BAR_PX}px` }
                        : {
                            width: `max(${MIN_BAR_PX}px, calc((100% - ${VALUE_ROOM}) * ${share?.shownShare ?? 0}))`,
                            minWidth: `${MIN_BAR_PX}px`,
                            background: shownInk?.(row) ?? DEFAULT_SHOWN_INK,
                          }
                    }
                  />
                  <span className="shrink-0 font-medium tabular-nums @max-[22rem]:hidden">
                    {shownText}
                  </span>
                </>
              )}
            </span>
            {row.compared === null ? null : (
              <span className="col-start-2 flex min-w-0 items-center gap-1.5 border-l border-border">
                <span
                  data-period="compared"
                  className={cn('block h-1.5 rounded-r-sm', GREY_BAR_CLASS)}
                  style={{
                    width:
                      row.compared === 0
                        ? `${STUB_PX}px`
                        : `max(${MIN_BAR_PX}px, calc((100% - ${VALUE_ROOM}) * ${share?.comparedShare ?? 0}))`,
                    minWidth: `${MIN_BAR_PX}px`,
                  }}
                />
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground @max-[22rem]:hidden">
                  {comparedText}
                </span>
              </span>
            )}
            {shownText === null ? null : (
              <span className="col-start-2 text-xs tabular-nums @min-[22rem]:hidden">
                <span className="font-medium">{shownText}</span>
                {comparedText === null ? null : (
                  <span className="text-muted-foreground"> · {comparedText}</span>
                )}
              </span>
            )}
            {row.change === undefined && row.detail === undefined ? null : (
              <span className="col-start-2 flex flex-col gap-0.5 text-xs text-muted-foreground">
                {row.change}
                {row.detail}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
