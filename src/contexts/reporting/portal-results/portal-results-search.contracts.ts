// The Results tab's address: `?period=` and `?compare=` on the Portal
// workspace. In first paint (a route's `validateSearch` loads eagerly), so it
// imports the shared period address and the pure profile, nothing else.
//
// A key is carried only when the address had it: no `?period=` is the default
// 28 days, no `?compare=` is the Compare switch off. A retired, mistyped or
// mismatched value reads as the default instead of failing the page, and an old
// link with `?compare=previous` (or `month_before`, `last_year`) opens with
// comparing on.
import { createPeriodSearch } from '#/shared/dashboard/period-search'
import { firstPartyPeriodProfile } from '#/shared/domain/period/period-profile'
import {
  PERIOD_COMPARE_OFF,
  isPeriod,
  type Period,
  type PeriodComparison,
} from '#/shared/domain/period/period-vocabulary'

/** Every first-party source opens on the same defaults; only they are read here. */
const RESULTS_PERIOD_ADDRESS = createPeriodSearch(firstPartyPeriodProfile(0))

export type PortalResultsPeriodSearch = Readonly<{
  period?: Period
  compare?: PeriodComparison
}>

function valueAt(search: unknown, key: string): unknown {
  return typeof search === 'object' && search !== null && key in search
    ? (search as Record<string, unknown>)[key]
    : undefined
}

export function portalResultsPeriodSearch(search: unknown): PortalResultsPeriodSearch {
  const rawPeriod = valueAt(search, 'period')
  const parsed = RESULTS_PERIOD_ADDRESS.safeParse({
    period: rawPeriod,
    compare: valueAt(search, 'compare'),
  })
  if (!parsed.success) return {}
  const { period, compare } = parsed.data
  return {
    ...(isPeriod(rawPeriod) ? { period } : {}),
    ...(compare === PERIOD_COMPARE_OFF ? {} : { compare }),
  }
}
