// The compare chart added up (VISUAL-SYSTEM §7; owner decision 2, 2026-12-02): a month
// against a month, 3 and 6 months, and any two windows of different lengths draw two
// running totals that both climb from 0 on day 1, and under them a strip that draws
// shown minus compared and says it in words ("Ahead by 917 on Oct 31"). The shorter
// line simply ends earlier. When Google is late, both lines stop on the last day both
// have, so the totals and the dates they carry always agree. A running total is a sum
// in the browser: no new data.
import { formatNumber } from '#/shared/format/format'
import { countDomain } from '#/shared/domain/period/chart-domain'
import { isNoiseLevelChange } from '#/shared/domain/period/period-change'
import { dayWords } from '#/shared/domain/period/compare-window-words'
import {
  aheadBehind,
  aheadBehindWords,
  gapDomain,
  lastKnownIndex,
  runningTotal,
} from '#/shared/domain/period/running-totals'
import type {
  GooglePerformanceChangeV2,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { googlePerformanceWindowDates } from '../contracts'
import {
  buildSource,
  cell,
  changeWords,
  rangeWords,
  restRows,
  sentenceOf,
  tableModel,
} from './google-performance-compare-readout'
import type {
  AxisTick,
  Gap,
  ReadoutRow,
  Source,
  TableModel,
} from './google-performance-compare-types'

const NARROW_PX = 460
const LABEL_PX = 44
const LABEL_GAP_PX = 20
const TICK_COUNT = 3
const DAY_STRIDES = [1, 2, 7, 14, 28] as const
/** Two end labels closer than this share of the plot height would collide. */
const END_LABEL_CLASH = 9

export type ChartMode = 'running' | 'daily'

/** Added up needs a comparison to climb beside, and a reason: a month, 3 or 6 months, unequal lengths. */
export function canAddUp(report: PropertyGooglePerformanceReportV2): boolean {
  const { period } = report
  if (report.comparison.status !== 'ready' || period.comparison === null) return false
  return (
    period.kind === 'month' ||
    period.current.dayCount > 28 ||
    period.current.dayCount !== period.comparison.dayCount
  )
}

export type EndLabel = Readonly<{
  side: 'current' | 'comparison'
  /** Percent of the plot. */
  x: number
  y: number
  text: string
  /** Sits above its point; the other one of a close pair sits below. */
  above: boolean
}>

export type GapStrip = Readonly<{
  /** The shown period's line of gap, as a path in the strip's own 0 to 100 box. */
  line: string
  /** The area between the line and zero. */
  area: string
  zeroY: number
  words: string
  /** "Nov 1 – 30 ends earlier: it has 30 days." when the windows differ in length; else null. */
  note: string | null
}>

export type RunningChartModel = Readonly<{
  days: number
  currentPath: string
  comparisonPath: string
  area: string
  yTicks: readonly Readonly<{ y: number; label: string }>[]
  xTicks: readonly AxisTick[]
  /** The days of the shown period that Google has not sent. */
  gaps: readonly Gap[]
  endLabels: readonly EndLabel[]
  strip: GapStrip | null
  dotsAt: (index: number) => Readonly<{
    x: number
    current: number | null
    comparison: number | null
  }>
  restRows: readonly ReadoutRow[]
  rowsAt: (index: number) => readonly ReadoutRow[]
  sentence: string
  table: TableModel
}>

const fixed = (value: number) => value.toFixed(2)

function linePath(
  series: readonly (number | null)[],
  x: (i: number) => number,
  y: (v: number) => number,
): string {
  const points = series.flatMap((value, index) =>
    value === null ? [] : [`L${fixed(x(index))},${fixed(y(value))}`],
  )
  return points.length === 0 ? '' : `M0,${fixed(y(0))}${points.join('')}`
}

function runningChange(shown: number, compared: number, day: number) {
  const diff = shown - compared
  return {
    basis: 'all_days',
    matchingDays: day,
    current: shown,
    comparison: compared,
    diff,
    percent: compared === 0 ? null : (diff / compared) * 100,
    noise: isNoiseLevelChange(shown, compared),
  } satisfies GooglePerformanceChangeV2
}

function axisTicks(days: number, plotPx: number, dates: readonly string[]) {
  const step = plotPx / days
  const need = LABEL_PX + LABEL_GAP_PX
  const stride =
    DAY_STRIDES.find((candidate) => candidate * step >= need) ??
    Math.max(1, Math.ceil(need / step))
  const ticks: AxisTick[] = []
  for (let index = 0; index < dates.length; index += stride) {
    const date = dates[index] ?? ''
    const monthChanged =
      index === 0 || date.slice(0, 7) !== (dates[index - stride] ?? '').slice(0, 7)
    const px = step * (index + 0.5)
    ticks.push({
      x: (px / plotPx) * 100,
      label: monthChanged ? dayWords(date) : String(Number(date.slice(8, 10))),
      align:
        px - LABEL_PX / 2 < 0 ? 'start' : px + LABEL_PX / 2 > plotPx ? 'end' : 'center',
    })
  }
  return ticks
}

function stripOf(
  gap: readonly (number | null)[],
  x: (i: number) => number,
  words: string,
  note: string | null,
): GapStrip {
  const { low, high } = gapDomain(gap)
  const y = (value: number) => 100 - ((value - low) / (high - low)) * 100
  const zeroY = y(0)
  const known = gap.flatMap((value, index) => (value === null ? [] : [{ value, index }]))
  const first = known[0]
  const last = known[known.length - 1]
  const line = known
    .map(
      ({ value, index }, i) =>
        `${i === 0 ? 'M' : 'L'}${fixed(x(index))},${fixed(y(value))}`,
    )
    .join('')
  const area =
    first === undefined || last === undefined
      ? ''
      : `M${fixed(x(first.index))},${fixed(zeroY)}${known
          .map(({ value, index }) => `L${fixed(x(index))},${fixed(y(value))}`)
          .join('')}L${fixed(x(last.index))},${fixed(zeroY)}Z`
  return { line, area, zeroY, words, note }
}

/** A mark higher than this many percent from the top has room for a label above it. */
const END_LABEL_TOP_ROOM = 14

function endLabelsOf(
  shown: readonly (number | null)[],
  compared: readonly (number | null)[],
  x: (i: number) => number,
  y: (v: number) => number,
  dates: Readonly<{ shown: readonly string[]; compared: readonly string[] }>,
): readonly EndLabel[] {
  const at = (
    side: EndLabel['side'],
    series: readonly (number | null)[],
    days: readonly string[],
  ) => {
    const index = lastKnownIndex(series)
    const value = series[index]
    if (value === null || value === undefined) return []
    const date = days[index]
    const total = formatNumber(value)
    const mark = {
      side,
      x: x(index),
      y: y(value),
      text: date === undefined ? total : `${dayWords(date)} \u00b7 ${total}`,
    }
    // A mark near the top of the plot takes its label below, so it stays inside.
    return [{ ...mark, above: mark.y > END_LABEL_TOP_ROOM }]
  }
  const labels = [
    ...at('current', shown, dates.shown),
    ...at('comparison', compared, dates.compared),
  ]
  const [first, second] = labels
  if (first === undefined || second === undefined) return labels
  // Labels facing each other (the upper one below its mark, the lower one above)
  // need room for both.
  const higher = first.y < second.y ? first : second
  const facing = !higher.above && (higher === first ? second : first).above
  const room = facing ? 2 * END_LABEL_CLASH : END_LABEL_CLASH
  if (Math.abs(first.y - second.y) >= room) return labels
  // The lower mark (larger y) of a close pair takes its label below.
  const lower = first.y >= second.y ? first : second
  // The higher mark of a close pair keeps its label above, whatever the room.
  return labels.map((label) => ({ ...label, above: label !== lower }))
}

/** The shown line stops where Google is late; with matching days the compared line stops there too. */
function maskedSeries(
  shown: readonly (number | null)[],
  compared: readonly (number | null)[],
  matching: boolean,
) {
  if (!matching) return { shown, compared }
  return {
    shown: shown.map((value, i) => ((compared[i] ?? null) === null ? null : value)),
    compared: compared.map((value, i) => ((shown[i] ?? null) === null ? null : value)),
  }
}

/** The compared total on a shown day; a shorter compared window holds at its last total. */
function comparedAt(
  comparedRun: readonly (number | null)[],
  index: number,
): Readonly<{ index: number; value: number | null }> {
  const at = Math.min(index, Math.max(0, lastKnownIndex(comparedRun)))
  return { index: at, value: comparedRun[at] ?? null }
}

/** The readout for one day: both totals so far, each by its dates, and the change. */
function dayRows(
  source: Source,
  shownRun: readonly (number | null)[],
  comparedRun: readonly (number | null)[],
  index: number,
): readonly ReadoutRow[] {
  const { period } = source
  const earlier = period.comparison
  if (earlier === null) return []
  const year = (date: string) =>
    date.slice(0, 4) !== period.current.endLocalDate.slice(0, 4)
  const shown = shownRun[index] ?? null
  const at = comparedAt(comparedRun, index)
  const shownDate = googlePerformanceWindowDates(period.current)[index]
  const comparedDate = googlePerformanceWindowDates(earlier)[at.index]
  const current =
    shownDate === undefined
      ? []
      : [
          shown === null
            ? cell(
                'current',
                'current',
                rangeWords(shownDate, shownDate, year(shownDate)),
                'Not in from Google yet',
                null,
                true,
              )
            : cell(
                'current',
                'current',
                rangeWords(period.current.startLocalDate, shownDate, false),
                formatNumber(shown),
                'so far',
              ),
        ]
  const compared =
    at.value === null || comparedDate === undefined
      ? []
      : [
          cell(
            'comparison',
            'comparison',
            rangeWords(
              earlier.startLocalDate,
              comparedDate,
              year(earlier.startLocalDate),
            ),
            formatNumber(at.value),
          ),
        ]
  const change =
    shown === null || at.value === null
      ? []
      : [
          cell(
            'change',
            'none',
            'Change',
            '',
            null,
            false,
            changeWords(runningChange(shown, at.value, index + 1), source.comparedName),
          ),
        ]
  return [...current, ...compared, ...change]
}

type Window = Readonly<{ startLocalDate: string; endLocalDate: string; dayCount: number }>

/** Names the shorter window when the two differ in length: the gap line stops there. */
function endsEarlierNote(shown: Window, compared: Window): string | null {
  if (shown.dayCount === compared.dayCount) return null
  const shorter = shown.dayCount < compared.dayCount ? shown : compared
  const range = rangeWords(shorter.startLocalDate, shorter.endLocalDate, false)
  return `${range} ends earlier: it has ${shorter.dayCount} days.`
}

export function buildRunningChartModel(
  report: PropertyGooglePerformanceReportV2,
  metricKey: Parameters<typeof buildSource>[1],
  plotPx: number,
  title: string,
): RunningChartModel | null {
  const source = buildSource(report, metricKey)
  const earlier = report.period.comparison
  if (source === null || earlier === null || !source.comparisonReady) return null
  const { period, daily } = source
  const matching = source.metric.change?.basis === 'matching_days'
  const comparedDaily = daily.comparison ?? []
  const series = maskedSeries(daily.current, comparedDaily, matching)
  const shownRun = runningTotal(series.shown)
  const comparedRun = runningTotal(series.compared)
  const days = Math.max(period.current.dayCount, earlier.dayCount)
  const highest = Math.max(
    1,
    ...shownRun.flatMap((v) => (v === null ? [] : [v])),
    ...comparedRun.flatMap((v) => (v === null ? [] : [v])),
  )
  const { top, ticks } = countDomain(highest, TICK_COUNT)
  const x = (index: number) => ((index + 0.5) / days) * 100
  const y = (value: number) => 100 - (value / top) * 100
  const dates = googlePerformanceWindowDates(period.current)
  const lastShown = lastKnownIndex(shownRun)
  const gapResult = aheadBehind(shownRun, comparedRun)
  const dateOfEnd = dates[gapResult?.finalIndex ?? 0] ?? period.current.endLocalDate
  const strip =
    gapResult === null
      ? null
      : stripOf(
          gapResult.gap,
          x,
          aheadBehindWords(gapResult, dayWords(dateOfEnd)),
          endsEarlierNote(period.current, earlier),
        )
  const lateFrom = lastShown + 1
  const notIn =
    lateFrom < period.current.dayCount
      ? [
          {
            start: (lateFrom / days) * 100,
            width: ((period.current.dayCount - lateFrom) / days) * 100,
            label: plotPx < NARROW_PX ? 'Not in yet' : 'Not in from Google yet',
            labelSide: 'end' as const,
          },
        ]
      : []
  const line = linePath(shownRun, x, y)
  const resting = restRows(source)
  const rowsAt = (index: number) => dayRows(source, shownRun, comparedRun, index)
  return {
    days,
    currentPath: line,
    comparisonPath: linePath(comparedRun, x, y),
    area: line === '' ? '' : `${line}L${fixed(x(lastShown))},100L0,100Z`,
    yTicks: ticks.map((value) => ({ y: y(value), label: formatNumber(value) })),
    xTicks: axisTicks(days, plotPx, dates),
    gaps: notIn,
    endLabels: endLabelsOf(shownRun, comparedRun, x, y, {
      shown: dates,
      compared: googlePerformanceWindowDates(earlier),
    }),
    strip,
    dotsAt: (index) => {
      const shown = shownRun[index] ?? null
      const compared = comparedAt(comparedRun, index).value
      return {
        x: x(index),
        current: shown === null ? null : y(shown),
        comparison: compared === null ? null : y(compared),
      }
    },
    restRows: resting,
    rowsAt,
    sentence: `${sentenceOf(resting, title)}${strip === null ? '' : ` ${strip.words}.`}`,
    table: tableModel(source),
  }
}
