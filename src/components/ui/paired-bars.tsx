// Paired rows (VISUAL-SYSTEM §3, §7): a few totals side by side. The period you
// picked is a 12 px bar with its value at the end, in bold; the one you compare it
// with is a 6 px grey bar directly below, its value in grey. Every row of a card
// shares one zero-based scale. The values sit at the bar ends inside a reserved
// column, so a long bar never pushes a number off a phone.
import type { ReactNode } from 'react'
import { pairRows } from '#/shared/domain/period/paired-columns'
import { formatNumber } from '#/shared/format/format'

export type PairedBarRow = Readonly<{
  key: string
  label: string
  /** Null draws no bar: a count that is not ready is never a zero. */
  shown: number | null
  /** Null draws no compared bar (nothing to compare, or not counted). */
  compared: number | null
  /** Under the bars: the share, the change. */
  detail?: ReactNode
}>

const VALUE_ROOM = '3.5rem'
const trackWidth = (share: number): string => `calc((100% - ${VALUE_ROOM}) * ${share})`

function Bar({
  share,
  value,
  compared,
}: Readonly<{ share: number; value: number; compared: boolean }>) {
  return (
    <div className="flex items-center gap-2">
      <span
        className={compared ? 'h-1.5 rounded-r-sm border' : 'h-3 rounded-r-sm bg-chart-1'}
        style={{
          width: trackWidth(share),
          minWidth: 2,
          ...(compared
            ? {
                background: 'var(--chart-compared-fill)',
                borderColor: 'var(--chart-compared)',
              }
            : null),
        }}
      />
      <span
        className={
          compared
            ? 'text-xs text-muted-foreground tabular-nums'
            : 'text-sm font-semibold tabular-nums'
        }
      >
        {formatNumber(value)}
      </span>
    </div>
  )
}

export function PairedBars({
  rows,
  className,
}: Readonly<{ rows: readonly PairedBarRow[]; className?: string }>) {
  const bars = pairRows(
    rows.map((row) => ({ shown: row.shown ?? 0, compared: row.compared })),
  )
  return (
    <ul data-slot="paired-bars" aria-hidden="true" className={className}>
      {rows.map((row, index) => {
        const share = bars[index]
        const comparedShare = share?.comparedShare ?? null
        return (
          <li
            key={row.key}
            className="flex flex-col gap-1 border-t py-2 first:border-t-0"
          >
            <span className="text-sm">{row.label}</span>
            {share === undefined || row.shown === null ? null : (
              <Bar share={share.shownShare} value={row.shown} compared={false} />
            )}
            {comparedShare !== null && row.compared !== null ? (
              <Bar share={comparedShare} value={row.compared} compared />
            ) : null}
            {row.detail === undefined ? null : (
              <div className="text-xs text-muted-foreground">{row.detail}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
