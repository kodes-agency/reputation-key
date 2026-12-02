// Search words grouped by what people were looking for: your name, your area,
// something specific, a kind of place, or other. Chart composition in the
// browser (ADR 0050 §3): a guess from the words alone, worked out for the open
// page from rows already fetched, kept nowhere.
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import { createPropertyNameMatcher } from './google-search-words-name'
import {
  hasAnyPhrase,
  NEAR_ME_PHRASES,
  normalizeSearch,
  vocabularyFor,
  type Vocabulary,
} from './google-search-words-vocabulary'

export const GROUP_IDS = ['name', 'area', 'want', 'kind', 'other'] as const
export type GroupId = (typeof GROUP_IDS)[number]

/** A search with what Google said about it: a count, or "fewer than `threshold`". */
export type SearchFigure = Readonly<{
  keyword: string
  value: number | null
  threshold: number | null
}>

export type GroupedSearch = SearchFigure &
  Readonly<{ group: GroupId; want: string | null }>

export type SearchGroup = Readonly<{
  id: GroupId
  rows: readonly GroupedSearch[]
  /** People Google counted in this group, summed over searches with a count. */
  sum: number
  /** Searches in this group with a count. */
  counted: number
  /** What the group weighs in the bar: people, or phrases for a quiet profile. */
  weight: number
  /** The things asked for, most-asked first (only the "something specific" group has any). */
  wants: readonly string[]
}>

/**
 * `people`: groups weigh by Google's counts. `phrases`: a quiet profile (fewer
 * than `PEOPLE_MODE_MIN_COUNTED` searches with a count) weighs them by how many
 * phrases each holds, and says so.
 */
export type SearchMode = 'people' | 'phrases'

export type MonthGroups = Readonly<{
  rows: readonly GroupedSearch[]
  groups: Readonly<Record<GroupId, SearchGroup>>
  mode: SearchMode
  /** Searches Google listed. */
  phrases: number
  /** Searches with a count. */
  counted: number
  /** People Google counted, summed over searches with a count. */
  countedSum: number
  /** Searches Google listed only as "fewer than N". */
  hidden: number
  /** N of "fewer than N": the largest threshold any row carries, or null when none does. */
  threshold: number | null
  /** The sum of the group weights. */
  weight: number
}>

/** Fewer searches with a count than this and a profile is "quiet". */
export const PEOPLE_MODE_MIN_COUNTED = 5
/** Weight of a "fewer than N" phrase inside a group's want ranking: never a count of people. */
const HIDDEN_WANT_WEIGHT = 0.5

export type SearchClassifierInput = Readonly<{
  propertyName: string
  /** Town, region and postal code words, as `areaTermsFromAddress` gives them. */
  areaTerms: readonly string[]
  family: BusinessFamily | null
}>

/** Single words that mean a kind of place or a want ("coffee", "pizza"), never a name on their own. */
function genericWordsOf(vocabulary: Vocabulary | null): ReadonlySet<string> {
  if (vocabulary === null) return new Set()
  const phrases = [
    ...vocabulary.kinds,
    ...vocabulary.wants.flatMap((rule) => rule.phrases),
  ]
  return new Set(phrases.filter((phrase) => !phrase.includes(' ')))
}

type Classification = Readonly<{ group: GroupId; want: string | null }>

/**
 * A classifier for one Property. A search is, in this order: your name (typos
 * included), something specific, your area, "near me" with a kind of place, a
 * kind of place, or other. A family with no word list never says "something
 * specific" or "kind of place". "Near me" counts as area only with a kind of
 * place ("hotels near me"); "coffee near me" at a hotel is Other.
 */
export function createSearchClassifier(
  input: SearchClassifierInput,
): (keyword: string) => Classification {
  const vocabulary = vocabularyFor(input.family)
  const usesName = createPropertyNameMatcher(
    input.propertyName,
    input.areaTerms,
    genericWordsOf(vocabulary),
  )
  return (keyword) => {
    if (usesName(keyword)) return { group: 'name', want: null }
    const text = normalizeSearch(keyword)
    const want = vocabulary?.wants.find((rule) => hasAnyPhrase(text, rule.phrases))
    if (want) return { group: 'want', want: want.label }
    if (hasAnyPhrase(text, input.areaTerms)) return { group: 'area', want: null }
    const isKind = vocabulary !== null && hasAnyPhrase(text, vocabulary.kinds)
    const isCore = vocabulary !== null && hasAnyPhrase(text, vocabulary.core)
    if (isCore && hasAnyPhrase(text, NEAR_ME_PHRASES))
      return { group: 'area', want: null }
    return { group: isKind ? 'kind' : 'other', want: null }
  }
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0)

/** The largest "fewer than N" among the rows, or null when no row has one. */
export function thresholdOf(rows: readonly SearchFigure[]): number | null {
  const largest = Math.max(0, ...rows.map((row) => row.threshold ?? 0))
  return largest > 0 ? largest : null
}

function groupOf(
  id: GroupId,
  rows: readonly GroupedSearch[],
  mode: SearchMode,
): SearchGroup {
  const inGroup = rows.filter((row) => row.group === id)
  const counted = inGroup.filter((row) => row.value !== null)
  const sumPeople = sum(counted.map((row) => row.value ?? 0))
  const wanted = new Map<string, number>()
  for (const row of inGroup) {
    if (row.want === null) continue
    wanted.set(row.want, (wanted.get(row.want) ?? 0) + (row.value ?? HIDDEN_WANT_WEIGHT))
  }
  return {
    id,
    rows: inGroup,
    sum: sumPeople,
    counted: counted.length,
    weight: mode === 'people' ? sumPeople : inGroup.length,
    wants: [...wanted.entries()].sort((a, b) => b[1] - a[1]).map(([label]) => label),
  }
}

/** A month's searches, grouped. `mode` is read off the rows unless the month before is being read in this month's mode. */
export function groupMonth(
  figures: readonly SearchFigure[],
  classify: (keyword: string) => Classification,
  mode?: SearchMode,
): MonthGroups {
  const rows = figures.map((figure) => ({ ...figure, ...classify(figure.keyword) }))
  const counted = rows.filter((row) => row.value !== null)
  const chosen =
    mode ?? (counted.length >= PEOPLE_MODE_MIN_COUNTED ? 'people' : 'phrases')
  const groups = Object.fromEntries(
    GROUP_IDS.map((id) => [id, groupOf(id, rows, chosen)]),
  ) as Record<GroupId, SearchGroup>
  return {
    rows,
    groups,
    mode: chosen,
    phrases: rows.length,
    counted: counted.length,
    countedSum: sum(counted.map((row) => row.value ?? 0)),
    hidden: rows.length - counted.length,
    threshold: thresholdOf(rows),
    weight: sum(GROUP_IDS.map((id) => groups[id].weight)),
  }
}

/**
 * The share a group could hold of everyone Google counted, if every hidden
 * "fewer than N" phrase held anything from 1 to N-1 people. Each hidden phrase
 * already sits in a group, so only the group's own hidden phrases lift its
 * share and the rest lower it.
 */
export function shareBounds(
  month: MonthGroups,
  id: GroupId,
): readonly [low: number, high: number] {
  const top = month.threshold === null ? 0 : month.threshold - 1
  const group = month.groups[id]
  const own = group.rows.length - group.counted
  const rest = month.hidden - own
  const low = (group.sum + own) / (month.countedSum + own + rest * top)
  const high = (group.sum + own * top) / (month.countedSum + own * top + rest)
  return [low, high]
}
