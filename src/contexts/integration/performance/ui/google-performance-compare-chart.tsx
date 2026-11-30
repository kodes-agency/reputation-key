// A metric's line (or paired bars, for small counts) against the earlier period, drawn by
// hand like the rating-goal line. A `dl` above the plot reads both totals at rest and both
// days, with the change, when a day is hovered, tapped or reached by the arrow keys. Colours
// are the --chart-* tokens; the earlier period is dashed, never a second hue.
import { useEffect, useId, useState, type CSSProperties } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useBarSelection } from '#/components/hooks/use-bar-selection'
import { Button } from '#/components/ui/button'
import { IconButton } from '#/components/ui/icon-button'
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
  GooglePerformanceMetricKey,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import {
  buildCompareChartModel,
  type AxisTick,
  type ChangeWords,
  type CompareChartModel,
  type ReadoutRow,
} from './google-performance-compare-chart-view'

const PLOT_HEIGHT = { height: '11rem' } as const
const Y_AXIS_PX = 44
const Y_AXIS = `${Y_AXIS_PX / 16}rem`
const COLUMNS = { gridTemplateColumns: `${Y_AXIS} minmax(0,1fr)` } as const
const PAN = { touchAction: 'pan-y' } as const
const STRETCH = 'non-scaling-stroke'
const FALLBACK_PLOT_PX = 260
const CURRENT_INK = 'var(--chart-1)'
const EARLIER_INK = 'var(--chart-5)'
const RING = { boxShadow: '0 0 0 2px var(--card)' } as const
const HATCH: CSSProperties = {
  background: `repeating-linear-gradient(45deg, transparent 0 3px, color-mix(in oklab, ${EARLIER_INK} 22%, transparent) 3px 5px)`,
  boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${EARLIER_INK} 35%, transparent)`,
}

const ALIGN: Readonly<Record<AxisTick['align'], string>> = {
  start: '-translate-x-1.5',
  center: '-translate-x-1/2',
  end: '-translate-x-full',
}

/** The figure's width less the axis column, kept current as the window or pane resizes. */
function usePlotWidth() {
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

function Swatch({ kind }: Readonly<{ kind: ReadoutRow['swatch'] }>) {
  if (kind === 'none') return null
  return (
    <span
      aria-hidden="true"
      className="inline-block w-3.5 shrink-0 rounded-sm border-t-[3px]"
      style={
        kind === 'current'
          ? { borderColor: CURRENT_INK }
          : { borderColor: EARLIER_INK, borderTopStyle: 'dashed', borderTopWidth: 2 }
      }
    />
  )
}

function Change({ words }: Readonly<{ words: ChangeWords }>) {
  const ink =
    words.noise || words.direction === 'flat'
      ? 'text-muted-foreground'
      : words.direction === 'up'
        ? 'text-positive'
        : 'text-negative'
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap tabular-nums">
      <span className="sr-only">{words.sr}</span>
      <span aria-hidden="true" className={cn('font-bold', ink)}>
        {words.count}
      </span>
      {words.percent === null ? null : (
        <span aria-hidden="true" className="text-xs font-medium text-muted-foreground">
          · {words.percent}
        </span>
      )}
    </span>
  )
}

function Readout({
  id,
  rows,
  active,
}: Readonly<{ id: string; rows: readonly ReadoutRow[]; active: boolean }>) {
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
          className="flex min-w-0 items-baseline justify-between gap-2 py-px"
        >
          <dt className="flex min-w-0 items-center gap-1.5 truncate whitespace-nowrap text-xs text-muted-foreground">
            <Swatch kind={row.swatch} />
            <span className="truncate">{row.label}</span>
          </dt>
          <dd
            className={cn(
              'm-0 inline-flex items-baseline gap-1.5 whitespace-nowrap tabular-nums',
              row.dim ? 'text-xs text-muted-foreground' : 'text-sm font-bold',
            )}
          >
            {row.change ? <Change words={row.change} /> : row.value}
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

function StepButton({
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

function Marks({
  model,
  chosen,
}: Readonly<{ model: CompareChartModel; chosen: number | null }>) {
  const cursor = chosen === null ? null : model.dotsAt(chosen).x
  const half = 50 / Math.max(1, model.points.length)
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="absolute inset-0 size-full overflow-visible"
      fill="none"
    >
      {model.yTicks.map((tick) => (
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
      {model.area === '' ? null : (
        <path d={model.area} fill={CURRENT_INK} fillOpacity={0.1} />
      )}
      {model.comparisonBars.map((bar) => (
        <rect
          key={`c${bar.x}`}
          x={bar.x}
          y={100 - bar.height}
          width={bar.width}
          height={bar.height}
          fill={EARLIER_INK}
          fillOpacity={0.22}
          stroke={EARLIER_INK}
          vectorEffect={STRETCH}
        />
      ))}
      {model.currentBars.map((bar) => (
        <rect
          key={`n${bar.x}`}
          x={bar.x}
          y={100 - bar.height}
          width={bar.width}
          height={bar.height}
          fill={CURRENT_INK}
        />
      ))}
      {model.comparisonPath === '' ? null : (
        <path
          d={model.comparisonPath}
          stroke={EARLIER_INK}
          strokeWidth={1.75}
          strokeDasharray="5 4"
          strokeLinejoin="round"
          vectorEffect={STRETCH}
        />
      )}
      {model.currentPath === '' ? null : (
        <path
          d={model.currentPath}
          stroke={CURRENT_INK}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect={STRETCH}
        />
      )}
      {cursor === null ? null : model.bars ? (
        <rect
          x={cursor - half}
          y="0"
          width={half * 2}
          height="100"
          fill={CURRENT_INK}
          fillOpacity={0.1}
        />
      ) : (
        <line
          x1={cursor}
          x2={cursor}
          y1="0"
          y2="100"
          stroke="var(--border-control)"
          vectorEffect={STRETCH}
        />
      )}
    </svg>
  )
}

function Dot({
  x,
  y,
  size,
  className,
  style,
}: Readonly<{
  x: number
  y: number
  size: string
  className?: string
  style?: CSSProperties
}>) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'absolute -translate-x-1/2 -translate-y-1/2 rounded-full',
        size,
        className,
      )}
      style={{ left: `${x}%`, top: `${y}%`, ...style }}
    />
  )
}

function Dots({
  model,
  chosen,
}: Readonly<{ model: CompareChartModel; chosen: number | null }>) {
  if (model.bars) return null
  const at = chosen === null ? null : model.dotsAt(chosen)
  const end =
    chosen === null && model.lastDrawn !== null ? model.dotsAt(model.lastDrawn) : null
  return (
    <>
      {model.singles.map((dot) => (
        <Dot
          key={dot.x}
          x={dot.x}
          y={dot.y}
          size="size-2"
          className="bg-[var(--chart-1)]"
        />
      ))}
      {end === null || end.current === null ? null : (
        <Dot x={end.x} y={end.current} size="size-2.5" className="bg-[var(--chart-1)]" />
      )}
      {at === null || at.comparison === null ? null : (
        <Dot
          x={at.x}
          y={at.comparison}
          size="size-2.5"
          className="border-2 border-[var(--chart-5)] bg-card"
        />
      )}
      {at === null || at.current === null ? null : (
        <Dot
          x={at.x}
          y={at.current}
          size="size-3"
          className="bg-[var(--chart-1)]"
          style={RING}
        />
      )}
    </>
  )
}

function Gaps({ model }: Readonly<{ model: CompareChartModel }>) {
  return (
    <>
      {model.gaps.map((gap) => (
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

function DailyValues({
  model,
  title,
  comparisonShown,
}: Readonly<{ model: CompareChartModel; title: string; comparisonShown: boolean }>) {
  return (
    <details
      className="min-w-0 max-w-full overflow-hidden rounded-lg border px-3"
      onToggle={(event) => {
        const summary = event.currentTarget.querySelector('summary')
        if (summary instanceof HTMLElement) summary.focus()
      }}
    >
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
        View daily values
      </summary>
      <div
        role="region"
        tabIndex={0}
        aria-label={`${title} daily values`}
        className="focus-ring -mx-3 max-h-72 overflow-auto px-3 pb-3"
      >
        <Table className="min-w-max">
          <TableCaption>{title}, day by day, in property-local dates.</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              <TableHead className="text-right">This period</TableHead>
              {comparisonShown ? <TableHead>Compared day</TableHead> : null}
              {comparisonShown ? (
                <TableHead className="text-right">Compared</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {model.table.map((row) => (
              <TableRow key={row.key}>
                <TableCell>{row.day}</TableCell>
                <TableCell className="text-right tabular-nums">{row.current}</TableCell>
                {comparisonShown ? <TableCell>{row.comparisonDay}</TableCell> : null}
                {comparisonShown ? (
                  <TableCell className="text-right tabular-nums">
                    {row.comparison}
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </details>
  )
}

export function GooglePerformanceCompareChart({
  report,
  metricKey,
  title,
  noun,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  metricKey: GooglePerformanceMetricKey
  /** The chart's name: "Profile views". */
  title: string
  /** What a point is a count of, for the empty line: "profile views". */
  noun: string
}>) {
  const id = useId()
  const { observe, plotPx } = usePlotWidth()
  const model = buildCompareChartModel(report, metricKey, plotPx, title)
  const count = model?.points.length ?? 0
  const { active, selected, select, interactionProps } = useBarSelection(count)
  if (model === null) return null
  const chosen = active === null ? null : selected
  const rows = chosen === null ? model.restRows : model.rowsAt(chosen)
  const comparisonShown = report.comparison.status === 'ready'
  return (
    <figure
      ref={observe}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-sentence`}
      data-slot="google-performance-compare-chart"
      className="flex min-w-0 flex-col gap-2"
    >
      <figcaption id={`${id}-title`} className="sr-only">
        {title}
      </figcaption>
      <p id={`${id}-sentence`} className="sr-only">
        {model.sentence}
      </p>
      <div className="flex items-stretch gap-1.5">
        <StepButton
          direction={-1}
          disabled={chosen === 0}
          onClick={() => select(chosen === null ? count - 1 : Math.max(0, chosen - 1))}
        />
        <Readout id={`${id}-readout`} rows={rows} active={chosen !== null} />
        <StepButton
          direction={1}
          disabled={chosen === count - 1}
          onClick={() =>
            select(chosen === null ? count - 1 : Math.min(count - 1, chosen + 1))
          }
        />
      </div>
      {chosen === null ? null : (
        <Button
          variant="link"
          size="sm"
          onClick={() => select(null)}
          className="-mt-1 self-start"
        >
          Show the totals
        </Button>
      )}
      {model.hasDrawn ? (
        // pr-1.5: the end dot's radius, so it never hangs off the page
        <div className="grid pt-4 pr-1.5" style={COLUMNS}>
          <div aria-hidden="true" className="relative" style={PLOT_HEIGHT}>
            {model.yTicks.map((tick) => (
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
            <Gaps model={model} />
            <div aria-hidden="true" className="absolute inset-0">
              <Marks model={model} chosen={chosen} />
              <Dots model={model} chosen={chosen} />
            </div>
            <div
              role="group"
              tabIndex={0}
              aria-label={`${title}. Use the left and right arrow keys to read each ${model.weekly ? 'week' : 'day'}.`}
              aria-describedby={`${id}-readout`}
              className="focus-ring absolute inset-0 rounded"
              style={PAN}
              {...interactionProps}
            />
          </div>
          <div />
          <div aria-hidden="true" className="relative h-5">
            {model.xTicks.map((tick) => (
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
        </div>
      ) : (
        <p className="py-6 text-sm text-muted-foreground">
          Google has no {noun} figures to draw for this period yet.
        </p>
      )}
      <DailyValues model={model} title={title} comparisonShown={comparisonShown} />
    </figure>
  )
}
