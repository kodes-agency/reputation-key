// "What do people see on Google?": the rating and review count Google shows, as
// RepKey recorded them, drawn as a step line. It never interpolates between
// records, and says plainly where the records begin. While comparing, the
// rating Google showed at the end of the compared dates is a grey dashed level,
// named by those dates in the key and in the one sentence under the chart.
import { Globe } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts'
import { CheckInSection } from '#/components/ui/check-in-section'
import { CompareKey } from '#/components/ui/compare-key'
import { READOUT_GRID, ReadoutCell } from '#/components/ui/check-in-parts'
import {
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '#/components/ui/chart'
import { ChartFrame } from '#/components/ui/chart-frame'
import { windowWords } from '#/shared/domain/period/compare-window-words'
import { formatLocalDate } from '#/shared/format/format'
import type { RatingsCheckIn } from '../contracts'
import { RatingsChange } from './ratings-band-parts'
import { shownChartModel, type ShownChartModel } from './ratings-shown-chart-model'
import { shownBandView } from './ratings-shown-view'
import { reviewsText, starsText, yearOf } from './ratings-words'

const config = {
  rating: { label: 'Google shows', color: 'var(--chart-1)' },
} satisfies ChartConfig

const MS_PER_DAY = 86_400_000

const dayLabel = (day: number): string =>
  formatLocalDate(new Date(day * MS_PER_DAY).toISOString().slice(0, 10), {
    year: false,
  }) ?? ''

function StepChart({
  model,
  caption,
}: Readonly<{ model: ShownChartModel; caption: string }>) {
  const labelled = new Set(model.labelledTicks)
  return (
    <ChartFrame
      label="The rating Google showed"
      caption={caption}
      size="compact"
      config={config}
    >
      <LineChart
        accessibilityLayer
        data={[...model.points]}
        margin={{ left: 0, right: 8, top: 8 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="day"
          type="number"
          domain={[model.firstDay, model.lastDay]}
          tickFormatter={dayLabel}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={48}
        />
        <YAxis
          domain={[...model.yDomain]}
          ticks={[...model.ticks]}
          interval={0}
          tickFormatter={(value: number) => (labelled.has(value) ? value.toFixed(1) : '')}
          width={32}
          tickLine={false}
          axisLine={false}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => String(payload[0]?.payload?.label ?? '')}
            />
          }
        />
        {model.reference === null ? null : (
          <ReferenceLine
            y={model.reference}
            stroke="var(--chart-compared)"
            strokeWidth={2}
            strokeDasharray="5 4"
          />
        )}
        <Line
          type="stepAfter"
          dataKey="rating"
          stroke="var(--chart-1)"
          strokeWidth={2.5}
          dot={{ r: 3, fill: 'var(--chart-1)' }}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartFrame>
  )
}

export function RatingsShownBand({ report }: Readonly<{ report: RatingsCheckIn }>) {
  const view = shownBandView(report)
  const model = shownChartModel(report)
  const last = view.steps.at(-1)
  const year = yearOf(report.period.throughLocalDate)
  const { current } = report.period
  const withYear =
    yearOf(current.startLocalDate) !== year || yearOf(current.endLocalDate) !== year
  return (
    <CheckInSection
      title="What do people see on Google?"
      icon={<Globe aria-hidden="true" className="size-4" />}
      answer={view.answer}
      hint={view.hint}
    >
      <div className="flex flex-col gap-3 py-2">
        {model !== null && view.comparedLevel !== null ? (
          <CompareKey
            shown={windowWords(current, withYear)}
            compared={view.comparedLevel}
            shape="line"
          />
        ) : null}
        {model === null ? (
          view.recorded && last ? (
            <dl className={READOUT_GRID}>
              <ReadoutCell term="Google shows">
                {last.rating === null ? '–' : starsText(last.rating)}
                <small className="block text-xs font-normal text-muted-foreground">
                  {reviewsText(last.reviewCount)}
                </small>
              </ReadoutCell>
            </dl>
          ) : null
        ) : (
          <StepChart model={model} caption="As Google showed it, each time it changed" />
        )}
        {view.change === null || view.comparedLevel === null ? null : (
          <p className="text-sm">
            <RatingsChange
              view={view.change}
              comparisonLabel={`against ${view.comparedLevel}`}
            />
          </p>
        )}
        {view.note === '' ? null : (
          <p className="text-sm text-muted-foreground">{view.note}</p>
        )}
      </div>
    </CheckInSection>
  )
}
