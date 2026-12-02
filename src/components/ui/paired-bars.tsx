// Paired rows: a few totals side by side on one zero-based scale (VISUAL-SYSTEM
// §3, §7). The period you picked is the thick bar on top, the one you compare it
// with is the thin grey bar below it, and each prints its own value at its end,
// so a phone reads both without a tap. The rows share one scale and one value
// column, so a longer bar always means a bigger number.
import type { ReactNode } from 'react'
import { cn } from '#/shared/class-names/utils'
import { pairRows } from '#/shared/domain/period/paired-columns'

export type PairedBarRow = Readonly<{
  key: string
  /** What the row counts: "5★". */
  label: string
  shown: number
  /** The shown value as printed at its end: "12 (44%)". */
  shownValue: string
  /** The compared count; null draws no grey bar (nothing to compare, or not counted). */
  compared: number | null
  comparedValue?: string
  /** The change beside the shown value, drawn by `MetricDelta`. */
  change?: ReactNode
}>

export type PairedBarsProps = Readonly<{
  rows: readonly PairedBarRow[]
  /** The ink of the shown bars: the period colour, or the row's category hue. */
  shownInk?: (row: PairedBarRow) => string
  'aria-label': string
  className?: string
}>

const DEFAULT_SHOWN_INK = 'var(--chart-1)'

/** A compared zero is a 2 px grey stub on the baseline, so zero is a mark and not a gap. */
const STUB_PX = 2

export function PairedBars({
  rows,
  shownInk,
  className,
  'aria-label': ariaLabel,
}: PairedBarsProps) {
  const bars = pairRows(rows.map((row) => ({ shown: row.shown, compared: row.compared })))
  return (
    <ul
      data-slot="paired-bars"
      aria-label={ariaLabel}
      className={cn(
        'grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 text-sm',
        className,
      )}
    >
      {rows.map((row, index) => {
        const share = bars[index]
        return (
          <li
            key={row.key}
            data-slot="paired-bars-row"
            className="col-span-3 grid grid-cols-subgrid items-center gap-y-1"
          >
            <span className="row-span-2 font-medium tabular-nums">{row.label}</span>
            <span className="block h-3 border-l border-border">
              <span
                data-period="shown"
                className="block h-full rounded-r-sm"
                style={{
                  width: `${(share?.shownShare ?? 0) * 100}%`,
                  background: shownInk?.(row) ?? DEFAULT_SHOWN_INK,
                }}
              />
            </span>
            <span className="flex flex-wrap items-baseline justify-end gap-x-2 font-medium tabular-nums">
              {row.shownValue}
              {row.change}
            </span>
            {row.compared === null ? null : (
              <>
                <span className="block h-1.5 border-l border-border">
                  <span
                    data-period="compared"
                    className="block h-full rounded-r-sm border border-chart-compared bg-chart-compared-fill"
                    style={{
                      width:
                        row.compared === 0
                          ? `${STUB_PX}px`
                          : `${(share?.comparedShare ?? 0) * 100}%`,
                    }}
                  />
                </span>
                <span className="text-right text-xs tabular-nums text-muted-foreground">
                  {row.comparedValue ?? String(row.compared)}
                </span>
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}
