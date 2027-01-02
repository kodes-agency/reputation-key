// The parts both drawings of the compare chart share: the plot's measure, the readout
// above it (the one place the totals and a chosen day are read), its step buttons, the
// hatch for days not in yet, and the table twin. The shown period wears --chart-1; the
// compared one is grey and dashed (--chart-compared), never a hue of its own.
import {
  useEffect,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react'
import { ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react'
import { IconButton } from '#/components/ui/icon-button'
import { MetricDelta } from '#/components/ui/metric-delta'
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table'
import { cn } from '#/shared/class-names/utils'
import type {
  AxisTick,
  ChangeWords,
  Gap,
  ReadoutRow,
  TableModel,
} from './google-performance-compare-types'

const PLOT_HEIGHT = { height: '11rem' } as const
const Y_AXIS_PX = 44
const Y_AXIS = `${Y_AXIS_PX / 16}rem`
export const COLUMNS = { gridTemplateColumns: `${Y_AXIS} minmax(0,1fr)` } as const
const PAN = { touchAction: 'pan-y' } as const
export const STRETCH = 'non-scaling-stroke'
export const CURRENT_INK = 'var(--chart-1)'
export const COMPARED_INK = 'var(--chart-compared)'
export const COMPARED_FILL = 'var(--chart-compared-fill)'
const RING = { boxShadow: '0 0 0 2px var(--card)' } as const
const FALLBACK_PLOT_PX = 260

/** "Not complete yet": a diagonal hatch, never the compared period's grey (VISUAL-SYSTEM §2). */
const HATCH: CSSProperties = {
  background:
    'repeating-linear-gradient(45deg, var(--chart-hatch-bg) 0 3px, var(--chart-hatch-line) 3px 5px)',
  boxShadow: 'inset 0 0 0 1px var(--chart-hatch-line)',
}

const ALIGN: Readonly<Record<AxisTick['align'], string>> = {
  start: '-translate-x-1.5',
  center: '-translate-x-1/2',
  end: '-translate-x-full',
}

/** The figure's width less the axis column, kept current as the window or pane resizes. */
export function usePlotWidth() {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(FALLBACK_PLOT_PX)
  useEffect(() => {
    if (node === null) return
    const measure = () => {
      const next = Math.floor(node.getBoundingClientRect().width) - Y_AXIS_PX
      if (next > 0) setWidth(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return { observe: setNode, plotPx: width }
}

function Swatch({ kind, bars }: Readonly<{ kind: ReadoutRow['swatch']; bars: boolean }>) {
  if (kind === 'none') return null
  if (bars) {
    return (
      <span
        aria-hidden="true"
        className="inline-block h-2.5 w-3.5 shrink-0 rounded-xs border"
        style={
          kind === 'current'
            ? { background: CURRENT_INK, borderColor: CURRENT_INK }
            : { background: COMPARED_FILL, borderColor: COMPARED_INK }
        }
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="inline-block w-3.5 shrink-0"
      style={
        kind === 'current'
          ? { borderTop: `3px solid ${CURRENT_INK}`, borderRadius: 2 }
          : { borderTop: `2px dashed ${COMPARED_INK}` }
      }
    />
  )
}

/** The change, through the app's one change renderer: arrow and colour only when it matters. */
function Change({ words }: Readonly<{ words: ChangeWords }>) {
  const { source, comparedName } = words
  return (
    <MetricDelta
      value={source.diff}
      unit="count"
      percent={source.percent}
      noneIn={comparedName}
      noise={source.noise}
      comparisonLabel=""
      className="font-bold"
    />
  )
}

export function Readout({
  id,
  rows,
  active,
  bars,
}: Readonly<{
  id: string
  rows: readonly ReadoutRow[]
  active: boolean
  bars: boolean
}>) {
  return (
    <dl
      id={id}
      aria-live="polite"
      data-state={active ? 'day' : 'totals'}
      className={cn(
        'm-0 grid min-w-0 flex-1 grid-cols-1 rounded-lg border px-2.5 py-1',
        active && 'border-primary/40 bg-primary/5',
      )}
    >
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 py-px"
        >
          <dt className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Swatch kind={row.swatch} bars={bars} />
            <span>{row.label}</span>
          </dt>
          <dd
            className={cn(
              'm-0 inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5 tabular-nums',
              row.dim ? 'text-xs text-muted-foreground' : 'text-sm font-bold',
            )}
          >
            {row.change ? (
              <Change words={row.change} />
            ) : (
              <span className="whitespace-nowrap">{row.value}</span>
            )}
            {row.note === null ? null : (
              <small className="text-xs font-medium text-muted-foreground">
                {row.note}
              </small>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function StepButton({
  direction,
  disabled,
  onClick,
}: Readonly<{ direction: -1 | 1; disabled: boolean; onClick: () => void }>) {
  const Icon = direction === -1 ? ChevronLeft : ChevronRight
  return (
    <IconButton
      label={direction === -1 ? 'Previous' : 'Next'}
      tooltip={false}
      variant="outline"
      disabled={disabled}
      onClick={onClick}
      className="h-auto w-11 self-stretch sm:hidden"
    >
      <Icon aria-hidden="true" />
    </IconButton>
  )
}

/** The days not in from Google yet, hatched: never a zero. */
function Gaps({ gaps }: Readonly<{ gaps: readonly Gap[] }>) {
  return (
    <>
      {gaps.map((gap) => (
        <div
          key={gap.start}
          aria-hidden="true"
          className="absolute inset-y-0 rounded-sm"
          style={{ left: `${gap.start}%`, width: `${gap.width}%`, ...HATCH }}
        >
          {gap.label === null ? null : (
            <span
              className={cn(
                'absolute -top-4 whitespace-nowrap text-xs font-semibold text-muted-foreground',
                gap.labelSide === 'start' ? 'left-0' : 'right-0',
              )}
            >
              {gap.label}
            </span>
          )}
        </div>
      ))}
    </>
  )
}

type DotSize = 'sm' | 'md' | 'lg'

const DOT_REM: Readonly<Record<DotSize, string>> = {
  sm: '0.5rem',
  md: '0.625rem',
  lg: '0.75rem',
}

/** A mark on a line: solid violet for the shown period, a hollow grey ring for the compared one. */
export function Dot({
  x,
  y,
  kind,
  size,
}: Readonly<{ x: number; y: number; kind: 'shown' | 'compared'; size: DotSize }>) {
  const paint: CSSProperties =
    kind === 'shown'
      ? { background: CURRENT_INK, ...(size === 'lg' ? RING : {}) }
      : { background: 'var(--card)', border: `2px solid ${COMPARED_INK}` }
  return (
    <span
      aria-hidden="true"
      className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
      style={{
        left: `${x}%`,
        top: `${y}%`,
        width: DOT_REM[size],
        height: DOT_REM[size],
        ...paint,
      }}
    />
  )
}

/** Both days' dots where a day is hovered, tapped or reached by the arrow keys. */
export function CursorDots({
  at,
}: Readonly<{
  at: Readonly<{ x: number; current: number | null; comparison: number | null }> | null
}>) {
  if (at === null) return null
  return (
    <>
      {at.comparison === null ? null : (
        <Dot x={at.x} y={at.comparison} kind="compared" size="md" />
      )}
      {at.current === null ? null : (
        <Dot x={at.x} y={at.current} kind="shown" size="lg" />
      )}
    </>
  )
}

/** The plot's own 0 to 100 box with its hairline grid; the marks go inside. */
export function PlotSvg({
  yTicks,
  children,
}: Readonly<{ yTicks: readonly Readonly<{ y: number }>[]; children: ReactNode }>) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="absolute inset-0 size-full overflow-visible"
      fill="none"
    >
      {yTicks.map((tick) => (
        <line
          key={tick.y}
          x1="0"
          x2="100"
          y1={tick.y}
          y2={tick.y}
          stroke="var(--border)"
          vectorEffect={STRETCH}
        />
      ))}
      {children}
    </svg>
  )
}

export function CursorLine({ x }: Readonly<{ x: number | null }>) {
  if (x === null) return null
  return (
    <line
      x1={x}
      x2={x}
      y1="0"
      y2="100"
      stroke="var(--border-control)"
      vectorEffect={STRETCH}
    />
  )
}

/**
 * The axes around a drawing: y labels, the plot with its hatched gaps, the one pointer
 * and keyboard stop over it, and the x labels. The marks come in as `overlay`.
 */
export function ChartFrame({
  yTicks,
  xTicks,
  gaps,
  overlay,
  label,
  describedBy,
  interactionProps,
  footer,
}: Readonly<{
  yTicks: readonly Readonly<{ y: number; label: string }>[]
  xTicks: readonly AxisTick[]
  gaps: readonly Gap[]
  overlay: ReactNode
  label: string
  describedBy: string
  interactionProps: HTMLAttributes<HTMLDivElement>
  /** A row under the x labels (the values of many pairs of columns). */
  footer?: ReactNode
}>) {
  return (
    // pr-1.5: the end dot's radius, so it never hangs off the page
    <div className="grid pt-4 pr-1.5" style={COLUMNS}>
      <div aria-hidden="true" className="relative" style={PLOT_HEIGHT}>
        {yTicks.map((tick) => (
          <span
            key={tick.y}
            className="absolute left-0 -translate-y-1/2 text-xs text-muted-foreground tabular-nums"
            style={{ top: `${tick.y}%` }}
          >
            {tick.label}
          </span>
        ))}
      </div>
      <div className="relative" style={PLOT_HEIGHT}>
        <Gaps gaps={gaps} />
        <div aria-hidden="true" className="absolute inset-0">
          {overlay}
        </div>
        <div
          role="group"
          tabIndex={0}
          aria-label={label}
          aria-describedby={describedBy}
          className="focus-ring absolute inset-0 rounded"
          style={PAN}
          {...interactionProps}
        />
      </div>
      <div />
      <div aria-hidden="true" className="relative h-5">
        {xTicks.map((tick) => (
          <span
            key={tick.x}
            className={cn(
              'absolute top-1 whitespace-nowrap text-xs text-muted-foreground tabular-nums',
              ALIGN[tick.align],
            )}
            style={{ left: `${tick.x}%` }}
          >
            {tick.label}
          </span>
        ))}
      </div>
      {footer === undefined ? null : (
        <>
          <div />
          {footer}
        </>
      )}
    </div>
  )
}

/** Day, the shown figure, the compared one with its own date under it, and the change. */
export function DailyValues({
  table,
  title,
  comparisonShown,
}: Readonly<{ table: TableModel; title: string; comparisonShown: boolean }>) {
  return (
    <details
      className="group min-w-0 max-w-full overflow-hidden rounded-lg border px-3"
      onToggle={(event) => {
        const summary = event.currentTarget.querySelector('summary')
        if (summary instanceof HTMLElement) summary.focus()
      }}
    >
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium">
        View daily values
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div
        role="region"
        tabIndex={0}
        aria-label={`${title} daily values`}
        className="focus-ring -mx-3 max-h-72 overflow-auto px-3 pb-3"
      >
        <Table>
          <TableCaption>{title}, day by day, in property-local dates.</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              <TableHead className="text-right">
                {comparisonShown ? table.currentHead : title}
              </TableHead>
              {comparisonShown ? (
                <TableHead className="text-right">{table.comparisonHead}</TableHead>
              ) : null}
              {comparisonShown ? (
                <TableHead className="text-right">Change</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell>{row.day}</TableCell>
                <TableCell className="text-right tabular-nums">{row.current}</TableCell>
                {comparisonShown ? (
                  <TableCell className="text-right tabular-nums">
                    {row.comparison}
                    <span className="block text-xs text-muted-foreground">
                      {row.comparisonDay}
                    </span>
                  </TableCell>
                ) : null}
                {comparisonShown ? (
                  <TableCell className="text-right tabular-nums">{row.change}</TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </details>
  )
}
