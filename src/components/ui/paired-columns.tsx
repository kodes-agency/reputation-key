// Paired columns (VISUAL-SYSTEM §3, §7): the shown period's column on the left in its ink,
// the compared period's on its right at 60% width, grey with a 1 px outline, both values
// printed (above up to 8 pairs, as one small line under the axis beyond). One zero-based
// scale for every pair. A column with no figure draws nothing: a gap is never a zero.
import { cn } from '#/shared/class-names/utils'
import { pairColumns, underAxisValues } from '#/shared/domain/period/paired-columns'

/** The compared column's width against the shown one's. */
const COMPARED_WIDTH_PERCENT = 60
const MIN_COLUMN_PERCENT = 2

export type PairedColumnItem = Readonly<{
  /** The name under the pair: "Mon". */
  label: string
  shown: number | null
  compared: number | null
  /** The label is bold: the one busiest column, marked by its name and not by a second ink. */
  strong?: boolean
}>

export type PairedColumnsProps = Readonly<{
  columns: readonly PairedColumnItem[]
  /** Tailwind height of the plot, `h-20` by default. */
  heightClass?: string
  className?: string
}>

const text = (value: number | null): string =>
  value === null ? '–' : Math.round(value).toLocaleString('en-US')

function Column({
  height,
  className,
  style,
}: Readonly<{ height: number | null; className: string; style?: React.CSSProperties }>) {
  if (height === null) return null
  return (
    <span
      className={cn('rounded-t-sm', className)}
      style={{ height: `${Math.max(MIN_COLUMN_PERCENT, height * 100)}%`, ...style }}
    />
  )
}

export function PairedColumns({
  columns,
  heightClass = 'h-20',
  className,
}: PairedColumnsProps) {
  const paired = pairColumns(columns.map(({ shown, compared }) => ({ shown, compared })))
  const above = paired.valuesAt === 'above'
  return (
    <div
      data-slot="paired-columns"
      className={cn('grid gap-1', className)}
      style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
    >
      {columns.map((column, index) => {
        const drawn = paired.columns[index]
        return (
          <div key={column.label} className="flex min-w-0 flex-col items-center gap-1">
            {above ? (
              <span className="flex flex-col items-center text-xs leading-tight tabular-nums">
                <b className="font-bold">{text(column.shown)}</b>
                {column.compared === null ? null : (
                  <span className="text-muted-foreground">{text(column.compared)}</span>
                )}
              </span>
            ) : null}
            <span className={cn('flex items-end gap-0.5', heightClass)}>
              <Column height={drawn?.shownHeight ?? null} className="w-2.5 bg-chart-1" />
              <Column
                height={drawn?.comparedHeight ?? null}
                className="border border-chart-compared bg-chart-compared-fill"
                style={{ width: `${(COMPARED_WIDTH_PERCENT / 100) * 0.625}rem` }}
              />
            </span>
            <span
              className={cn(
                'text-xs',
                column.strong === true
                  ? 'font-bold text-foreground'
                  : 'text-muted-foreground',
              )}
            >
              {column.label}
            </span>
            {above ? null : (
              <span className="text-[0.625rem] text-muted-foreground tabular-nums">
                {underAxisValues(column.shown, column.compared)}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
