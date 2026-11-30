// The address of a page that reads one period: `?period=` and `?compare=`. It
// is in first paint (a route's `validateSearch` loads eagerly), so it imports
// zod and the pure vocabulary and nothing else.
import { z } from 'zod/v4'
import {
  defaultCompareOf,
  type PeriodProfile,
} from '#/shared/domain/period/period-profile'
import {
  PERIOD_COMPARES,
  isPeriod,
  periodCompareFits,
  type Period,
  type PeriodCompare,
} from '#/shared/domain/period/period-vocabulary'

/** A preset or a `YYYY-MM` month; the source says whether it reaches it. */
export const periodSchema = z.custom<Period>(isPeriod)

export type PeriodSearch = Readonly<{ period: Period; compare: PeriodCompare }>

/**
 * `?period=` and `?compare=` under a profile's defaults. A hand-edited, retired
 * or mismatched value loads the page at its default rather than throwing a
 * search-validation error: an unreadable period opens the profile's default, and
 * a comparison the period does not offer becomes that period's default.
 * `?range=` is not read here; `legacyRangeToPeriod` maps it where a page still
 * has old links.
 */
export function createPeriodSearch(
  profile: Pick<PeriodProfile, 'defaultPeriod' | 'defaultCompare'>,
) {
  return z
    .object({
      period: periodSchema.catch(profile.defaultPeriod).default(profile.defaultPeriod),
      compare: z.enum(PERIOD_COMPARES).optional().catch(undefined),
    })
    .transform(({ period, compare }): PeriodSearch => ({
      period,
      compare:
        compare !== undefined && periodCompareFits(period, compare)
          ? compare
          : defaultCompareOf(period, profile.defaultCompare),
    }))
}
