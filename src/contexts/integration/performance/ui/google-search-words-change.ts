// What changed between two months of search words, worked out in the browser
// from rows already fetched. A figure is a count, or Google's "fewer than N",
// and a search that dropped below N leaves a sum entirely, so a group's change
// counts only the searches counted in BOTH months. Otherwise every group would
// look like it fell.
import { isNoiseLevelChange } from '#/shared/domain/period/period-change'
import type { GooglePerformanceChangeV2 } from '#/shared/google-contracts/google-performance-report-contract'
import type { PropertyGoogleSearchWordsReportV1 } from '#/shared/google-contracts/google-search-words-contract'
import {
  GROUP_IDS,
  type GroupedSearch,
  type GroupId,
  type MonthGroups,
  type SearchFigure,
} from './google-search-words-groups'

/** A comparison month whose list can be trusted for "went quiet" and "new". */
export type ComparisonMonth = Readonly<{
  groups: MonthGroups
  /** The month before was cut at the cap: a search missing from it may still have been listed. */
  cut: boolean
}>

/** The month before as figures: this month's rows that it listed, then the ones only it listed. */
export function comparisonFigures(
  report: PropertyGoogleSearchWordsReportV1,
): readonly SearchFigure[] {
  const shared = report.rows.flatMap((row) =>
    row.comparisonValue !== null || row.comparisonThreshold !== null
      ? [
          {
            keyword: row.keyword,
            value: row.comparisonValue,
            threshold: row.comparisonThreshold,
          },
        ]
      : [],
  )
  return [...shared, ...report.comparisonOnlyRows]
}

export function changeOf(current: number, comparison: number): GooglePerformanceChangeV2 {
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

export type PairTotal = Readonly<{ now: number; was: number; searches: number }>

export type PairChange = Readonly<{
  byGroup: Readonly<Record<GroupId, PairTotal>>
  total: PairTotal
}>

/** Each group's people now and before, over the searches counted in both months only. */
export function pairChange(now: MonthGroups, before: MonthGroups): PairChange {
  const was = new Map(before.rows.map((row) => [row.keyword, row]))
  const blank = (): { now: number; was: number; searches: number } => ({
    now: 0,
    was: 0,
    searches: 0,
  })
  const byGroup = Object.fromEntries(GROUP_IDS.map((id) => [id, blank()])) as Record<
    GroupId,
    ReturnType<typeof blank>
  >
  const total = blank()
  for (const row of now.rows) {
    const earlier = was.get(row.keyword)
    if (row.value === null || earlier?.value == null) continue
    for (const target of [byGroup[row.group], total]) {
      target.now += row.value
      target.was += earlier.value
      target.searches += 1
    }
  }
  return { byGroup, total }
}

export type NewSearch = Readonly<{
  keyword: string
  value: number
  /** What the month before said: "new", "not in the first 200 last month" or "was fewer than 15". */
  was: 'new' | 'not_in_first' | 'below'
}>

const SHOWN = 3

/** Counted now, and not counted the month before: new, below the line then, or past a cut. */
export function newSearches(
  now: MonthGroups,
  before: ComparisonMonth,
  limit = SHOWN,
): readonly NewSearch[] {
  const was = new Map(before.groups.rows.map((row) => [row.keyword, row]))
  return now.rows
    .flatMap((row): NewSearch[] =>
      row.value !== null && was.get(row.keyword)?.value == null
        ? [
            {
              keyword: row.keyword,
              value: row.value,
              was: was.has(row.keyword) ? 'below' : before.cut ? 'not_in_first' : 'new',
            },
          ]
        : [],
    )
    .sort((a, b) => b.value - a.value || a.keyword.localeCompare(b.keyword))
    .slice(0, limit)
}

export type MovedSearch = Readonly<{ keyword: string; now: number; was: number }>

/** The searches counted in both months that moved most, past ordinary ups and downs. */
export function movedMost(
  now: MonthGroups,
  before: MonthGroups,
  limit = 2,
): readonly MovedSearch[] {
  const was = new Map<string, GroupedSearch>(before.rows.map((row) => [row.keyword, row]))
  return now.rows
    .flatMap((row): MovedSearch[] => {
      const earlier = was.get(row.keyword)?.value
      return row.value !== null &&
        earlier != null &&
        !isNoiseLevelChange(row.value, earlier)
        ? [{ keyword: row.keyword, now: row.value, was: earlier }]
        : []
    })
    .sort(
      (a, b) =>
        Math.abs(b.now - b.was) - Math.abs(a.now - a.was) ||
        a.keyword.localeCompare(b.keyword),
    )
    .slice(0, limit)
}
