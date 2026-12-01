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
  PERIOD_COMPARE_OFF,
  isPeriod,
  periodCompareFits,
  type Period,
  type PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'

/** A preset or a `YYYY-MM` month; the source says whether it reaches it. */
export const periodSchema = z.custom<Period>(isPeriod)

export type PeriodSearch = Readonly<{ period: Period; compare: PeriodCompareChoice }>

/**
 * `?period=` and `?compare=` under a profile's defaults. Comparing is a switch,
 * off by default (owner decision, 2026-12-01): an absent, `off` or unreadable
 * `?compare=` is off, and a comparison (`previous`, `month_before`, `last_year`,
 * as old links carry) opens with comparing on. A hand-edited, retired or
 * mismatched value loads the page at its default rather than throwing a
 * search-validation error: an unreadable period opens the profile's default, and
 * a comparison the period does not offer becomes that period's default, still on.
 * `?range=` is not read here; `legacyRangeToPeriod` maps it where a page still
 * has old links.
 */
export function createPeriodSearch(
  profile: Pick<PeriodProfile, 'defaultPeriod' | 'defaultCompare'>,
) {
  return z
    .object({
      period: periodSchema.catch(profile.defaultPeriod).default(profile.defaultPeriod),
      compare: z
        .enum([...PERIOD_COMPARES, PERIOD_COMPARE_OFF])
        .optional()
        .catch(undefined),
    })
    .transform(({ period, compare }): PeriodSearch => ({
      period,
      compare:
        compare === undefined || compare === PERIOD_COMPARE_OFF
          ? PERIOD_COMPARE_OFF
          : periodCompareFits(period, compare)
            ? compare
            : defaultCompareOf(period, profile.defaultCompare),
    }))
}
