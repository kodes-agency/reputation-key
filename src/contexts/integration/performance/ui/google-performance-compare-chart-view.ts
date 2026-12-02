// The compare chart's model for each day: points, marks, axis and readout rows, all
// worked out from one metric of a V2 report. Nothing here is stored or sent anywhere
// (ADR 0050 §3); the change itself comes from the server's rule
// (`googlePerformanceMetricFigures`), so a point's change is never a second opinion.
//
// - 7, 28 days and months draw one point per day. 91 and 175 days draw 7-day blocks that
//   END on the last day, so the first block may be shorter; it is hatched, not drawn.
// - Small counts (a day never above 12) are paired columns, the shown one on the left and
//   the compared one on its right, with both values printed: by the day for up to 14 days
//   on a wide plot, else by the week, because a day-sized sliver says nothing.
// - A block is drawn only when every day in it is in. A hatched gap is never a zero.
// - The comparison is placed by day position: day 1 against day 1, whatever its date.
import { formatLocalDate, formatNumber } from '#/shared/format/format'
import { countDomain } from '#/shared/domain/period/chart-domain'
import { pairColumns, underAxisValues } from '#/shared/domain/period/paired-columns'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import {
  googlePerformanceMetricFigures,
  googlePerformanceWindowDates,
} from '../contracts'
import {
  buildSource,
  pointRows,
  rangeWords,
  restRows,
  sentenceOf,
  tableModel,
} from './google-performance-compare-readout'
import type {
  AxisTick,
  ChartPoint,
  Gap,
  PointKind,
  ReadoutRow,
  Source,
  TableModel,
} from './google-performance-compare-types'

export { rangeWords }
export type { AxisTick, ChartPoint, Gap, PointKind, ReadoutRow, TableModel }

const WEEK_DAYS = 7
/** Up to this many a day the chart draws paired bars: a line through 0, 1, 0 says nothing. */
const SMALL_BARS_MAX = 12
/** Small counts stay by the day only up to this many days, on a plot at least this wide. */
const DAILY_BARS_DAYS = 14
const DAILY_BARS_MIN_PX = 480
/** A pair needs this much width for its two values to print under the axis as "12 · 9". */
const UNDER_AXIS_PAIR_PX = 34
/** Room a tick label needs, and the gap kept between two of them. */
const LABEL_PX = 44
const LABEL_GAP_PX = 20
const NARROW_PX = 460
const DAILY_STRIDES = [1, 2, 7, 14, 28] as const
const WEEKLY_STRIDES = [1, 2, 4, 8, 13] as const
const TICK_COUNT = 3
/** The shown column touches its compared one across this gap, as a percent of the plot. */
const GAP_PCT = 0.2
/** A compared column is this share of the shown one's width. */
const COMPARED_WIDTH_SHARE = 0.6
const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

export type Bar = Readonly<{ x: number; width: number; height: number }>

/** A figure printed over a column, in its own ink: the shown one bold, the compared one grey. */
export type ValueLabel = Readonly<{
  x: number
  /** Percent of the plot height the column reaches. */
  height: number
  text: string
  side: 'current' | 'comparison'
}>

export type CompareChartModel = Readonly<{
  points: readonly ChartPoint[]
  weekly: boolean
  bars: boolean
  /** Whether anything is drawn at all. */
  hasDrawn: boolean
  /** Percent of the plot, 0 to 100, for the SVG viewBox. */
  currentPath: string
  comparisonPath: string
  area: string
  currentBars: readonly Bar[]
  comparisonBars: readonly Bar[]
  /** Both values over each pair of columns (up to 8 pairs). */
  valueLabels: readonly ValueLabel[]
  /** Both values as one small line per pair under the axis ("108 · 86"), beyond 8 pairs. */
  underAxis: readonly Readonly<{ x: number; text: string }>[]
  /** A run of one point has no line; it is a dot. */
  singles: readonly Readonly<{ x: number; y: number }>[]
  yTicks: readonly Readonly<{ y: number; label: string }>[]
  xTicks: readonly AxisTick[]
  gaps: readonly Gap[]
  /** The dot positions of a point, as percents of the plot. */
  dotsAt: (index: number) => Readonly<{
    x: number
    current: number | null
    comparison: number | null
  }>
  /** The last point that is whole: the line's end dot. */
  lastDrawn: number | null
  restRows: readonly ReadoutRow[]
  rowsAt: (index: number) => readonly ReadoutRow[]
  /** The one quiet line under the plot when the alignment needs saying. */
  alignmentNote: string | null
  sentence: string
  table: TableModel
}>

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0)

const figures = (values: readonly (number | null)[]): number[] =>
  values.filter((value): value is number => value !== null)

const orNull = (values: readonly (number | null)[]): number | null => {
  const present = figures(values)
  return present.length === 0 ? null : sum(present)
}

/** Day groups: one per day, or 7-day blocks that end on the last day. */
export function dayGroups(
  dayCount: number,
  weekly: boolean,
): readonly (readonly number[])[] {
  if (!weekly) return Array.from({ length: dayCount }, (_, offset) => [offset])
  const groups: number[][] = []
  for (let end = dayCount - 1; end >= 0; end -= WEEK_DAYS) {
    const start = Math.max(0, end - (WEEK_DAYS - 1))
    groups.unshift(Array.from({ length: end - start + 1 }, (_, i) => start + i))
  }
  return groups
}

function buildPoints(source: Source, weekly: boolean): readonly ChartPoint[] {
  const { period, daily, comparisonReady } = source
  const currentDates = googlePerformanceWindowDates(period.current)
  const earlier = period.comparison
  const comparisonDates = earlier ? googlePerformanceWindowDates(earlier) : []
  const comparisonDayCount = earlier?.dayCount ?? 0
  const withYear = (date: string) =>
    date.slice(0, 4) !== period.current.endLocalDate.slice(0, 4)
  return dayGroups(period.current.dayCount, weekly).map((positions, index) => {
    const current = positions.map((offset) => daily.current[offset] ?? null)
    const comparison = positions.map((offset) =>
      comparisonReady && offset < comparisonDayCount
        ? (daily.comparison?.[offset] ?? null)
        : null,
    )
    const first = positions[0] ?? 0
    const last = positions[positions.length - 1] ?? first
    const daysIn = figures(current).length
    const whole =
      daysIn === positions.length && (!weekly || positions.length === WEEK_DAYS)
    const kind: PointKind = whole
      ? 'ok'
      : daysIn === 0
        ? 'missing'
        : weekly && positions.length < WEEK_DAYS && daysIn === positions.length
          ? 'short'
          : 'partial'
    const comparisonDays = positions.filter(
      (offset, i) => offset < comparisonDayCount && comparison[i] !== null,
    )
    const firstComparison = comparisonDates[first]
    const lastComparison = comparisonDates[Math.min(last, comparisonDayCount - 1)]
    const comparisonWhen =
      comparisonReady && comparisonDays.length > 0 && firstComparison && lastComparison
        ? rangeWords(firstComparison, lastComparison, withYear(firstComparison))
        : null
    const startDate = currentDates[first] ?? period.current.startLocalDate
    const endDate = currentDates[last] ?? period.current.endLocalDate
    return {
      index,
      kind,
      positions,
      length: positions.length,
      daysIn,
      total: orNull(current),
      drawn: whole ? orNull(current) : null,
      comparisonTotal: orNull(comparison),
      comparisonDrawn:
        figures(comparison).length === positions.length ? orNull(comparison) : null,
      when: rangeWords(startDate, endDate, withYear(startDate)),
      comparisonWhen,
      change: comparisonReady
        ? googlePerformanceMetricFigures(current, comparison).change
        : null,
    }
  })
}

function axisTicks(
  points: readonly ChartPoint[],
  weekly: boolean,
  plotPx: number,
  period: Source['period'],
): readonly AxisTick[] {
  const count = points.length
  if (count === 0) return []
  const step = plotPx / count
  const strides = weekly ? WEEKLY_STRIDES : DAILY_STRIDES
  const need = LABEL_PX + LABEL_GAP_PX
  const stride =
    strides.find((candidate) => candidate * step >= need) ??
    Math.max(1, Math.ceil(need / step))
  const dates = googlePerformanceWindowDates(period.current)
  const ticks: AxisTick[] = []
  for (let index = 0; index < count; index += stride) {
    const date = dates[points[index]?.positions[0] ?? 0] ?? period.current.startLocalDate
    const monthChanged =
      index === 0 ||
      date.slice(0, 7) !==
        (dates[points[index - stride]?.positions[0] ?? 0] ?? '').slice(0, 7)
    const label =
      weekly || monthChanged
        ? (formatLocalDate(date, { year: false }) ?? date)
        : String(Number(date.slice(8, 10)))
    const px = step * (index + 0.5)
    const align =
      px - LABEL_PX / 2 < 0 ? 'start' : px + LABEL_PX / 2 > plotPx ? 'end' : 'center'
    ticks.push({ x: (px / plotPx) * 100, label, align })
  }
  return ticks
}

function runs(points: readonly ChartPoint[], has: (point: ChartPoint) => boolean) {
  const out: { start: number; end: number }[] = []
  points.forEach((point, index) => {
    if (!has(point)) return
    const last = out[out.length - 1]
    if (last && last.end === index - 1) last.end = index
    else out.push({ start: index, end: index })
  })
  return out
}

const fixed = (value: number) => value.toFixed(2)

function linePath(
  points: readonly ChartPoint[],
  pick: (point: ChartPoint) => number | null,
  x: (i: number) => number,
  y: (v: number) => number,
): string {
  return runs(points, (point) => pick(point) !== null)
    .map(({ start, end }) =>
      points
        .slice(start, end + 1)
        .map(
          (point, offset) =>
            `${offset === 0 ? 'M' : 'L'}${fixed(x(start + offset))},${fixed(y(pick(point) ?? 0))}`,
        )
        .join(''),
    )
    .join('')
}

function gapsOf(points: readonly ChartPoint[], narrow: boolean): readonly Gap[] {
  const count = points.length
  return runs(points, (point) => point.kind !== 'ok').map(({ start, end }) => {
    const leadingShort = start === 0 && points[0]?.kind === 'short'
    const trailing = end === count - 1
    const label = leadingShort
      ? 'Shorter week'
      : trailing
        ? narrow
          ? 'Not in yet'
          : 'Not in from Google yet'
        : null
    return {
      start: (start / count) * 100,
      width: ((end - start + 1) / count) * 100,
      label,
      labelSide: leadingShort ? 'start' : 'end',
    }
  })
}

const weekdayOf = (localDate: string): string =>
  WEEKDAYS[new Date(`${localDate}T00:00:00Z`).getUTCDay()] ?? ''

const monthShort = (localDate: string): string =>
  formatLocalDate(localDate, { year: false })?.slice(0, 3) ?? localDate

/**
 * The one quiet line under the plot when alignment needs saying: weekday-aligned
 * presets name the dashed dates, and two months that start on different weekdays
 * say so (day 1 is lined up against day 1, whatever its weekday).
 */
function alignmentNoteOf(source: Source, columns = false): string | null {
  const { period, comparisonReady } = source
  const earlier = period.comparison
  if (!comparisonReady || earlier === null) return null
  if (period.kind === 'preset') {
    const withYear =
      earlier.startLocalDate.slice(0, 4) !== period.current.endLocalDate.slice(0, 4)
    return `${columns ? 'Grey' : 'Dashed'}: ${rangeWords(earlier.startLocalDate, earlier.endLocalDate, withYear)}, same weekdays`
  }
  const now = weekdayOf(period.current.startLocalDate)
  const before = weekdayOf(earlier.startLocalDate)
  if (now === before) return null
  return `${monthShort(period.current.startLocalDate)} starts on a ${now}, ${monthShort(earlier.startLocalDate)} on a ${before}`
}

/** The tallest day, either side: a count that never passes 12 is drawn as columns. */
function peakDay(source: Source): number {
  return Math.max(
    0,
    ...figures(source.daily.current),
    ...figures(source.daily.comparison ?? []),
  )
}

/** Whole weeks, not days: a long period, or small counts that would be slivers. */
function groupsByWeek(source: Source, bars: boolean, plotPx: number): boolean {
  const { period } = source
  if (period.kind === 'preset' && period.current.dayCount > 28) return true
  return bars && (period.current.dayCount > DAILY_BARS_DAYS || plotPx < DAILY_BARS_MIN_PX)
}

type Drawing = Readonly<{
  currentBars: CompareChartModel['currentBars']
  comparisonBars: CompareChartModel['comparisonBars']
  valueLabels: CompareChartModel['valueLabels']
  underAxis: CompareChartModel['underAxis']
}>

const MIN_COLUMN_PX = 6
const MAX_COLUMN_PX = 28

/** Paired columns, shown left and compared right, with both values printed. */
function drawColumns(
  points: readonly ChartPoint[],
  x: (index: number) => number,
  top: number,
  plotPx: number,
): Drawing {
  const stepPct = 100 / Math.max(1, points.length)
  // From the pair's own step: wide enough to read and to carry its figure,
  // never a sliver (6 px) and never a slab (28 px).
  const barWidth = Math.max(
    (MIN_COLUMN_PX / plotPx) * 100,
    Math.min(stepPct * 0.32, (MAX_COLUMN_PX / plotPx) * 100),
  )
  const comparedWidth = barWidth * COMPARED_WIDTH_SHARE
  const height = (value: number) => (value / top) * 100
  const columns = pairColumns(
    points.map((point) => ({ shown: point.drawn, compared: point.comparisonDrawn })),
  )
  const currentBars = points.flatMap((point) =>
    point.drawn === null || point.drawn <= 0
      ? []
      : [
          {
            x: x(point.index) - barWidth - GAP_PCT,
            width: barWidth,
            height: height(point.drawn),
          },
        ],
  )
  const comparisonBars = points.flatMap((point) =>
    point.comparisonDrawn === null || point.comparisonDrawn <= 0
      ? []
      : [
          {
            x: x(point.index) + GAP_PCT,
            width: comparedWidth,
            height: height(point.comparisonDrawn),
          },
        ],
  )
  const text = (value: number) => formatNumber(value)
  const valueLabels =
    columns.valuesAt === 'above'
      ? points.flatMap((point) => [
          ...(point.drawn === null
            ? []
            : [
                {
                  x: x(point.index) - GAP_PCT - barWidth / 2,
                  height: height(point.drawn),
                  text: text(point.drawn),
                  side: 'current' as const,
                },
              ]),
          ...(point.comparisonDrawn === null
            ? []
            : [
                {
                  x: x(point.index) + GAP_PCT + comparedWidth / 2,
                  height: height(point.comparisonDrawn),
                  text: text(point.comparisonDrawn),
                  side: 'comparison' as const,
                },
              ]),
        ])
      : []
  const underAxis =
    columns.valuesAt === 'under_axis' && plotPx / points.length >= UNDER_AXIS_PAIR_PX
      ? points.map((point) => ({
          x: x(point.index),
          text: underAxisValues(point.drawn, point.comparisonDrawn),
        }))
      : []
  return { currentBars, comparisonBars, valueLabels, underAxis }
}

/** The chart for one metric of a V2 report, laid out for a plot `plotPx` wide. */
export function buildCompareChartModel(
  report: PropertyGooglePerformanceReportV2,
  metricKey: Source['metric']['key'],
  plotPx: number,
  title: string,
  unit = 'day',
): CompareChartModel | null {
  const source = buildSource(report, metricKey)
  if (source === null) return null
  const bars = peakDay(source) <= SMALL_BARS_MAX
  const byWeek = groupsByWeek(source, bars, plotPx)
  const points = buildPoints(source, byWeek)
  const count = Math.max(1, points.length)
  const weekly = points.some((point) => point.length > 1)
  const values = points
    .flatMap((point) => [point.drawn, point.comparisonDrawn])
    .filter((v): v is number => v !== null)
  const max = Math.max(0, ...values)
  const { top, ticks } = countDomain(Math.max(max, bars ? 2 : 4), TICK_COUNT)
  const x = (index: number) => ((index + 0.5) / count) * 100
  const y = (value: number) => 100 - (value / top) * 100
  const currentRuns = runs(points, (point) => point.drawn !== null)
  const drawing: Drawing = bars
    ? drawColumns(points, x, top, plotPx)
    : { currentBars: [], comparisonBars: [], valueLabels: [], underAxis: [] }
  const restingRows = restRows(source)
  const lastDrawn =
    currentRuns.length === 0 ? null : (currentRuns[currentRuns.length - 1]?.end ?? null)
  return {
    points,
    weekly,
    bars,
    hasDrawn: values.length > 0,
    currentPath: bars ? '' : linePath(points, (point) => point.drawn, x, y),
    comparisonPath: bars ? '' : linePath(points, (point) => point.comparisonDrawn, x, y),
    area: bars
      ? ''
      : currentRuns
          .filter(({ start, end }) => end > start)
          .map(({ start, end }) => {
            const line = points
              .slice(start, end + 1)
              .map(
                (point, offset) =>
                  `L${fixed(x(start + offset))},${fixed(y(point.drawn ?? 0))}`,
              )
              .join('')
            return `M${fixed(x(start))},100${line}L${fixed(x(end))},100Z`
          })
          .join(''),
    ...drawing,
    singles: bars
      ? []
      : currentRuns
          .filter(({ start, end }) => start === end)
          .map(({ start }) => ({ x: x(start), y: y(points[start]?.drawn ?? 0) })),
    yTicks: ticks.map((value) => ({ y: y(value), label: formatNumber(value) })),
    xTicks: axisTicks(points, weekly, plotPx, report.period),
    gaps: gapsOf(points, plotPx < NARROW_PX),
    dotsAt: (index) => {
      const point = points[index]
      return {
        x: x(index),
        current: point?.drawn == null ? null : y(point.drawn),
        comparison: point?.comparisonDrawn == null ? null : y(point.comparisonDrawn),
      }
    },
    lastDrawn,
    restRows: restingRows,
    rowsAt: (index) => {
      const point = points[index]
      return point ? pointRows(point, source, weekly ? 'week' : unit) : restingRows
    },
    alignmentNote: alignmentNoteOf(source, bars),
    sentence: sentenceOf(restingRows, title),
    table: tableModel(source),
  }
}
