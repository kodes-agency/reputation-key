// A metric against the period it is compared with, drawn by hand like the rating-goal
// line. The shown period is violet and the compared one grey (VISUAL-SYSTEM §0): added-up
// lines with an ahead / behind strip for a month, 3 or 6 months or two lengths (one tap
// brings the days back), day lines for equal whole weeks, and paired columns for small
// counts. A `dl` above the plot reads both totals at rest and both days, with the change,
// when a day is hovered, tapped or reached by the arrow keys.
import { useId, useState, type ComponentProps } from 'react'
import { useBarSelection } from '#/components/hooks/use-bar-selection'
import { Button } from '#/components/ui/button'
import { CompareKey } from '#/components/ui/compare-key'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { cn } from '#/shared/class-names/utils'
import type {
  GooglePerformanceMetricKey,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import {
  buildCompareChartModel,
  type CompareChartModel,
} from './google-performance-compare-chart-view'
import {
  ChartFrame,
  COMPARED_FILL,
  COMPARED_INK,
  CURRENT_INK,
  CursorDots,
  CursorLine,
  DailyValues,
  Dot,
  PlotSvg,
  Readout,
  StepButton,
  STRETCH,
  usePlotWidth,
} from './google-performance-compare-chart-parts'
import {
  buildRunningChartModel,
  canAddUp,
  type ChartMode,
  type RunningChartModel,
} from './google-performance-compare-running'
import { RunningPlot } from './google-performance-compare-running-plot'
import { googlePerformanceKeyWords } from './google-performance-compare-words'

const MODE_OPTIONS = [
  { value: 'running', label: 'Added up' },
  { value: 'daily', label: 'Each day' },
] as const

type Selection = ReturnType<typeof useBarSelection>

function Marks({
  model,
  chosen,
}: Readonly<{ model: CompareChartModel; chosen: number | null }>) {
  const cursor = chosen === null ? null : model.dotsAt(chosen).x
  const half = 50 / Math.max(1, model.points.length)
  return (
    <PlotSvg yTicks={model.yTicks}>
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
          fill={COMPARED_FILL}
          stroke={COMPARED_INK}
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
          stroke={COMPARED_INK}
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
        <CursorLine x={cursor} />
      )}
    </PlotSvg>
  )
}

/** The end dot at rest, the dots of a run of one, and both days' dots when one is chosen. */
function Dots({
  model,
  chosen,
}: Readonly<{ model: CompareChartModel; chosen: number | null }>) {
  if (model.bars) return null
  const end =
    chosen === null && model.lastDrawn !== null ? model.dotsAt(model.lastDrawn) : null
  return (
    <>
      {model.singles.map((dot) => (
        <Dot key={dot.x} x={dot.x} y={dot.y} kind="shown" size="sm" />
      ))}
      {end === null || end.current === null ? null : (
        <Dot x={end.x} y={end.current} kind="shown" size="md" />
      )}
      <CursorDots at={chosen === null ? null : model.dotsAt(chosen)} />
    </>
  )
}

/** Both values over each pair of columns: the shown one bold, the compared one grey. */
function ColumnValues({ model }: Readonly<{ model: CompareChartModel }>) {
  return (
    <>
      {model.valueLabels.map((label) => (
        <span
          key={`${label.side}${label.x}`}
          aria-hidden="true"
          className={cn(
            'absolute -translate-x-1/2 whitespace-nowrap pb-0.5 text-xs tabular-nums',
            label.side === 'current'
              ? 'font-bold text-foreground'
              : 'font-medium text-muted-foreground',
          )}
          style={{ left: `${label.x}%`, bottom: `${label.height}%` }}
        >
          {label.text}
        </span>
      ))}
    </>
  )
}

/** Both values as one small line per pair under the axis, once there are too many to print above. */
function UnderAxisValues({ model }: Readonly<{ model: CompareChartModel }>) {
  if (model.underAxis.length === 0) return null
  return (
    <div aria-hidden="true" className="relative h-4">
      {model.underAxis.map((entry) => (
        <span
          key={entry.x}
          className="absolute -translate-x-1/2 whitespace-nowrap text-xs text-muted-foreground tabular-nums"
          style={{ left: `${entry.x}%` }}
        >
          {entry.text}
        </span>
      ))}
    </div>
  )
}

function DaysPlot({
  model,
  chosen,
  label,
  describedBy,
  interactionProps,
}: Readonly<{
  model: CompareChartModel
  chosen: number | null
  label: string
  describedBy: string
  interactionProps: Selection['interactionProps']
}>) {
  return (
    <ChartFrame
      yTicks={model.yTicks}
      xTicks={model.xTicks}
      gaps={model.gaps}
      label={label}
      describedBy={describedBy}
      interactionProps={interactionProps}
      overlay={
        <>
          <Marks model={model} chosen={chosen} />
          <Dots model={model} chosen={chosen} />
          <ColumnValues model={model} />
        </>
      }
      footer={
        model.underAxis.length === 0 ? undefined : <UnderAxisValues model={model} />
      }
    />
  )
}

/** The key under the title, and the one tap between the added-up lines and the days. */
function ChartHeader({
  report,
  title,
  columns,
  mode,
  onMode,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  title: string
  columns: boolean
  mode: ChartMode
  onMode: (mode: ChartMode) => void
}>) {
  const words = googlePerformanceKeyWords(report)
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {words === null ? null : (
        <CompareKey
          shown={words.shown}
          compared={words.compared}
          shape={columns ? 'bar' : 'line'}
        />
      )}
      {canAddUp(report) ? (
        <SegmentedControl
          aria-label={`How ${title} is drawn`}
          value={mode}
          onValueChange={(next) => onMode(next === 'daily' ? 'daily' : 'running')}
          options={MODE_OPTIONS}
        />
      ) : null}
    </div>
  )
}

/** The readout flanked by its step buttons, and the way back to the totals. */
function ReadoutBar({
  id,
  rows,
  chosen,
  count,
  bars,
  select,
}: Readonly<{
  id: string
  rows: CompareChartModel['restRows']
  chosen: number | null
  count: number
  bars: boolean
  select: Selection['select']
}>) {
  return (
    <>
      <div className="flex items-stretch gap-1.5">
        <StepButton
          direction={-1}
          disabled={chosen === 0}
          onClick={() => select(chosen === null ? count - 1 : Math.max(0, chosen - 1))}
        />
        <Readout id={id} rows={rows} active={chosen !== null} bars={bars} />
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
    </>
  )
}

type View = CompareChartModel | RunningChartModel

function ChartReadout({
  id,
  view,
  chosen,
  count,
  bars,
  select,
  waits,
}: Readonly<{
  id: string
  view: View
  chosen: number | null
  count: number
  bars: boolean
  select: ComponentProps<typeof ReadoutBar>['select']
  waits: boolean
}>) {
  return (
    <div className={waits && chosen === null ? 'md:hidden' : undefined}>
      <ReadoutBar
        id={id}
        rows={chosen === null ? view.restRows : view.rowsAt(chosen)}
        chosen={chosen}
        count={count}
        bars={bars}
        select={select}
      />
    </div>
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
  const [mode, setMode] = useState<ChartMode>('running')
  const days = buildCompareChartModel(report, metricKey, plotPx, title)
  const running =
    canAddUp(report) && mode === 'running'
      ? buildRunningChartModel(report, metricKey, plotPx, title)
      : null
  const view: View | null = running ?? days
  const count = running?.days ?? days?.points.length ?? 0
  const selection = useBarSelection(count)
  if (days === null || view === null) return null
  const chosen = selection.active === null ? null : selection.selected
  const columns = days.bars && running === null
  const unit = days.weekly ? 'week' : 'day'
  return (
    <figure
      ref={observe}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-sentence`}
      data-slot="google-performance-compare-chart"
      data-mode={running ? 'running' : 'days'}
      className="flex min-w-0 flex-col gap-2"
    >
      <figcaption id={`${id}-title`} className="sr-only">
        {title}
      </figcaption>
      <p id={`${id}-sentence`} className="sr-only">
        {view.sentence}
      </p>
      <ChartHeader
        report={report}
        title={title}
        columns={columns}
        mode={mode}
        onMode={(next) => {
          selection.select(null)
          setMode(next)
        }}
      />
      <ChartReadout
        id={`${id}-readout`}
        view={view}
        chosen={chosen}
        count={count}
        bars={columns}
        select={selection.select}
        // Added up, the ends carry the totals: from md the readout waits for a chosen day.
        waits={running !== null}
      />
      {running ? (
        <RunningPlot
          model={running}
          chosen={chosen}
          label={`${title}, added up. Use the left and right arrow keys to read each day.`}
          describedBy={`${id}-readout`}
          interactionProps={selection.interactionProps}
        />
      ) : days.hasDrawn ? (
        <DaysPlot
          model={days}
          chosen={chosen}
          label={`${title}. Use the left and right arrow keys to read each ${unit}.`}
          describedBy={`${id}-readout`}
          interactionProps={selection.interactionProps}
        />
      ) : (
        <p className="py-6 text-sm text-muted-foreground">
          Google has no {noun} figures to draw for this period yet.
        </p>
      )}
      {running || days.alignmentNote === null ? null : (
        <p className="text-xs text-muted-foreground">{days.alignmentNote}</p>
      )}
      <DailyValues
        table={view.table}
        title={title}
        comparisonShown={report.comparison.status === 'ready'}
      />
    </figure>
  )
}
