// "Are more guests reviewing?": new reviews each week (each day for 7 days),
// stacked by stars. Below 10 reviews the bars give way to a sentence that
// names the days: a bar of 0 or 1 says less than the dates do.
import { MessageSquarePlus } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { BandDisclosure } from '#/components/ui/check-in-parts'
import { CheckInSection } from '#/components/ui/check-in-section'
import {
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '#/components/ui/chart'
import { ChartFrame } from '#/components/ui/chart-frame'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table'
import { formatNumber } from '#/shared/format/format'
import type { RatingsCheckIn } from '../contracts'
import { EARLIER_INK, RatingsChange, STAR_INK, StarSwatch } from './ratings-band-parts'
import { volumeBandView, type VolumeBarView } from './ratings-volume-view'
import { newReviewsText, starsText } from './ratings-words'

const STARS = [5, 4, 3, 2, 1] as const

const config = Object.fromEntries(
  STARS.map((stars) => [`s${stars}`, { label: `${stars}★`, color: STAR_INK[stars] }]),
) satisfies ChartConfig

const chartConfig = {
  ...config,
  earlier: { label: 'Earlier', color: EARLIER_INK },
} satisfies ChartConfig

type BarDatum = Readonly<Record<string, number | string>>

const datumOf = (bar: VolumeBarView): BarDatum => ({
  label: bar.label,
  ...(bar.earlier === null ? {} : { earlier: bar.earlier.count }),
  s1: bar.stars[0],
  s2: bar.stars[1],
  s3: bar.stars[2],
  s4: bar.stars[3],
  s5: bar.stars[4],
})

function BarsChart({
  bars,
  unit,
}: Readonly<{ bars: readonly VolumeBarView[]; unit: 'day' | 'week' }>) {
  const total = bars.reduce((sum, bar) => sum + bar.count, 0)
  const comparing = bars.some((bar) => bar.earlier !== null)
  return (
    <ChartFrame
      label={`New reviews each ${unit}, by stars`}
      caption={`${newReviewsText(total)} in ${bars.length} ${unit === 'day' ? 'days' : 'weeks'}`}
      size="standard"
      config={comparing ? chartConfig : config}
    >
      <BarChart
        accessibilityLayer
        data={bars.map(datumOf)}
        margin={{ left: 0, right: 0, top: 4 }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={24}
        />
        <YAxis allowDecimals={false} width={28} tickLine={false} axisLine={false} />
        <ChartTooltip
          content={<ChartTooltipContent labelFormatter={(label) => String(label)} />}
        />
        {comparing ? (
          <Bar dataKey="earlier" fill={EARLIER_INK} isAnimationActive={false} />
        ) : null}
        {[...STARS].reverse().map((stars) => (
          <Bar
            key={stars}
            dataKey={`s${stars}`}
            stackId="stars"
            fill={STAR_INK[stars]}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartFrame>
  )
}

function BarsTable({
  bars,
  unit,
}: Readonly<{ bars: readonly VolumeBarView[]; unit: 'day' | 'week' }>) {
  const comparing = bars.some((bar) => bar.earlier !== null)
  const earlierName = unit === 'day' ? 'Earlier day' : 'Earlier week'
  return (
    <Table aria-label={`New reviews by ${unit}`}>
      <TableHeader>
        <TableRow>
          <TableHead>{unit === 'day' ? 'Day' : 'Week'}</TableHead>
          <TableHead className="text-right">Reviews</TableHead>
          <TableHead className="text-right">Average</TableHead>
          {comparing ? (
            <>
              <TableHead>{earlierName}</TableHead>
              <TableHead className="text-right">Reviews</TableHead>
            </>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...bars].reverse().map((bar) => (
          <TableRow key={bar.startLocalDate}>
            <TableCell>{bar.label}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatNumber(bar.count)}
            </TableCell>
            <TableCell className="text-right tabular-nums text-muted-foreground">
              {bar.average === null ? 'under 5' : starsText(bar.average)}
            </TableCell>
            {comparing ? (
              <>
                <TableCell className="text-muted-foreground">
                  {bar.earlier?.label ?? '–'}
                </TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {bar.earlier === null ? '–' : formatNumber(bar.earlier.count)}
                </TableCell>
              </>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function Legend({ comparing }: Readonly<{ comparing: boolean }>) {
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {comparing ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block size-2.5 shrink-0 rounded-sm"
            style={{ background: EARLIER_INK }}
          />
          Earlier
        </span>
      ) : null}
      {STARS.map((stars) => (
        <span key={stars} className="inline-flex items-center gap-1.5">
          <StarSwatch stars={stars} />
          {stars}★
        </span>
      ))}
    </p>
  )
}

export function RatingsVolumeBand({ report }: Readonly<{ report: RatingsCheckIn }>) {
  const view = volumeBandView(report)
  const comparing = report.stars.comparison !== null
  return (
    <CheckInSection
      title={comparing ? 'Are more guests reviewing?' : 'How many new reviews came?'}
      icon={<MessageSquarePlus aria-hidden="true" className="size-4" />}
      answer={view.answer}
      hint={view.hint}
      tone={view.tone}
    >
      <div className="flex flex-col gap-3 py-2">
        {view.evidence.kind === 'dates' ? (
          <p data-slot="ratings-days-list" className="text-sm">
            {view.evidence.sentence}
          </p>
        ) : (
          <>
            <p className="text-sm font-medium">
              New reviews each {view.evidence.unit}, by stars
              {view.change === null ? null : (
                <span className="ml-2 font-normal">
                  <RatingsChange view={view.change} />
                </span>
              )}
            </p>
            <BarsChart bars={view.evidence.bars} unit={view.evidence.unit} />
            <Legend comparing={view.evidence.bars.some((bar) => bar.earlier !== null)} />
            <BandDisclosure label="Table">
              <BarsTable bars={view.evidence.bars} unit={view.evidence.unit} />
            </BandDisclosure>
          </>
        )}
      </div>
    </CheckInSection>
  )
}
