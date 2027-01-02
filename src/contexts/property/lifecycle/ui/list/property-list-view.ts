// The Properties list as data: rows, the view its URL asks for, and the rules
// that search, filter, sort and summarise them. Pure, so every rule is tested
// without rendering (docs/plan/property-list-table.md rows 7, 11–13).
import type {
  FleetRatingGoal,
  GoogleNumbersView,
  PropertySetupStep,
} from '#/contexts/reporting/public-api'
import { countryLabel } from '#/components/forms/country-label'
import { searchMatcher } from '#/components/ui/property-search'
import type {
  GoogleBindingState,
  PropertyLifecycleState,
} from '../property-lifecycle-model'
import type { SortDirection } from '#/components/ui/list-sort'
import type {
  PropertyListSearch,
  PropertyListShow,
  PropertyListSort,
} from './property-list-search-schema'

/** Whether an enrichment read has arrived, is on its way, or will not come. */
export type DataState = 'loading' | 'ready' | 'unavailable'

export type PropertyListProperty = Readonly<{
  id: string
  name: string
  address: string | null
  countryCode: string | null
  googleBindingState: GoogleBindingState
  lifecycleState: PropertyLifecycleState
  /** End of the self-service restore window; set only once archived. */
  purgeScheduledFor?: Date | string | null
}>

export type PropertyAttention = Readonly<{
  /** Distinct work waiting. Never the sum of the parts below: they overlap. */
  total: number
  /** Replies past their due time; always part of `itemsToTriage`. */
  overdue: number
  /** The overdue item that was due first; null when none is overdue. */
  oldestOverdueItemId: string | null
  /** Every open inbox item — exactly the Inbox's `open` queue. */
  itemsToTriage: number
  /** Open items whose escalation is not resolved; always part of `itemsToTriage`. */
  escalated: number
  goalsBehindPace: number
}>

/** What the fleet read adds to a row. */
export type PropertyComparison = Readonly<{
  /** The Property's time zone: a stale number's date is on its clock. */
  timezone: string
  /**
   * Google's own rating and review count, the row's headline (decision 16);
   * null when Google never sent numbers for the Property's current binding.
   */
  google: GoogleNumbersView | null
  /** The stored Google rating goal, or whether one is offered; null when goals are not read. */
  ratingGoal: FleetRatingGoal | null
  attention: PropertyAttention
}>

export type PropertySetupProgress = Readonly<{
  completedCount: number
  stepCount: number
  nextStep: PropertySetupStep | null
  /** The next of the required steps; null once only optional ones are left. */
  nextRequiredStep: PropertySetupStep | null
}>

export type PropertyListRow = Readonly<{
  property: PropertyListProperty
  /** Absent while the fleet read is pending or when it is unavailable. */
  comparison: PropertyComparison | undefined
  setup: PropertySetupProgress | undefined
  country: string | null
  paused: boolean
}>

export function buildPropertyListRows(
  properties: ReadonlyArray<PropertyListProperty>,
  comparison: ReadonlyMap<string, PropertyComparison> | undefined,
  setup: ReadonlyMap<string, PropertySetupProgress> | undefined,
): PropertyListRow[] {
  return properties.map((property) => ({
    property,
    comparison: comparison?.get(property.id),
    setup: setup?.get(property.id),
    country: property.countryCode ? countryLabel(property.countryCode) : null,
    paused: property.lifecycleState === 'suspended',
  }))
}

// ── The view the URL asks for ─────────────────────────────────────────

const DEFAULT_SORT: PropertyListSort = 'attention'

const DEFAULT_DIRECTION: Readonly<Record<PropertyListSort, SortDirection>> = {
  attention: 'desc',
  name: 'asc',
  rating: 'desc',
  reviews: 'desc',
  // Least done first: the property that needs setting up rises.
  setup: 'asc',
}

export function defaultSortDirection(sort: PropertyListSort): SortDirection {
  return DEFAULT_DIRECTION[sort]
}

export type PropertyListData = Readonly<{ fleet: DataState; setup: DataState }>

export type PropertyListView = Readonly<{
  q: string
  /** The filter in force; `null` when none is, or its read is unavailable. */
  show: PropertyListShow | null
  /** The sort the controls show. */
  sort: PropertyListSort
  dir: SortDirection
  /** The order applied now: name while the figures `sort` needs are loading. */
  appliedSort: PropertyListSort
  appliedDir: SortDirection
}>

function sortRead(sort: PropertyListSort): keyof PropertyListData | null {
  if (sort === 'name') return null
  return sort === 'setup' ? 'setup' : 'fleet'
}

function showRead(show: PropertyListShow): keyof PropertyListData | null {
  if (show === 'google') return null
  return show === 'setup' ? 'setup' : 'fleet'
}

export function resolvePropertyListView(
  search: PropertyListSearch,
  data: PropertyListData,
): PropertyListView {
  const requested = search.sort ?? DEFAULT_SORT
  const requestedRead = sortRead(requested)
  // A sort whose read will not come is not offered: fall back to name.
  const sort =
    requestedRead !== null && data[requestedRead] === 'unavailable' ? 'name' : requested
  // The URL omits the default sort, so a written direction belongs to the sort
  // that was requested — named or default — unless that sort fell back.
  const dir = requested === sort && search.dir ? search.dir : DEFAULT_DIRECTION[sort]
  const read = sortRead(sort)
  const pending = read !== null && data[read] === 'loading'
  const filterRead = search.show ? showRead(search.show) : null
  const show =
    search.show && (filterRead === null || data[filterRead] !== 'unavailable')
      ? search.show
      : null

  return {
    q: search.q ?? '',
    show,
    sort,
    dir,
    appliedSort: pending ? 'name' : sort,
    appliedDir: pending ? DEFAULT_DIRECTION.name : dir,
  }
}

/**
 * The next URL search: `current` with `patch` applied, and every value equal to
 * its default removed, so the default view stays a bare `/properties`.
 */
export function propertyListSearchPatch(
  current: PropertyListSearch,
  patch: Partial<PropertyListSearch>,
): PropertyListSearch {
  const next = { ...current, ...patch }
  const sort = next.sort ?? DEFAULT_SORT
  return {
    ...(next.tab ? { tab: next.tab } : {}),
    ...(next.q ? { q: next.q } : {}),
    ...(next.show ? { show: next.show } : {}),
    ...(sort !== DEFAULT_SORT ? { sort } : {}),
    ...(next.dir && next.dir !== DEFAULT_DIRECTION[sort] ? { dir: next.dir } : {}),
  }
}

// ── Search and filter ─────────────────────────────────────────────────

/** The name, address and country are searched with the shared folded matcher. */
function matchesQuery(row: PropertyListRow, matches: (text: string) => boolean): boolean {
  return [row.property.name, row.property.address, row.country].some(
    (part) => part !== null && matches(part),
  )
}

function matchesShow(row: PropertyListRow, show: PropertyListShow): boolean {
  switch (show) {
    case 'attention':
      // A row whose figures have not arrived stays until they say otherwise.
      return row.comparison === undefined || row.comparison.attention.total > 0
    case 'setup':
      return row.setup === undefined || row.setup.completedCount < row.setup.stepCount
    case 'google':
      return row.property.googleBindingState !== 'active'
  }
}

export function filterPropertyListRows(
  rows: ReadonlyArray<PropertyListRow>,
  view: Readonly<{ q: string; show: PropertyListShow | null }>,
): PropertyListRow[] {
  const matches = searchMatcher(view.q)
  return rows.filter(
    (row) =>
      matchesQuery(row, matches) && (view.show === null || matchesShow(row, view.show)),
  )
}

// ── Sort ──────────────────────────────────────────────────────────────

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

type SortKey = number | null

/** Unknown values sort last in either direction — never read as zero. */
function compareKeys(a: SortKey, b: SortKey, dir: SortDirection): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return dir === 'asc' ? a - b : b - a
}

function keyOf(
  row: PropertyListRow,
  sort: Exclude<PropertyListSort, 'name' | 'attention'>,
): SortKey {
  switch (sort) {
    case 'rating':
      return row.comparison?.google?.shows ?? null
    case 'reviews':
      return row.comparison?.google?.reviewCount ?? null
    case 'setup':
      return row.setup?.completedCount ?? null
  }
}

/** What makes a Property urgent, first to last: one late reply outranks any amount of work. */
const URGENCY = ['overdue', 'escalated', 'total'] as const

function compareUrgency(a: PropertyListRow, b: PropertyListRow, dir: SortDirection) {
  for (const signal of URGENCY) {
    const order = compareKeys(
      a.comparison?.attention[signal] ?? null,
      b.comparison?.attention[signal] ?? null,
      dir,
    )
    if (order !== 0) return order
  }
  return 0
}

function byName(a: PropertyListRow, b: PropertyListRow): number {
  return collator.compare(a.property.name, b.property.name)
}

function tieBreak(a: PropertyListRow, b: PropertyListRow, sort: PropertyListSort) {
  if (sort === 'attention') {
    const bySetup = compareKeys(keyOf(a, 'setup'), keyOf(b, 'setup'), 'asc')
    if (bySetup !== 0) return bySetup
  }
  if (sort === 'rating') {
    const bySample = compareKeys(keyOf(a, 'reviews'), keyOf(b, 'reviews'), 'desc')
    if (bySample !== 0) return bySample
  }
  return byName(a, b)
}

export function sortPropertyListRows(
  rows: ReadonlyArray<PropertyListRow>,
  sort: PropertyListSort,
  dir: SortDirection,
): PropertyListRow[] {
  return [...rows].sort((a, b) => {
    if (sort === 'name') return dir === 'asc' ? byName(a, b) : byName(b, a)
    const order =
      sort === 'attention'
        ? compareUrgency(a, b, dir)
        : compareKeys(keyOf(a, sort), keyOf(b, sort), dir)
    return order || tieBreak(a, b, sort)
  })
}

// ── Summary and attention ─────────────────────────────────────────────

export type PropertyListSummary = Readonly<{
  properties: number
  /** What Google shows, weighted by Google's review counts; `null` with no rating. */
  averageRating: number | null
  /** Google's reviews behind that average. */
  ratedReviews: number
  needsAttention: number
  propertiesNeedingAttention: number
  propertiesWithSetupLeft: number
  googleLinked: number
}>

export function summarizePropertyList(
  rows: ReadonlyArray<PropertyListRow>,
): PropertyListSummary {
  let weighted = 0
  let ratedReviews = 0
  let needsAttention = 0
  let propertiesNeedingAttention = 0
  let propertiesWithSetupLeft = 0
  let googleLinked = 0
  for (const row of rows) {
    const figures = row.comparison
    const google = figures?.google
    if (google && google.shows !== null) {
      weighted += google.shows * google.reviewCount
      ratedReviews += google.reviewCount
    }
    if (figures && figures.attention.total > 0) {
      needsAttention += figures.attention.total
      propertiesNeedingAttention += 1
    }
    if (row.setup && row.setup.completedCount < row.setup.stepCount) {
      propertiesWithSetupLeft += 1
    }
    if (row.property.googleBindingState === 'active') googleLinked += 1
  }
  return {
    properties: rows.length,
    averageRating: ratedReviews > 0 ? weighted / ratedReviews : null,
    ratedReviews,
    needsAttention,
    propertiesNeedingAttention,
    propertiesWithSetupLeft,
    googleLinked,
  }
}

export type AttentionQualifier = Readonly<{ text: string; urgent: boolean }>

/**
 * Facts that follow the open items, in urgency order. Late replies are not among
 * them: they are a link of their own.
 */
export function attentionQualifiers(attention: PropertyAttention): AttentionQualifier[] {
  const qualifiers: AttentionQualifier[] = []
  if (attention.escalated > 0) {
    qualifiers.push({ text: `${attention.escalated} escalated`, urgent: true })
  }
  if (attention.goalsBehindPace > 0) {
    const goals = attention.goalsBehindPace
    qualifiers.push({
      text: goals === 1 ? 'Portal goal below pace' : `${goals} portal goals below pace`,
      urgent: false,
    })
  }
  return qualifiers
}

/** What a row says about Google when it is not linked; linked says nothing. */
export function googleLinkNotice(state: GoogleBindingState): string | null {
  switch (state) {
    case 'active':
      return null
    case 'unbound':
      return 'Google not linked'
    case 'account_confirmation_required':
      return 'Confirm the Google account'
    case 'disconnected':
      return 'Reconnect Google'
  }
}
