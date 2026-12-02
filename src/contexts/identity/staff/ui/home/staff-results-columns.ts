// The columns under a person's scans, with the compared period's beside them
// (VISUAL-SYSTEM §7, visual 17). Column i of the period stands beside column i of
// the window it is compared with, both cut the same way by the server, so a part
// week at the start of a month stands beside a part week. A part week says how
// many days it has: "Nov 1 (1 day)". Pure.
import type { PairedColumnItem } from '#/components/ui/paired-columns-model'
import { daysBetween } from '#/shared/domain/local-days'
import { dayWords, windowWords } from '#/shared/domain/period/compare-window-words'
import { formatNumber } from '#/shared/format/format'
import type { StaffResults } from './types'

type Series = NonNullable<StaffResults['series']>
type Against = NonNullable<StaffResults['comparison']>

const scansWord = (count: number) =>
  `${formatNumber(count)} ${count === 1 ? 'scan' : 'scans'}`
const daysWord = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`

/** Days a week column covers: up to the next column, or to the period's last day. */
function daysOf(series: Series, index: number, lastDay: string | null): number | null {
  const column = series.columns[index]
  if (column === undefined) return null
  const next = series.columns[index + 1]
  if (next !== undefined) return daysBetween(column.start, next.start)
  return lastDay === null ? null : daysBetween(column.start, lastDay) + 1
}

/** "Week of Nov 2", "Nov 16": what a column is, in the words of its own dates. */
function nameOf(series: Series, start: string, days: number | null): string {
  const date = dayWords(start)
  if (series.unit === 'day') return date
  return days === null || days === 7
    ? `Week of ${date}`
    : `Week of ${date} (${daysWord(days)})`
}

/** The pair's one line: the period's column, then the compared one by its own dates. */
function lineOf(
  series: Series,
  index: number,
  lastDay: string | null,
  against: Against | null,
  comparedSeries: Series | null | undefined,
): string {
  const column = series.columns[index]
  if (column === undefined) return ''
  const own = `${nameOf(series, column.start, daysOf(series, index, lastDay))}: ${scansWord(column.scans)}`
  if (against === null || comparedSeries == null) return own
  const compared = comparedSeries.columns[index]
  if (compared === undefined) return `${own} · nothing to set against it`
  const comparedName = nameOf(
    comparedSeries,
    compared.start,
    daysOf(comparedSeries, index, against.days.compareEnd),
  )
  return `${own} · against ${formatNumber(compared.scans)} in ${comparedName.replace(/^Week of /u, 'the week of ')}`
}

export function staffPairs(
  series: Series,
  against: Against | null,
): readonly PairedColumnItem[] {
  const comparedSeries = against?.series
  const lastDay = against?.days.end ?? null
  const lastOfCompared = (index: number) => comparedSeries?.columns[index]?.scans ?? null
  return series.columns.map((column, index): PairedColumnItem => {
    const days = daysOf(series, index, lastDay)
    return {
      key: column.start,
      label: dayWords(column.start),
      sublabel:
        series.unit === 'week' && days !== null && days < 7 ? daysWord(days) : null,
      shown: column.scans,
      compared: lastOfCompared(index),
      figure: formatNumber(column.scans),
      stillCounting: column.open,
      line: lineOf(series, index, lastDay, against, comparedSeries),
    }
  })
}

/** What the hatch band says where a column has no compared column (a longer month). */
export function staffNothingToSetAgainst(against: Against | null): string | null {
  const comparedSeries = against?.series
  if (!against || comparedSeries == null) return null
  const days = against.days
  return `No matching ${against.series?.unit === 'day' ? 'day' : 'week'} in ${windowWords({ startLocalDate: days.compareStart, endLocalDate: days.compareEnd })}`
}
