// "See every search": the whole month's list, grouped. Counts with a bar (and
// what they were the month before when comparing), then the searches Google
// listed only as "fewer than N". Pure, so the words can be tested.
import { formatNumber } from '#/shared/format/format'
import { fewerThanText, smallEachText } from './google-search-words-answer'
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
  /** "12 in Sep", "under 15 in Sep", "new" or "not in the first 200 in Sep"; null when not comparing. */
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
  previous: string,
): string {
  const earlier = lookup.get(keyword)
  if (earlier === undefined) {
    return before.cut
      ? `not in the first ${formatNumber(before.groups.phrases)} in ${previous}`
      : 'new'
  }
  return earlier.value === null
    ? `${fewerThanText(before.groups.threshold).replace(/^fewer than /u, 'under ')} in ${previous}`
    : `${formatNumber(earlier.value)} in ${previous}`
}

/** Every group that holds a search, with its counted rows and its small ones. */
export function searchList(
  now: MonthGroups,
  before: ComparisonMonth | null,
  /** The compared month's short name, "Sep". */
  previous: string,
): readonly SearchListGroup[] {
  const top = Math.max(1, ...now.rows.map((row) => row.value ?? 0))
  const lookup = before
    ? new Map(before.groups.rows.map((row) => [row.keyword, row]))
    : null
  const smallLabel = smallEachText(now.threshold)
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
                  was:
                    before && lookup
                      ? wasText(row.keyword, before, lookup, previous)
                      : null,
                },
              ],
        ),
        small: rows.flatMap((row) => (row.value === null ? [row.keyword] : [])),
        smallLabel,
      },
    ]
  })
}
