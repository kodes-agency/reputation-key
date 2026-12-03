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
  canonicalCompare,
  isPeriod,
  isPeriodMonth,
  periodCompareFits,
  type Period,
  type PeriodCompareChoice,
  type PeriodComparison,
  type PeriodMonth,
} from '#/shared/domain/period/period-vocabulary'

/** A preset or a `YYYY-MM` month; the source says whether it reaches it. */
export const periodSchema = z.custom<Period>(isPeriod)

/** What `?compare=` may carry: one of the three words, a month, or `off`. */
export const periodCompareChoiceSchema = z.union([
  z.enum([...PERIOD_COMPARES, PERIOD_COMPARE_OFF]),
  z.custom<PeriodMonth>(isPeriodMonth),
])

export type PeriodSearch = Readonly<{ period: Period; compare: PeriodCompareChoice }>

/**
 * `?period=` and `?compare=` under a profile's defaults. Comparing is a switch,
 * off by default (owner decision, 2026-12-01): an absent, `off` or unreadable
 * `?compare=` is off, and a comparison (`previous`, `month_before`, `last_year`,
 * as old links carry, or a month `YYYY-MM`) opens with comparing on. A
 * hand-edited, retired or mismatched value loads the page at its default rather
 * than throwing a search-validation error: an unreadable period opens the
 * profile's default, and a comparison the period does not offer (a month for a
 * preset, the period itself) becomes that period's default, still on. The month
 * before the period is written `month_before`. Whether a month lies inside the
 * source's look-back is the planner's answer, not the address's.
 * `?range=` is not read here; `legacyRangeToPeriod` maps it where a page still
 * has old links (see `legacy-range.ts`). The three comparison
 * words are today's vocabulary as well as the old links', so reading them
 * stays.
 *
 * remove-by: 2027-03-01 — the `?range=` mapping, with `legacyRangeToPeriod`.
 */
export function createPeriodSearch(
  profile: Pick<PeriodProfile, 'defaultPeriod' | 'defaultCompare'>,
) {
  return z
    .object({
      period: periodSchema.catch(profile.defaultPeriod).default(profile.defaultPeriod),
      compare: periodCompareChoiceSchema.optional().catch(undefined),
    })
    .transform(({ period, compare }): PeriodSearch => {
      if (compare === undefined || compare === PERIOD_COMPARE_OFF) {
        return { period, compare: PERIOD_COMPARE_OFF }
      }
      const comparison: PeriodComparison = compare
      return {
        period,
        compare: periodCompareFits(period, comparison)
          ? canonicalCompare(period, comparison)
          : defaultCompareOf(period, profile.defaultCompare),
      }
    })
}
