// Pointer, touch and keyboard share the selected column. The list exposes the same
// figures without relying on bar height.

import { useId } from 'react'
import { Check } from 'lucide-react'
import { useBarSelection } from '#/components/hooks/use-bar-selection'
import { cn } from '#/shared/class-names/utils'
import {
  columnsModel,
  plotMaxWidthRem,
  type GoalColumn,
  type GoalColumnsPlan,
} from './goal-columns-view'

type Props = Readonly<{
  /** What the bars count, above them. */
  caption: string
  columns: readonly GoalColumn[]
  /** One line across the bars, with its words in the caption's row. */
  plan?: GoalColumnsPlan
  /** Names the keyboard stop: "New reviews; use left and right arrows to inspect each week." */
  label: string
  /** Under the bars until one is chosen. */
  hint: string
}>

/** The plot's height: a new utility class would grow the stylesheet every page loads. */
const PLOT_REM = 10
const PLOT = { height: `${PLOT_REM}rem` } as const
const PAN = { touchAction: 'pan-y' } as const
const PLAN_KEY = { width: '1rem', borderTop: '1.5px solid var(--foreground)' } as const

const widthOf = (count: number, hasPlan: boolean) => {
  const rem = plotMaxWidthRem(count, hasPlan)
  return rem === null ? undefined : { maxWidth: `${rem}rem` }
}

/** How far past the bar a column's own number is marked, each side. */
const MARK_REACH = '-0.3125rem'
const BAR_WIDTH = { width: '56%', maxWidth: '3.25rem' } as const

/** A month still counting: the one hatch of the comparison grammar, never a dashed edge. */
const OPEN_BAR = {
  backgroundImage:
    'repeating-linear-gradient(135deg, var(--chart-hatch-line) 0 2px, var(--chart-hatch-bg) 2px 6px)',
  borderColor: 'var(--chart-compared)',
} as const

/** The column's bar, its own number's mark, and its figure. */
function Column({
  column,
  chosen,
  dimmed,
  atFoot,
}: Readonly<{
  column: ReturnType<typeof columnsModel>['columns'][number]
  chosen: boolean
  dimmed: boolean
  atFoot: boolean
}>) {
  // A figure keeps to its own bar: over the bar, or in its foot where the goal's mark is close above.
  const inside =
    (atFoot || column.figureAboveTick) && column.tall && column.tone === 'since'
  return (
    <div className="flex h-full min-w-0 flex-1 justify-center">
      <div className="relative h-full" style={BAR_WIDTH}>
        <div
          className={cn(
            'absolute inset-x-0 bottom-0 rounded-t-sm',
            column.tone === 'since' && 'bg-chart-1',
            column.tone === 'before' && 'bg-muted-foreground/40',
            column.tone === 'open' && 'border border-solid',
            chosen && column.height > 0 && 'outline-2 outline-offset-2 outline-primary',
          )}
          style={{
            height: `${column.height}%`,
            minHeight: column.height > 0 ? 3 : 0,
            opacity: dimmed ? 0.45 : 1,
            ...(column.tone === 'open' ? OPEN_BAR : undefined),
          }}
        >
          {column.figure === null ? null : (
            <span
              className={cn(
                'absolute inset-x-0 flex items-center justify-center gap-0.5 text-xs tabular-nums',
                inside
                  ? 'font-semibold text-background'
                  : 'bottom-full pb-1 font-medium text-foreground',
              )}
              style={inside ? { top: '0.25rem' } : undefined}
            >
              {column.figure}
              {column.met ? <Check aria-hidden="true" className="size-3" /> : null}
            </span>
          )}
        </div>
        {column.tickHeight === null ? null : (
          <span
            aria-hidden="true"
            className="absolute h-0.5 rounded-full bg-foreground"
            style={{
              bottom: `${column.tickHeight}%`,
              left: MARK_REACH,
              right: MARK_REACH,
            }}
          />
        )}
      </div>
    </div>
  )
}

export function GoalColumns({ caption, columns, plan, label, hint }: Props) {
  const id = useId()
  const model = columnsModel(columns, plan)
  const { active, selected, interactionProps } = useBarSelection(model.columns.length)
  if (model.columns.length === 0) return null
  const many = model.columns.length > 7
  return (
    <figure aria-labelledby={id} className="flex flex-col gap-2 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <figcaption id={id} className="text-sm text-muted-foreground">
          {caption}
        </figcaption>
        {plan === undefined ? null : (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium">
            <span aria-hidden="true" className="inline-block" style={PLAN_KEY} />
            {plan.words}
          </span>
        )}
      </div>
      <div
        role="group"
        tabIndex={0}
        aria-label={label}
        aria-describedby={`${id}-value`}
        className="min-w-0 rounded focus-ring"
        style={{ ...PAN, ...widthOf(model.columns.length, plan !== undefined) }}
        {...interactionProps}
      >
        <div aria-hidden="true" className="@container pt-6">
          <div className="relative flex items-end gap-1 border-b" style={PLOT}>
            {model.columns.map((column, index) => (
              <Column
                key={column.key}
                column={column}
                chosen={active !== null && index === selected}
                dimmed={active !== null && index !== selected}
                atFoot={plan !== undefined}
              />
            ))}
            {model.plan === null ? null : (
              <span
                className="pointer-events-none absolute right-0"
                style={{
                  left: `${model.plan.left}%`,
                  bottom: `${model.plan.height}%`,
                  borderTop: '2px solid var(--foreground)',
                  zIndex: 1,
                }}
              />
            )}
          </div>
          <div className="mt-1 flex gap-1 text-center text-xs text-muted-foreground">
            {model.columns.map((column, index) => (
              <span
                key={column.key}
                className={cn(
                  'flex min-w-0 flex-1',
                  // A narrow column's date spills both ways; at an end it may only spill inward.
                  many && index === 0
                    ? 'justify-start'
                    : many && index === model.columns.length - 1
                      ? 'justify-end'
                      : 'justify-center',
                )}
              >
                <span
                  className={cn(
                    'shrink-0 whitespace-nowrap',
                    // Every third until the plot has room for them all, so no two ever touch.
                    many &&
                      (model.columns.length - 1 - index) % 3 !== 0 &&
                      'hidden @3xl:flex',
                  )}
                >
                  {column.label}
                </span>
              </span>
            ))}
          </div>
        </div>
      </div>
      <p
        id={`${id}-value`}
        aria-live="polite"
        className="min-h-5 text-sm text-muted-foreground"
      >
        {active === null ? hint : model.columns[selected]?.line}
      </p>
      <ul className="sr-only" aria-label={caption}>
        {model.columns.map((column) => (
          <li key={column.key}>{column.line}</li>
        ))}
      </ul>
    </figure>
  )
}
