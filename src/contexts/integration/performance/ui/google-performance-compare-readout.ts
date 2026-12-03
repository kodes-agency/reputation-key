// What the compare chart says in words: the readout rows at rest and for a chosen
// day, the sentence a screen reader gets, and the table twin. A window is named by
// its dates (never "earlier"), and a total names the days it counted: when Google
// is late, both totals carry the matched dates, never the whole window.
import {
  formatLocalDate,
  formatNumber,
  formatSignedPercent,
  plural,
} from '#/shared/format/format'
import type { GooglePerformanceChangeV2 } from '#/shared/google-contracts/google-performance-report-contract'
import type { WindowDates } from '#/shared/domain/period/compare-window-words'
import { lengthRule } from '#/shared/domain/period/period-length-rule'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { googlePerformanceWindowDates } from '../contracts'
import { googlePerformanceBaselineNoun } from './google-performance-baseline-words'
import type {
  ChangeWords,
  ChartPoint,
  ReadoutRow,
  Source,
  TableModel,
} from './google-performance-compare-types'

const MINUS = '−'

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

export function changeWords(
  change: GooglePerformanceChangeV2,
  comparedName: string,
): ChangeWords {
  const direction = change.diff === 0 ? 'flat' : change.diff > 0 ? 'up' : 'down'
  const percent =
    change.diff === 0
      ? null
      : change.percent === null
        ? `none in ${comparedName}`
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
    source: change,
    comparedName,
  }
}

/** One metric of a report, ready to word; null when the report holds no such metric. */
export function buildSource(
  report: PropertyGooglePerformanceReportV2,
  metricKey: Source['metric']['key'],
): Source | null {
  const metric = report.metrics.find((entry) => entry.key === metricKey)
  const daily = report.daily.find((entry) => entry.key === metricKey)
  if (!metric || !daily) return null
  return {
    period: report.period,
    metric,
    daily,
    comparisonReady: report.comparison.status === 'ready' && daily.comparison !== null,
    comparisonStatus: report.comparison.status,
    comparisonOff: report.comparison.status === 'off',
    comparedName: googlePerformanceBaselineNoun(report),
  }
}

export const cell = (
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
      comparisonReady ? 'No matching day' : 'Not shown',
      null,
      true,
    ),
  ]
}

export function pointRows(
  point: ChartPoint,
  source: Source,
  unit: string,
): readonly ReadoutRow[] {
  const { comparisonReady, comparisonOff, comparedName } = source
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
      change === null ? null : changeWords(change, comparedName),
    ),
  ]
}

const withYearOf = (source: Source, date: string): boolean =>
  date.slice(0, 4) !== source.period.current.endLocalDate.slice(0, 4)

/** The day offsets a total rests on: with matching days, only those both windows have. */
function matchedOffsets(source: Source): readonly number[] {
  const { daily, metric, period } = source
  const matching = metric.change?.basis === 'matching_days'
  return Array.from({ length: period.current.dayCount }, (_, offset) => offset).filter(
    (offset) =>
      (daily.current[offset] ?? null) !== null &&
      (!matching || (daily.comparison?.[offset] ?? null) !== null),
  )
}

type CountedWindows = Readonly<{
  shown: WindowDates
  compared: WindowDates | null
}>

/** The dates each total counted: with matching days, the first and last day both have. */
function countedWindows(source: Source): CountedWindows {
  const { period, metric } = source
  const offsets = matchedOffsets(source)
  const first = offsets[0] ?? 0
  const last = offsets[offsets.length - 1] ?? period.current.dayCount - 1
  const matching = metric.change?.basis === 'matching_days'
  const current = googlePerformanceWindowDates(period.current)
  const earlier = period.comparison
  const comparison = earlier ? googlePerformanceWindowDates(earlier) : []
  const comparedFrom = matching ? comparison[first] : earlier?.startLocalDate
  const comparedTo = matching ? comparison[last] : earlier?.endLocalDate
  return {
    shown: {
      startLocalDate:
        (matching ? current[first] : undefined) ?? period.current.startLocalDate,
      endLocalDate: current[last] ?? period.current.endLocalDate,
    },
    compared:
      comparedFrom && comparedTo
        ? { startLocalDate: comparedFrom, endLocalDate: comparedTo }
        : null,
  }
}

/** The two ranges the readout names. */
function countedRanges(source: Source): Readonly<{ shown: string; compared: string }> {
  const { shown, compared } = countedWindows(source)
  return {
    shown: rangeWords(shown.startLocalDate, shown.endLocalDate, false),
    compared:
      compared === null
        ? ''
        : rangeWords(
            compared.startLocalDate,
            compared.endLocalDate,
            withYearOf(source, compared.startLocalDate),
          ),
  }
}

/** The length rule for whole-window totals; null when the days are paired or one side is missing. */
function lengthRuleOf(source: Source, change: GooglePerformanceChangeV2) {
  const earlier = source.period.comparison
  if (earlier === null || change.basis !== 'all_days') return null
  return lengthRule(
    { total: change.current, days: source.period.current.dayCount },
    { total: change.comparison, days: earlier.dayCount },
  )
}

/** When one window is more than 10% longer, the per-day rate joins the totals. */
function perDayRow(source: Source, change: GooglePerformanceChangeV2) {
  const rule = lengthRuleOf(source, change)
  if (rule === null || !rule.far) return []
  const rate = (value: number) => formatNumber(Math.round(value))
  return [
    cell(
      'per-day',
      'none',
      'A day',
      `${rate(rule.shownPerDay)} against ${rate(rule.comparedPerDay)}`,
      rule.perDayPercent === null
        ? null
        : `${formatSignedPercent(rule.perDayPercent)} a day`,
    ),
  ]
}

export function restRows(source: Source): readonly ReadoutRow[] {
  const { period, metric, comparisonReady, comparisonStatus, comparisonOff } = source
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
  const ranges = countedRanges(source)
  const change = metric.change
  if (comparisonReady && change !== null && period.comparison !== null) {
    // Far apart in length, a total move that is flat day for day is no move.
    const rule = lengthRuleOf(source, change)
    const said = rule?.far && !rule.matters ? { ...change, noise: true } : change
    const lengthsDiffer = period.current.dayCount !== period.comparison.dayCount
    const matching = change.basis === 'matching_days'
    const days = (count: number) =>
      lengthsDiffer && !matching ? plural(count, 'day') : null
    return [
      cell(
        'current',
        'current',
        ranges.shown,
        formatNumber(change.current),
        matching
          ? `same ${plural(change.matchingDays, 'day')}`
          : days(period.current.dayCount),
      ),
      cell(
        'comparison',
        'comparison',
        ranges.compared,
        formatNumber(change.comparison),
        matching ? null : days(period.comparison.dayCount),
      ),
      cell(
        'change',
        'none',
        'Change',
        '',
        null,
        false,
        changeWords(said, source.comparedName),
      ),
      ...perDayRow(source, change),
    ]
  }
  const perDay = total / Math.max(1, metric.current.days)
  return [
    cell('current', 'current', ranges.shown, formatNumber(total)),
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
            comparisonStatus === 'failed' ? 'Didn’t load' : 'No figures',
            null,
            true,
          ),
        ]),
  ]
}

/** "Aug", "Nov 2025": a month by its name, any other window by its dates. */
function headFor(source: Source, side: 'current' | 'comparison'): string {
  const { period } = source
  const window = side === 'current' ? period.current : period.comparison
  if (window === null) return ''
  if (period.kind !== 'month') {
    return rangeWords(
      window.startLocalDate,
      window.endLocalDate,
      withYearOf(source, window.startLocalDate),
    )
  }
  const year = window.startLocalDate.slice(0, 4)
  const name = formatLocalDate(window.startLocalDate, { year: false })?.slice(0, 3)
  const otherYear = (
    side === 'current' ? period.comparison : period.current
  )?.startLocalDate.slice(0, 4)
  return `${name ?? window.startLocalDate}${otherYear !== undefined && otherYear !== year ? ` ${year}` : ''}`
}

export function tableModel(source: Source): TableModel {
  const { period, daily } = source
  const current = googlePerformanceWindowDates(period.current)
  const comparison = period.comparison
    ? googlePerformanceWindowDates(period.comparison)
    : []
  // The year only when the two windows sit in different years.
  const withYear =
    new Set([...current, ...comparison].map((date) => date.slice(0, 4))).size > 1
  const day = (date: string | undefined) =>
    date === undefined ? '–' : (formatLocalDate(date, { year: withYear }) ?? date)
  const value = (v: number | null | undefined, missing: string) =>
    v === null || v === undefined ? missing : formatNumber(v)
  const rows = Array.from(
    { length: Math.max(current.length, comparison.length) },
    (_, offset) => {
      const shown = daily.current[offset] ?? null
      const compared = source.comparisonReady
        ? (daily.comparison?.[offset] ?? null)
        : null
      return {
        key: `day-${offset}`,
        day: day(current[offset]),
        current: offset < current.length ? value(shown, 'Not in yet') : '–',
        comparisonDay: source.comparisonReady ? day(comparison[offset]) : '–',
        comparison:
          source.comparisonReady && offset < comparison.length
            ? value(compared, 'No figure')
            : '–',
        change: shown !== null && compared !== null ? signed(shown - compared) : '–',
      }
    },
  )
  return {
    currentHead: headFor(source, 'current'),
    comparisonHead: headFor(source, 'comparison'),
    rows,
  }
}

export function sentenceOf(rows: readonly ReadoutRow[], title: string): string {
  const parts = rows.map((row) =>
    row.change
      ? `${row.label}: ${row.change.sr}`
      : `${row.label}: ${row.value}${row.note ? ` (${row.note})` : ''}`,
  )
  return `${title}. ${parts.join('. ')}.`
}
