// Paired columns: counts per week, the period you picked as the full column on the
// left and the one you compare it with as a grey column on its right at 60% width,
// touching (VISUAL-SYSTEM §3, §7, §10). Both values are printed, because a phone
// has no hover: above the pair up to 8 pairs, as one small line under the axis
// beyond that. Columns start at zero. The grey column carries a 1 px outline in
// the compared ink, because its fill alone is not a 3:1 mark on the card.
import { useId } from 'react'
import { cn } from '#/shared/class-names/utils'
import { pairColumns, underAxisValues } from '#/shared/domain/period/paired-columns'

export type PairedColumnInput = Readonly<{
  key: string
  /** The shown period's own dates for this pair: "Nov 4 – 10". */
  label: string
  shown: number
  /** The compared count; null draws the shown column alone. */
  compared: number | null
}>

export type PairedColumnsProps = Readonly<{
  pairs: readonly PairedColumnInput[]
  /** The chart's reading in one line; also its accessible description. */
  caption: string
  'aria-label': string
  className?: string
}>

/** The room above a pair for its two printed values. */
const VALUES_ABOVE = '2.25rem'
/** Past this many pairs the dates under the axis thin out to the first and the last. */
const MAX_LABELLED_PAIRS = 6
/** The compared column is this share of the shown column's width. */
const COMPARED_WIDTH = 0.6
const SHOWN_SHARE = 1 / (1 + COMPARED_WIDTH)

function Values({
  shown,
  compared,
}: Readonly<{ shown: number; compared: number | null }>) {
  return (
    <span
      className="flex shrink-0 flex-col items-center justify-end text-xs leading-4 tabular-nums"
      style={{ height: VALUES_ABOVE }}
    >
      <span className="font-medium text-foreground">{shown}</span>
      {compared === null ? null : (
        <span className="text-muted-foreground">{compared}</span>
      )}
    </span>
  )
}

export function PairedColumns({
  pairs,
  caption,
  className,
  'aria-label': ariaLabel,
}: PairedColumnsProps) {
  const captionId = useId()
  const layout = pairColumns(pairs.map(({ shown, compared }) => ({ shown, compared })))
  const above = layout.valuesAt === 'above'
  const everyLabel = pairs.length <= MAX_LABELLED_PAIRS
  // Many pairs leave no room for wide gaps: the values under the axis need the width.
  const gap = above ? 'gap-x-2' : 'gap-x-1'
  return (
    <figure data-slot="paired-columns" className={cn('min-w-0 space-y-2', className)}>
      <figcaption id={captionId} className="text-sm text-muted-foreground">
        {caption}
      </figcaption>
      <div role="img" aria-label={ariaLabel} aria-describedby={captionId}>
        <div className={cn('flex h-44 items-end border-b border-border', gap)}>
          {layout.columns.map((column, index) => {
            const pair = pairs[index]
            if (pair === undefined) return null
            const tallest = Math.max(column.shownHeight ?? 0, column.comparedHeight ?? 0)
            const zone = above ? `(100% - ${VALUES_ABOVE})` : '100%'
            return (
              <div
                key={pair.key}
                data-slot="paired-columns-pair"
                className="flex h-full min-w-0 flex-1 flex-col justify-end"
              >
                {above ? <Values shown={pair.shown} compared={pair.compared} /> : null}
                <div
                  className="flex items-end gap-px"
                  style={{ height: `calc(${zone} * ${tallest})` }}
                >
                  <span
                    data-period="shown"
                    className="block rounded-t-sm"
                    style={{
                      width: `${(pair.compared === null ? 1 : SHOWN_SHARE) * 100}%`,
                      height: `${tallest === 0 ? 0 : ((column.shownHeight ?? 0) / tallest) * 100}%`,
                      background: 'var(--chart-1)',
                    }}
                  />
                  {column.comparedHeight === null ? null : (
                    <span
                      data-period="compared"
                      className="block rounded-t-sm border border-b-0 border-chart-compared bg-chart-compared-fill"
                      style={{
                        width: `${SHOWN_SHARE * COMPARED_WIDTH * 100}%`,
                        height: `${tallest === 0 ? 0 : (column.comparedHeight / tallest) * 100}%`,
                        minHeight: pair.compared === 0 ? '2px' : undefined,
                      }}
                    />
                  )}
                </div>
              </div>
            )
          })}
        </div>
        <div
          className={cn(
            'mt-1 flex items-start text-muted-foreground',
            above ? 'text-xs' : 'text-[10px]',
            gap,
          )}
        >
          {pairs.map((pair) => (
            <span key={pair.key} className="min-w-0 flex-1 text-center leading-tight">
              <span className={cn(!everyLabel && 'sr-only')}>{pair.label}</span>
              {above ? null : (
                <span className="block tabular-nums">
                  {underAxisValues(pair.shown, pair.compared)}
                </span>
              )}
            </span>
          ))}
        </div>
        {everyLabel ? null : (
          <div
            aria-hidden="true"
            className="mt-1 flex justify-between text-xs text-muted-foreground"
          >
            <span>{pairs[0]?.label}</span>
            <span>{pairs[pairs.length - 1]?.label}</span>
          </div>
        )}
      </div>
    </figure>
  )
}
