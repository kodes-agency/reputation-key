// The Ratings page's address: `?period=` and `?compare=` under the first-party
// profile (windows end yesterday, 18 months back), and the one-off rewrite of an
// old `?range=` link. In first paint (the route's `validateSearch` loads
// eagerly): zod and the pure shared period modules only.
import { createPeriodSearch, type PeriodSearch } from './period-search'
import { legacyRangeToPeriod } from '#/shared/domain/period/legacy-range'
import { firstPartyPeriodProfile } from '#/shared/domain/period/period-profile'
import {
  PERIOD_COMPARE_OFF,
  type Period,
  type PeriodComparison,
} from '#/shared/domain/period/period-vocabulary'

/** Ratings holds the 18 months of reviews Google's own page reaches. */
const RATINGS_LOOK_BACK_MONTHS = 18

export const RATINGS_PERIOD_PROFILE = firstPartyPeriodProfile(RATINGS_LOOK_BACK_MONTHS)

/** `?period=` and `?compare=` under Ratings' defaults (28 days, comparing off). */
export const ratingsSearch = createPeriodSearch(RATINGS_PERIOD_PROFILE)

export type RatingsSearch = PeriodSearch

function searchRecord(search: unknown): Readonly<Record<string, unknown>> {
  return typeof search === 'object' && search !== null
    ? (search as Readonly<Record<string, unknown>>)
    : {}
}

/** What a loader reads: the address as the page will read it (never an unvalidated value). */
export function ratingsSearchOfLocation(
  location: Readonly<{ search: unknown }>,
): RatingsSearch {
  return ratingsSearch.parse(searchRecord(location.search))
}

/**
 * The address an old `?range=` link stands for, or null when the address has no
 * `range`. An old range (30d, 90d, 180d, all) opens the nearest period; one
 * that names nothing readable opens the default. An address that already names
 * a `?period=` keeps it. The page replaces the address once.
 *
 * remove-by: 2027-03-01 — with `legacyRangeToPeriod`.
 */
export function ratingsLegacyRedirect(
  location: Readonly<{ search: unknown }>,
): Readonly<{ period: Period; compare?: PeriodComparison }> | null {
  const raw = searchRecord(location.search)
  if (!('range' in raw)) return null
  const { range, ...rest } = raw
  const mapped = legacyRangeToPeriod(range)
  const withPeriod =
    rest.period === undefined && mapped !== null ? { ...rest, period: mapped } : rest
  const { period, compare } = ratingsSearch.parse(withPeriod)
  return compare === PERIOD_COMPARE_OFF ? { period } : { period, compare }
}
