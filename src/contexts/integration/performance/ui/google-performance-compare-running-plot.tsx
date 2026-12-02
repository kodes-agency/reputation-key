// The added-up drawing: the shown total in solid violet over a soft area, the compared
// total grey and dashed above that area and below the line, each end labelled with its
// total, and under them the ahead / behind strip on its own range with a zero line.
// Same x axis, same ink, one pointer: it is part of the chart, not a second chart.
import type { HTMLAttributes } from 'react'
import { cn } from '#/shared/class-names/utils'
import type { RunningChartModel } from './google-performance-compare-running'
import {
  ChartFrame,
  COLUMNS,
  COMPARED_INK,
  CURRENT_INK,
  CursorDots,
  CursorLine,
  PlotSvg,
  STRETCH,
} from './google-performance-compare-chart-parts'

const STRIP_HEIGHT = { height: '4rem' } as const

function Lines({
  model,
  chosen,
}: Readonly<{ model: RunningChartModel; chosen: number | null }>) {
  return (
    <PlotSvg yTicks={model.yTicks}>
      {model.area === '' ? null : (
        <path d={model.area} fill={CURRENT_INK} fillOpacity={0.1} />
      )}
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
      <CursorLine x={chosen === null ? null : model.dotsAt(chosen).x} />
    </PlotSvg>
  )
}

/** Each line's total at its end: a number beside the mark, bold for the shown period. */
function EndLabels({ model }: Readonly<{ model: RunningChartModel }>) {
  return (
    <>
      {model.endLabels.map((label) => (
        <span
          key={label.side}
          aria-hidden="true"
          className={cn(
            'absolute -translate-x-full whitespace-nowrap rounded-sm bg-card/85 px-1 text-xs tabular-nums',
            label.above ? '-translate-y-full pb-1' : 'pt-1',
            label.side === 'current'
              ? 'font-bold text-foreground'
              : 'font-medium text-muted-foreground',
          )}
          style={{ left: `${label.x}%`, top: `${label.y}%` }}
        >
          {label.text}
        </span>
      ))}
    </>
  )
}

/** Shown minus compared on its own range, a zero line, and the answer in words. */
function GapStripPlot({ model }: Readonly<{ model: RunningChartModel }>) {
  const { strip } = model
  if (strip === null) return null
  return (
    <div className="grid pr-1.5" style={COLUMNS}>
      <div aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-medium" data-slot="ahead-behind">
          {strip.words}
        </p>
        <div aria-hidden="true" className="relative" style={STRIP_HEIGHT}>
          <PlotSvg yTicks={[]}>
            <path d={strip.area} fill={CURRENT_INK} fillOpacity={0.14} />
            <line
              x1="0"
              x2="100"
              y1={strip.zeroY}
              y2={strip.zeroY}
              stroke="var(--border-control)"
              vectorEffect={STRETCH}
            />
            <path
              d={strip.line}
              stroke={CURRENT_INK}
              strokeWidth={2}
              strokeLinejoin="round"
              vectorEffect={STRETCH}
            />
          </PlotSvg>
        </div>
        {strip.note === null ? null : (
          <p className="text-xs text-muted-foreground">{strip.note}</p>
        )}
      </div>
    </div>
  )
}

export function RunningPlot({
  model,
  chosen,
  label,
  describedBy,
  interactionProps,
}: Readonly<{
  model: RunningChartModel
  chosen: number | null
  label: string
  describedBy: string
  interactionProps: HTMLAttributes<HTMLDivElement>
}>) {
  return (
    <div className="flex flex-col gap-2">
      <ChartFrame
        yTicks={model.yTicks}
        xTicks={model.xTicks}
        gaps={model.gaps}
        label={label}
        describedBy={describedBy}
        interactionProps={interactionProps}
        overlay={
          <>
            <Lines model={model} chosen={chosen} />
            <CursorDots at={chosen === null ? null : model.dotsAt(chosen)} />
            <EndLabels model={model} />
          </>
        }
      />
      <GapStripPlot model={model} />
    </div>
  )
}
