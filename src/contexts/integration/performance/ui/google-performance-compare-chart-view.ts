// The compare chart's model: points, marks, axis and readout rows, all worked out from
// one metric of a V2 report. Nothing here is stored or sent anywhere (ADR 0050 §3); the
// change itself comes from the server's rule (`googlePerformanceMetricFigures`), so a
// point's change is never a second opinion.
//
// - 7, 28 days and months draw one point per day. 91 and 175 days draw 7-day blocks that
//   END on the last day, so the first block may be shorter; it is hatched, not drawn.
// - A block is drawn only when every day in it is in. A hatched gap is never a zero.
// - The comparison is placed by day position: day 1 against day 1, whatever its date.
import {
  formatLocalDate,
  formatNumber,
  formatSignedPercent,
  plural,
} from '#/shared/format/format'
import type {
  GooglePerformanceChangeV2,
  GooglePerformanceDailyV2,
  GooglePerformanceMetricV2,
  GooglePerformancePeriodV2,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import {
  googlePerformanceMetricFigures,
  googlePerformanceWindowDates,
} from '../contracts'

const WEEK_DAYS = 7
/** Up to this many a day the chart draws paired bars: a line through 0, 1, 0 says nothing. */
const SMALL_BARS_MAX = 12
/** Room a tick label needs, and the gap kept between two of them. */
const LABEL_PX = 44
const LABEL_GAP_PX = 20
const NARROW_PX = 460
const DAILY_STRIDES = [1, 2, 7, 14, 28] as const
const WEEKLY_STRIDES = [1, 2, 4, 8, 13] as const
const MINUS = '−'

export type PointKind = 'ok' | 'partial' | 'short' | 'missing'

export type ChartPoint = Readonly<{
  index: number
  kind: PointKind
  /** Day offsets of the current window this point holds. */
  positions: readonly number[]
  length: number
  daysIn: number
  /** Total of the days that are in, even when the point is not whole. */
  total: number | null
  /** What the line draws: the total of a whole point, else null. */
  drawn: number | null
  comparisonTotal: number | null
  comparisonDrawn: number | null
  when: string
  comparisonWhen: string | null
  change: GooglePerformanceChangeV2 | null
}>

export type ReadoutRow = Readonly<{
  key: string
  swatch: 'current' | 'comparison' | 'none'
  label: string
  value: string
  /** Small words after the value: "31 days", "same 26 days". */
  note: string | null
  dim: boolean
  change: ChangeWords | null
}>

export type ChangeWords = Readonly<{
  direction: 'up' | 'down' | 'flat'
  /** Noise-level moves keep their number in neutral ink. */
  noise: boolean
  count: string
  percent: string | null
  sr: string
}>

export type AxisTick = Readonly<{
  x: number
  label: string
  align: 'start' | 'center' | 'end'
}>

export type Gap = Readonly<{
  start: number
  width: number
  label: string | null
  labelSide: 'start' | 'end'
}>

export type Bar = Readonly<{ x: number; width: number; height: number }>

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
  sentence: string
  table: readonly TableRowModel[]
}>

export type TableRowModel = Readonly<{
  key: string
  day: string
  current: string
  comparisonDay: string
  comparison: string
}>

type Source = Readonly<{
  period: GooglePerformancePeriodV2
  metric: GooglePerformanceMetricV2
  daily: GooglePerformanceDailyV2
  comparisonReady: boolean
  comparisonStatus: PropertyGooglePerformanceReportV2['comparison']['status']
  /** The Compare switch is off: nothing about a comparison is drawn or said. */
  comparisonOff: boolean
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

/** "Nov 2", "Nov 2 – 29", "Oct 5 – Nov 1"; a year only when it is not the page's own. */
export function rangeWords(start: string, end: string, withYear: boolean): string {
  const short = (date: string) => formatLocalDate(date, { year: false }) ?? date
  const full = (date: string) => formatLocalDate(date) ?? date
  if (start.slice(0, 4) !== end.slice(0, 4)) {
    return `${full(start)} – ${full(end)}`
  }
  const year = withYear ? full(end).slice(-4) : null
  const tail = (text: string) => (year === null ? text : `${text}, ${year}`)
  if (start === end) return tail(short(start))
  const sameMonth = start.slice(0, 7) === end.slice(0, 7)
  return tail(
    `${short(start)} – ${sameMonth ? String(Number(end.slice(8, 10))) : short(end)}`,
  )
}

function signed(value: number): string {
  if (value === 0) return '0'
  return `${value > 0 ? '+' : MINUS}${formatNumber(Math.abs(value))}`
}

export function changeWords(change: GooglePerformanceChangeV2): ChangeWords {
  const direction = change.diff === 0 ? 'flat' : change.diff > 0 ? 'up' : 'down'
  const percent =
    change.diff === 0
      ? null
      : change.percent === null
        ? 'none before'
        : formatSignedPercent(change.percent)
  const count = change.diff === 0 ? 'No change' : signed(change.diff)
  const lead = direction === 'flat' ? '' : direction === 'up' ? 'Up ' : 'Down '
  const noise =
    change.noise && direction !== 'flat' ? 'Within ordinary ups and downs: ' : ''
  return {
    direction,
    noise: change.noise,
    count,
    percent,
    sr: `${noise}${lead}${count}${percent === null ? '' : `, ${percent}`}`,
  }
}

/** 1, 2, 2.5 (from 10 up), 5 or 10: the first round step that holds `fraction`. */
function roundStepBase(fraction: number, magnitude: number): number {
  if (fraction <= 1) return 1
  if (fraction <= 2) return 2
  if (fraction <= 2.5 && magnitude >= 10) return 2.5
  return fraction <= 5 ? 5 : 10
}

/** The round step that splits `max` into about `count` parts, and the top it reaches. */
function roundStep(max: number, count: number): { top: number; step: number } {
  const raw = max / count
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(
    1,
    Math.round(roundStepBase(raw / magnitude, magnitude) * magnitude),
  )
  return { top: Math.ceil(max / step) * step, step }
}

function niceTicks(max: number): readonly number[] {
  const candidates = [2, 3, 4].map((count) => roundStep(max, count))
  const { top, step } = candidates.reduce((best, next) =>
    next.top < best.top ? next : best,
  )
  const ticks: number[] = []
  for (let value = 0; value <= top; value += step) ticks.push(value)
  return ticks
}

function buildPoints(source: Source): readonly ChartPoint[] {
  const { period, daily, comparisonReady } = source
  const weekly = period.kind === 'preset' && period.current.dayCount > 28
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
  period: GooglePerformancePeriodV2,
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

const cell = (
  key: string,
  swatch: ReadoutRow['swatch'],
  label: string,
  value: string,
  note: string | null = null,
  dim = false,
  change: ChangeWords | null = null,
): ReadoutRow => ({ key, swatch, label, value, note, dim, change })

/** Why a point has no comparison; nothing at all while comparing is off. */
function unComparedRows(
  comparisonReady: boolean,
  comparisonOff: boolean,
): readonly ReadoutRow[] {
  if (comparisonOff) return []
  return [
    cell(
      'comparison',
      'none',
      'Compared with',
      comparisonReady ? 'Nothing earlier' : 'Not shown',
      null,
      true,
    ),
  ]
}

function pointRows(
  point: ChartPoint,
  comparisonReady: boolean,
  unit: string,
  comparisonOff: boolean,
): readonly ReadoutRow[] {
  if (point.kind === 'missing') {
    return [
      cell('current', 'current', point.when, 'Not in from Google yet', null, true),
      ...(point.comparisonWhen === null
        ? []
        : [
            cell(
              'comparison',
              'comparison',
              point.comparisonWhen,
              formatNumber(point.comparisonTotal ?? 0),
            ),
            cell('change', 'none', 'Change', 'Waits for Google', null, true),
          ]),
    ]
  }
  const partial = point.kind !== 'ok'
  const note = partial
    ? `${point.daysIn} of ${point.length} days${point.kind === 'short' ? '' : ' in'}`
    : null
  const current = cell(
    'current',
    'current',
    point.when,
    formatNumber(point.total ?? 0),
    note,
  )
  if (!comparisonReady || point.comparisonWhen === null) {
    return [
      current,
      ...unComparedRows(comparisonReady, comparisonOff),
      ...(partial
        ? [cell('partial', 'none', `This ${unit}`, 'Not whole, so not drawn', null, true)]
        : []),
    ]
  }
  const change = point.change
  return [
    current,
    cell(
      'comparison',
      'comparison',
      point.comparisonWhen,
      change === null ? 'No matching day' : formatNumber(change.comparison),
      change !== null && change.basis === 'matching_days'
        ? `same ${plural(change.matchingDays, 'day')}`
        : null,
      change === null,
    ),
    cell(
      'change',
      'none',
      'Change',
      change === null ? '–' : '',
      null,
      change === null,
      change === null ? null : changeWords(change),
    ),
  ]
}

function restRows(source: Source, points: readonly ChartPoint[]): readonly ReadoutRow[] {
  const { period, metric, comparisonReady, comparisonStatus, comparisonOff } = source
  const withYear = (date: string) =>
    date.slice(0, 4) !== period.current.endLocalDate.slice(0, 4)
  const total = metric.current.total
  if (total === null) {
    return [
      cell(
        'current',
        'current',
        rangeWords(period.current.startLocalDate, period.current.endLocalDate, false),
        'Nothing in from Google yet',
        null,
        true,
      ),
    ]
  }
  const dates = googlePerformanceWindowDates(period.current)
  const lastIn =
    points
      .flatMap((point) => point.positions)
      .filter((offset) => (source.daily.current[offset] ?? null) !== null)
      .pop() ?? period.current.dayCount - 1
  const currentWhen = rangeWords(
    period.current.startLocalDate,
    dates[lastIn] ?? period.current.endLocalDate,
    false,
  )
  const change = metric.change
  if (comparisonReady && change !== null && period.comparison !== null) {
    const lengthsDiffer = period.current.dayCount !== period.comparison.dayCount
    const matching = change.basis === 'matching_days'
    const days = (count: number) =>
      lengthsDiffer && !matching ? plural(count, 'day') : null
    return [
      cell(
        'current',
        'current',
        currentWhen,
        formatNumber(change.current),
        matching
          ? `same ${plural(change.matchingDays, 'day')}`
          : days(period.current.dayCount),
      ),
      cell(
        'comparison',
        'comparison',
        rangeWords(
          period.comparison.startLocalDate,
          period.comparison.endLocalDate,
          withYear(period.comparison.startLocalDate),
        ),
        formatNumber(change.comparison),
        matching ? null : days(period.comparison.dayCount),
      ),
      cell('change', 'none', 'Change', '', null, false, changeWords(change)),
    ]
  }
  const perDay = total / Math.max(1, metric.current.days)
  return [
    cell('current', 'current', currentWhen, formatNumber(total)),
    cell(
      'average',
      'none',
      'A day',
      formatNumber(perDay, { maximumFractionDigits: perDay < 10 ? 1 : 0 }),
    ),
    ...(comparisonOff
      ? []
      : [
          cell(
            'comparison',
            'none',
            'Compared with',
            comparisonStatus === 'failed' ? 'Did not load' : 'No figures',
            null,
            true,
          ),
        ]),
  ]
}

function tableRows(source: Source): readonly TableRowModel[] {
  const { period, daily } = source
  const current = googlePerformanceWindowDates(period.current)
  const comparison = period.comparison
    ? googlePerformanceWindowDates(period.comparison)
    : []
  const day = (date: string | undefined) =>
    date === undefined ? '–' : (formatLocalDate(date) ?? date)
  const value = (v: number | null | undefined, missing: string) =>
    v === null || v === undefined ? missing : formatNumber(v)
  return Array.from(
    { length: Math.max(current.length, comparison.length) },
    (_, offset) => ({
      key: `day-${offset}`,
      day: day(current[offset]),
      current: offset < current.length ? value(daily.current[offset], 'Not in yet') : '–',
      comparisonDay: source.comparisonReady ? day(comparison[offset]) : '–',
      comparison:
        source.comparisonReady && offset < comparison.length
          ? value(daily.comparison?.[offset], 'No figure')
          : '–',
    }),
  )
}

function sentenceOf(rows: readonly ReadoutRow[], title: string): string {
  const parts = rows.map((row) =>
    row.change
      ? `${row.label}: ${row.change.sr}`
      : `${row.label}: ${row.value}${row.note ? ` (${row.note})` : ''}`,
  )
  return `${title}. ${parts.join('. ')}.`
}

/** The chart for one metric of a V2 report, laid out for a plot `plotPx` wide. */
export function buildCompareChartModel(
  report: PropertyGooglePerformanceReportV2,
  metricKey: GooglePerformanceMetricV2['key'],
  plotPx: number,
  title: string,
  unit = 'day',
): CompareChartModel | null {
  const metric = report.metrics.find((entry) => entry.key === metricKey)
  const daily = report.daily.find((entry) => entry.key === metricKey)
  if (!metric || !daily) return null
  const comparisonReady =
    report.comparison.status === 'ready' && daily.comparison !== null
  const source: Source = {
    period: report.period,
    metric,
    daily,
    comparisonReady,
    comparisonStatus: report.comparison.status,
    comparisonOff: report.comparison.status === 'off',
  }
  const points = buildPoints(source)
  const count = Math.max(1, points.length)
  const weekly = points.some((point) => point.length > 1)
  const values = points
    .flatMap((point) => [point.drawn, point.comparisonDrawn])
    .filter((v): v is number => v !== null)
  const max = Math.max(0, ...values)
  const bars = max <= SMALL_BARS_MAX
  const yScale = niceTicks(Math.max(max, bars ? 2 : 4))
  const top = yScale[yScale.length - 1] ?? 1
  const x = (index: number) => ((index + 0.5) / count) * 100
  const y = (value: number) => 100 - (value / top) * 100
  const currentRuns = runs(points, (point) => point.drawn !== null)
  const stepPct = 100 / count
  const barWidth = Math.max(
    (2 / plotPx) * 100,
    Math.min(stepPct * 0.32, (9 / plotPx) * 100),
  )
  const bar = (index: number, value: number | null, side: -1 | 1): Bar[] =>
    value === null || value <= 0
      ? []
      : [
          {
            x: x(index) + (side === -1 ? -barWidth - 0.2 : 0.2),
            width: barWidth,
            height: 100 - y(value),
          },
        ]
  const currentBars = bars
    ? points.flatMap((point) => bar(point.index, point.drawn, 1))
    : []
  const comparisonBars = bars
    ? points.flatMap((point) => bar(point.index, point.comparisonDrawn, -1))
    : []
  const restingRows = restRows(source, points)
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
    currentBars,
    comparisonBars,
    singles: bars
      ? []
      : currentRuns
          .filter(({ start, end }) => start === end)
          .map(({ start }) => ({ x: x(start), y: y(points[start]?.drawn ?? 0) })),
    yTicks: yScale.map((value) => ({ y: y(value), label: formatNumber(value) })),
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
      return point
        ? pointRows(point, comparisonReady, weekly ? 'week' : unit, source.comparisonOff)
        : restingRows
    },
    sentence: sentenceOf(restingRows, title),
    table: tableRows(source),
  }
}
