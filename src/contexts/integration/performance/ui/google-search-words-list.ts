// "See every search": the whole month's list, grouped. Counts with a bar (and
// what they were the month before when comparing), then the searches Google
// listed only as "fewer than N". Pure, so the words can be tested.
import { formatNumber } from '#/shared/format/format'
import { fewerThanText } from './google-search-words-answer'
import type { ComparisonMonth } from './google-search-words-change'
import { GROUP_IDS, type GroupId, type MonthGroups } from './google-search-words-groups'

/** The widest a bar gets, as a share of its track. */
const BAR_MAX_SHARE = 100
const BAR_MIN_SHARE = 2

export type SearchListRow = Readonly<{
  keyword: string
  value: number
  /** Width of the bar as a percent of its track. */
  width: number
  /** "was 12", "was fewer than 15", "new" or "not in the first 200 last month"; null when not comparing. */
  was: string | null
}>

export type SearchListGroup = Readonly<{
  id: GroupId
  /** Searches with a count, largest first. */
  counted: readonly SearchListRow[]
  /** Searches Google listed only as "fewer than N". */
  small: readonly string[]
  /** "fewer than 15 people each", the label above `small`. */
  smallLabel: string
}>

function wasText(
  keyword: string,
  before: ComparisonMonth,
  lookup: ReadonlyMap<string, { value: number | null }>,
): string {
  const earlier = lookup.get(keyword)
  if (earlier === undefined) {
    return before.cut
      ? `not in the first ${formatNumber(before.groups.phrases)} last month`
      : 'new'
  }
  return earlier.value === null
    ? `was ${fewerThanText(before.groups.threshold)}`
    : `was ${formatNumber(earlier.value)}`
}

/** Every group that holds a search, with its counted rows and its small ones. */
export function searchList(
  now: MonthGroups,
  before: ComparisonMonth | null,
): readonly SearchListGroup[] {
  const top = Math.max(1, ...now.rows.map((row) => row.value ?? 0))
  const lookup = before
    ? new Map(before.groups.rows.map((row) => [row.keyword, row]))
    : null
  const smallLabel = `${fewerThanText(now.threshold)} people each`
  return GROUP_IDS.flatMap((id) => {
    const rows = now.groups[id].rows
    if (rows.length === 0) return []
    return [
      {
        id,
        counted: rows.flatMap((row) =>
          row.value === null
            ? []
            : [
                {
                  keyword: row.keyword,
                  value: row.value,
                  width: Math.max(BAR_MIN_SHARE, (row.value / top) * BAR_MAX_SHARE),
                  was: before && lookup ? wasText(row.keyword, before, lookup) : null,
                },
              ],
        ),
        small: rows.flatMap((row) => (row.value === null ? [row.keyword] : [])),
        smallLabel,
      },
    ]
  })
}
