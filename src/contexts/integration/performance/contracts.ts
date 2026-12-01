import { z } from 'zod/v4'
import {
  GOOGLE_PERFORMANCE_COMPARES,
  GOOGLE_PERFORMANCE_COMPARE_OFF,
  googlePerformanceCompareFits,
  googlePerformancePeriodSchema,
} from '#/shared/dashboard/google-performance-search'

// The period windows the page's controls show before a report arrives (which
// months to offer, which comparison Google reaches, the dates each covers).
// The server plans the same windows from the same functions.
export {
  LOOK_BACK_MONTHS,
  confirmedLocalYesterday,
  googlePerformanceMonths,
  googlePerformanceWindowDates,
  planGooglePerformancePeriod,
} from '../domain/google-performance-period'
export type {
  GooglePerformancePeriodOutcome,
  GooglePerformancePeriodPlan,
  LocalDateWindow,
} from '../domain/google-performance-period'
// For the report fixtures that tests and stories share, so their changes follow
// the server's rule. The page itself never works a change out: it draws and
// words the ones the report carries.
export {
  googlePerformanceComparisonStatus,
  googlePerformanceMetricFigures,
  googlePerformanceReturnedDays,
} from '../domain/google-performance-change'

/**
 * The address has already put a mismatched or unknown value back to its
 * default (`googlePerformanceSearch`; `off` is the default comparison choice),
 * so the server function refuses one rather than guessing again. Whether Google reaches the period is the read's
 * answer (`period_out_of_range`), not the schema's.
 */
export const getPropertyGooglePerformanceInputSchema = z
  .object({
    propertyId: z.uuid(),
    period: googlePerformancePeriodSchema,
    compare: z.enum([...GOOGLE_PERFORMANCE_COMPARES, GOOGLE_PERFORMANCE_COMPARE_OFF]),
  })
  .strict()
  .refine(
    ({ period, compare }) =>
      compare === GOOGLE_PERFORMANCE_COMPARE_OFF ||
      googlePerformanceCompareFits(period, compare),
    {
      message: 'The comparison does not fit the period',
      path: ['compare'],
    },
  )

export type GetPropertyGooglePerformanceInput = z.output<
  typeof getPropertyGooglePerformanceInputSchema
>

export const renewPropertyGooglePerformanceLeaseInputSchema = z
  .object({
    propertyId: z.uuid(),
    leaseRef: z.string().min(1).max(512),
  })
  .strict()
