// What the "What did they search for?" band says, worked out from one search
// words report: the plain answer, the rows with their bars and changes, and the
// lines about which month it is. Pure, so the words can be tested without a page.
import { formatNumber, plural } from '#/shared/format/format'
import { isNoiseLevelChange } from '#/shared/domain/google-performance-noise'
import type { GooglePerformanceChangeV2 } from '#/shared/google-contracts/google-performance-report-contract'
import type {
  GoogleSearchWordRowV1,
  PropertyGoogleSearchWordsReportV1,
} from '#/shared/google-contracts/google-search-words-contract'
import { createPropertyNameMatcher } from './google-search-words-name'

/** Rows shown before "Show all". */
export const SEARCH_WORDS_PREVIEW_ROWS = 5
/** The widest a bar gets, as a share of its track, so the longest keeps some air. */
const BAR_MAX_SHARE = 80
const BAR_MIN_SHARE = 0.6

const MONTH_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])$/

/** "March 2026" for `2026-03`; the raw text when it is not a month. */
export function searchWordsMonthLabel(month: string): string {
  if (!MONTH_PATTERN.test(month)) return month
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(
    new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)),
  )
}

/**
 * The month to ask Google for: the page's own when it is a whole month already
 * behind the Property's today, otherwise none (the latest Google has).
 * `confirmedThrough` is a local date, the day before today.
 */
export function searchWordsMonthFor(
  periodKey: string,
  confirmedThrough: string,
): string | undefined {
  return MONTH_PATTERN.test(periodKey) && periodKey < confirmedThrough.slice(0, 7)
    ? periodKey
    : undefined
}

/** One side of a row: a count, or Google's "fewer than N". */
export type SearchWordFigure = Readonly<{
  /** For a bar: the count, or half the threshold as a stand-in. */
  size: number
  /** True for "fewer than N": drawn lighter, since no count was measured. */
  soft: boolean
  /** "120" or "fewer than 15". */
  text: string
}>

export type SearchWordRowView = Readonly<{
  keyword: string
  usesName: boolean
  now: SearchWordFigure
  /** Null when there is no month to compare with, or it says nothing about this search. */
  before: SearchWordFigure | null
  /** Set when both months give a count. */
  change: GooglePerformanceChangeV2 | null
  /** Shown instead of a change: "was fewer than 15", "not listed before". */
  note: string | null
  /** Width of each bar as a percent of its track. */
  nowWidth: number
  beforeWidth: number
  /** The row in one sentence, for a screen reader. */
  spoken: string
}>

export type SearchWordsView = Readonly<{
  answer: string
  /** "March 2026, whatever the period · …" under the answer. */
  monthLine: string
  /** What the list is about, above it. */
  caption: string
  /** Lines about the comparison month and the cap; empty when there is nothing to say. */
  notes: readonly string[]
  rows: readonly SearchWordRowView[]
  /** Month names for the legend; the comparison one is null when it is not drawn. */
  monthLabel: string
  comparisonLabel: string | null
  empty: boolean
}>

const figureOf = (
  value: number | null,
  threshold: number | null,
): SearchWordFigure | null => {
  if (value !== null) return { size: value, soft: false, text: formatNumber(value) }
  if (threshold !== null) {
    return {
      size: threshold / 2,
      soft: true,
      text: `fewer than ${formatNumber(threshold)}`,
    }
  }
  return null
}

function changeOf(current: number, comparison: number): GooglePerformanceChangeV2 {
  const diff = current - comparison
  return {
    basis: 'all_days',
    matchingDays: 0,
    current,
    comparison,
    diff,
    percent: comparison === 0 ? null : (diff / comparison) * 100,
    noise: isNoiseLevelChange(current, comparison),
  }
}

type Comparison = PropertyGoogleSearchWordsReportV1['comparison']

/** What a row says about the month before: a figure, a note, or nothing. */
function beforeOf(
  row: GoogleSearchWordRowV1,
  comparison: Comparison,
  comparisonLabel: string,
): Readonly<{ before: SearchWordFigure | null; note: string | null }> {
  if (comparison === 'no_figures' || comparison === 'unavailable') {
    return { before: null, note: null }
  }
  const before = figureOf(row.comparisonValue, row.comparisonThreshold)
  if (before !== null) return { before, note: null }
  // A list cut at the cap may simply not have reached this search.
  if (comparison === 'partial') return { before: null, note: null }
  return { before: null, note: `not listed in ${comparisonLabel}` }
}

function spokenRow(
  keyword: string,
  usesName: boolean,
  now: SearchWordFigure,
  before: SearchWordFigure | null,
  change: GooglePerformanceChangeV2 | null,
  note: string | null,
): string {
  const parts = [`${keyword}${usesName ? ' (your name)' : ''}: ${now.text}`]
  if (before) parts.push(`before, ${before.text}`)
  if (change) {
    parts.push(
      change.diff === 0
        ? 'no change'
        : `${change.diff > 0 ? 'up' : 'down'} ${formatNumber(Math.abs(change.diff))}`,
    )
  }
  if (note) parts.push(note)
  return parts.join(', ')
}

function rowViews(
  report: PropertyGoogleSearchWordsReportV1,
  usesName: (keyword: string) => boolean,
  comparisonLabel: string,
): readonly SearchWordRowView[] {
  // The report's rows are in Google's order: counts largest first, then "fewer than".
  const figures = report.rows.map((row) => ({
    row,
    now: figureOf(row.value, row.threshold),
    ...beforeOf(row, report.comparison, comparisonLabel),
  }))
  const top = Math.max(
    1,
    ...figures.flatMap(({ now, before }) => [now?.size ?? 0, before?.size ?? 0]),
  )
  const width = (size: number) => Math.max(BAR_MIN_SHARE, (size / top) * BAR_MAX_SHARE)

  return figures.flatMap(({ row, now, before, note }) => {
    // Parsed rows always carry a count or a threshold; one without is dropped, not guessed.
    if (now === null) return []
    const change =
      row.value !== null && row.comparisonValue !== null
        ? changeOf(row.value, row.comparisonValue)
        : null
    const usesYourName = usesName(row.keyword)
    // A count with no count before it says what it was instead.
    // A "fewer than" now with a count before cannot give a change, so it says so.
    const said =
      change !== null
        ? null
        : row.value === null
          ? before && !before.soft
            ? `was ${before.text}`
            : null
          : (note ?? (before ? `was ${before.text}` : null))
    return [
      {
        keyword: row.keyword,
        usesName: usesYourName,
        now,
        before,
        change,
        note: said,
        nowWidth: width(now.size),
        beforeWidth: before ? width(before.size) : 0,
        spoken: spokenRow(row.keyword, usesYourName, now, before, change, said),
      },
    ]
  })
}

function plainAnswer(
  rows: readonly GoogleSearchWordRowV1[],
  counted: number,
  withoutName: number,
  month: string,
): string {
  if (rows.length === 0) return `Google listed no search words for ${month}`
  if (counted === 0) {
    const line = Math.max(...rows.map((row) => row.threshold ?? 0))
    return `No search word was made ${formatNumber(line)} or more times`
  }
  return `${withoutName} of the ${plural(counted, 'search', 'searches')} with a count ${
    counted === 1 ? "doesn't" : "don't"
  } seem to use your name`
}

function comparisonNote(comparison: Comparison, comparisonLabel: string): string | null {
  switch (comparison) {
    case 'available':
      return null
    case 'no_figures':
      return `Google has no search words for ${comparisonLabel}, so there is nothing to compare with.`
    case 'unavailable':
      return `${comparisonLabel} could not be read just now, so there is no comparison.`
    case 'partial':
      return `Google's list for ${comparisonLabel} was cut short, so changes show only for searches in both lists.`
  }
}

/**
 * `periodKey` is the page's period (`2026-03` for a month, else a preset): when
 * it names the month shown, the line says only that search words come monthly.
 */
export function searchWordsView(
  report: PropertyGoogleSearchWordsReportV1,
  propertyName: string,
  periodKey: string,
): SearchWordsView {
  const monthLabel = searchWordsMonthLabel(report.month)
  const comparisonLabel = searchWordsMonthLabel(report.comparisonMonth)
  const usesName = createPropertyNameMatcher(propertyName)
  const counted = report.rows.filter((row) => row.value !== null)
  const withoutName = counted.filter((row) => !usesName(row.keyword)).length
  const drawn = report.comparison !== 'no_figures' && report.comparison !== 'unavailable'
  const notes = [
    comparisonNote(report.comparison, comparisonLabel),
    report.truncated
      ? `Top ${formatNumber(report.rows.length)}: Google sent no more than this for the month.`
      : null,
  ].filter((line): line is string => line !== null)

  return {
    answer: plainAnswer(report.rows, counted.length, withoutName, monthLabel),
    monthLine:
      periodKey === report.month
        ? `${monthLabel}. Google sends search words once a month.`
        : `${monthLabel}. Google sends search words once a month, whatever the period.`,
    caption: `Searches that showed your profile in ${monthLabel}`,
    notes,
    rows: rowViews(report, usesName, comparisonLabel),
    monthLabel,
    comparisonLabel: drawn ? comparisonLabel : null,
    empty: report.rows.length === 0,
  }
}
