// "What did they do?": the five actions people take, their rows and headline.
import type {
  GooglePerformanceChangeV2,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { formatNumber } from '#/shared/format/format'
import { lengthRule, type LengthRule } from '#/shared/domain/period/period-length-rule'
import {
  sectionTotalTest,
  type SectionTotalTest,
} from '#/shared/domain/period/section-total-test'
import {
  googlePerformanceComparisonReady,
  googlePerformanceFigures,
  listWords,
  number,
} from './google-performance-words'
import {
  type GooglePerformanceAnswer,
  googlePerformanceBaselineNoun,
  googlePerformanceBeforeWords,
  googlePerformanceLengthsDiffer,
  googlePerformancePercentWords,
} from './google-performance-baseline-words'

// ── "What did they do?" ───────────────────────────────────────────────────────

const perDayNumber = (value: number): string =>
  formatNumber(value, { maximumFractionDigits: value < 100 ? 1 : 0 })

export type GooglePerformanceActionKey =
  | 'website'
  | 'calls'
  | 'directions'
  | 'messages'
  | 'bookings'

type ActionWords = Readonly<{
  key: GooglePerformanceActionKey
  name: string
  noun: string
  note: string
  short: string
}>

export const GOOGLE_PERFORMANCE_ACTIONS: readonly ActionWords[] = [
  {
    key: 'website',
    name: 'Website visits',
    noun: 'website visits',
    note: 'Taps on your website link',
    short: 'taps on your link',
  },
  {
    key: 'calls',
    name: 'Calls',
    noun: 'call taps',
    note: 'Taps on Call, not answered calls',
    short: 'taps on Call',
  },
  {
    key: 'directions',
    name: 'Directions',
    noun: 'directions',
    note: 'Asked Google for the way to you',
    short: 'asked the way',
  },
  {
    key: 'messages',
    name: 'Taps on Message',
    noun: 'taps on Message',
    note: 'Opened a message to you from your profile',
    short: 'taps on Message',
  },
  {
    key: 'bookings',
    name: 'Bookings',
    noun: 'bookings',
    note: 'Booked through Google',
    short: 'booked on Google',
  },
]

export type GooglePerformanceActionRow = ActionWords &
  Readonly<{
    current: number
    comparison: number | null
    change: GooglePerformanceChangeV2 | null
    /** Spoken: "12, 3 more (+33%) than 9 the 28 days before". */
    said: string
  }>

function saidOf(
  report: PropertyGooglePerformanceReportV2,
  current: number,
  comparison: number | null,
  change: GooglePerformanceChangeV2 | null,
): string {
  if (!change || comparison === null) return number(current)
  const how =
    change.diff === 0
      ? 'no change from'
      : `${number(Math.abs(change.diff))} ${change.diff > 0 ? 'more' : 'fewer'}${change.percent === null ? ` (none in ${googlePerformanceBaselineNoun(report)})` : ` (${googlePerformancePercentWords(change.percent)})`} than`
  return `${number(current)}, ${how} ${number(comparison)} ${googlePerformanceBeforeWords(report)}`
}

/** A row for each action Google returned that had any taps in either period, biggest first. */
export function googlePerformanceActionRows(
  report: PropertyGooglePerformanceReportV2,
): readonly GooglePerformanceActionRow[] {
  const rows = GOOGLE_PERFORMANCE_ACTIONS.flatMap((action) => {
    const figures = googlePerformanceFigures(report, action.key)
    if (!figures.returned || figures.current === null) return []
    if (figures.current === 0 && !figures.comparison) return []
    return [
      {
        ...action,
        current: figures.current,
        comparison: figures.comparison,
        change: figures.change,
        said: saidOf(report, figures.current, figures.comparison, figures.change),
      },
    ]
  })
  return [...rows].sort((a, b) => b.current - a.current)
}

/** The length rule for the actions section total, or null when the windows match in length. */
function googlePerformanceActionsLengthRule(
  report: PropertyGooglePerformanceReportV2,
  section: SectionTotalTest | null,
): LengthRule | null {
  const earlier = report.period.comparison
  if (section === null || earlier === null) return null
  if (
    !googlePerformanceLengthsDiffer(
      report,
      googlePerformanceFigures(report, 'views').change,
    )
  )
    return null
  return lengthRule(
    { total: section.total.current, days: report.period.current.dayCount },
    { total: section.total.comparison, days: earlier.dayCount },
  )
}

export function googlePerformanceActionsAnswer(
  report: PropertyGooglePerformanceReportV2,
  rows: readonly GooglePerformanceActionRow[],
): string {
  if (rows.length === 0) return 'No actions yet'
  if (!googlePerformanceComparisonReady(report)) {
    const most = Math.max(...rows.map((row) => row.current))
    return listWords(
      rows
        .filter((row) => row.current === most)
        .map((row) => `${number(row.current)} ${row.noun}`),
    )
  }
  const section = googlePerformanceSectionTest(rows)
  const rule = googlePerformanceActionsLengthRule(report, section)
  if (rule?.far && rule.perDayPercent !== null) {
    if (!rule.matters)
      return `Much like ${googlePerformanceBaselineNoun(report)}, day for day`
    const rate = Math.round(Math.abs(rule.perDayPercent))
    return `About ${rate}% ${rule.perDayPercent > 0 ? 'more' : 'fewer'} actions a day than ${googlePerformanceBeforeWords(report)}`
  }
  if (
    section !== null &&
    section.verdict !== 'rows_matter' &&
    section.verdict !== 'ordinary'
  )
    return googlePerformanceSectionAnswer(section)
  // Only moves past ordinary ups and downs lead, the biggest gap in people
  // first (not the biggest percent: 3 to 6 is not news).
  const movers = rows
    .filter((row) => row.change !== null && !row.change.noise && row.change.diff !== 0)
    .sort((a, b) => Math.abs(b.change?.diff ?? 0) - Math.abs(a.change?.diff ?? 0))
  const noun = googlePerformanceBaselineNoun(report)
  if (movers.length === 0)
    return rows.every((row) => row.change?.diff === 0)
      ? `No change from ${noun}`
      : `Much like ${noun}`
  const downs = movers.filter((row) => (row.change?.diff ?? 0) < 0).map((row) => row.noun)
  const ups = movers.filter((row) => (row.change?.diff ?? 0) > 0).map((row) => row.noun)
  const groups = [
    { items: downs, word: 'Fewer' },
    { items: ups, word: 'More' },
  ].filter((group) => group.items.length > 0)
  if ((movers[0]?.change?.diff ?? 0) > 0) groups.reverse()
  return groups
    .map(
      (group, index) =>
        `${index ? group.word.toLowerCase() : group.word} ${listWords(group.items)}`,
    )
    .join('; ')
}

/**
 * The tint of the actions headline: green or red only when the section total or
 * a row moved past ordinary ups and downs (decision 6), else none.
 */
export function googlePerformanceActionsTone(
  report: PropertyGooglePerformanceReportV2,
  rows: readonly GooglePerformanceActionRow[],
): GooglePerformanceAnswer['tone'] {
  if (rows.length === 0 || !googlePerformanceComparisonReady(report)) return 'neutral'
  const section = googlePerformanceSectionTest(rows)
  const rule = googlePerformanceActionsLengthRule(report, section)
  if (rule?.far && rule.perDayPercent !== null) {
    if (!rule.matters) return 'neutral'
    return rule.perDayPercent > 0 ? 'positive' : 'negative'
  }
  if (
    section !== null &&
    section.verdict !== 'rows_matter' &&
    section.verdict !== 'ordinary'
  )
    return section.total.diff > 0
      ? 'positive'
      : section.total.diff < 0
        ? 'negative'
        : 'neutral'
  const lead = [...rows]
    .filter((row) => row.change !== null && !row.change.noise && row.change.diff !== 0)
    .sort((a, b) => Math.abs(b.change?.diff ?? 0) - Math.abs(a.change?.diff ?? 0))[0]
  if (lead?.change == null) return 'neutral'
  return lead.change.diff > 0 ? 'positive' : 'negative'
}

/** The band's total tested beside each row (owner decision 6); null without two rows to add up. */
function googlePerformanceSectionTest(
  rows: readonly GooglePerformanceActionRow[],
): SectionTotalTest | null {
  const pairs = rows.flatMap((row) =>
    row.comparison === null ? [] : [{ current: row.current, comparison: row.comparison }],
  )
  return pairs.length < 2 ? null : sectionTotalTest(pairs)
}

function googlePerformanceSectionAnswer(section: SectionTotalTest): string {
  const { total, commonDirection, verdict } = section
  const lead =
    verdict === 'together'
      ? `A little ${commonDirection === 'up' ? 'more' : 'less'} of everything`
      : `${total.diff > 0 ? 'More' : 'Fewer'} actions overall`
  const percent =
    total.percent === null ? '' : ` (${googlePerformancePercentWords(total.percent)})`
  const diff = `${total.diff > 0 ? '+' : '−'}${number(Math.abs(total.diff))}`
  return `${lead} · ${number(total.current)} actions, ${diff}${percent}`
}

export function googlePerformanceActionsHint(
  report: PropertyGooglePerformanceReportV2,
  rows: readonly GooglePerformanceActionRow[] = [],
): string {
  const section = googlePerformanceComparisonReady(report)
    ? googlePerformanceSectionTest(rows)
    : null
  const together =
    section?.verdict === 'together'
      ? `Each alone is an ordinary move; together they are ${section.commonDirection === 'up' ? 'up' : 'down'}. `
      : ''
  const rule = googlePerformanceActionsLengthRule(report, section)
  const lengths =
    report.period.comparison === null || !googlePerformanceComparisonReady(report)
      ? ''
      : rule?.far
        ? `Actions a day: ${perDayNumber(rule.shownPerDay)} against ${perDayNumber(rule.comparedPerDay)}. `
        : googlePerformanceLengthsDiffer(
              report,
              googlePerformanceFigures(report, 'views').change,
            )
          ? `${report.period.current.dayCount} days against ${report.period.comparison.dayCount}: totals, not daily averages. `
          : ''
  return `${together}${lengths}Tap a row to see its days.`
}
