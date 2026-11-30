import { z } from 'zod/v4'
import { PROPERTY_PERFORMANCE_PRESETS } from '#/shared/google-contracts/google-performance-report-contract'
import {
  GOOGLE_PERFORMANCE_COMPARES,
  googlePerformanceCompareFits,
  googlePerformancePeriodSchema,
} from '#/shared/dashboard/google-performance-search'

// The period windows the page's controls show before a report arrives (which
// months to offer, which comparison Google reaches, the dates each covers).
// The server plans the same windows from the same functions.
export {
  LOOK_BACK_MONTHS,
  confirmedLocalYesterday,
  googlePerformanceLookBackStart,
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

export const getPropertyGooglePerformanceInputSchema = z
  .object({
    propertyId: z.uuid(),
    preset: z.enum(PROPERTY_PERFORMANCE_PRESETS),
  })
  .strict()

/**
 * The address has already put a mismatched or unknown value back to its
 * default (`googlePerformanceSearch`), so the server function refuses one
 * rather than guessing again. Whether Google reaches the period is the read's
 * answer (`period_out_of_range`), not the schema's.
 */
export const getPropertyGooglePerformanceV2InputSchema = z
  .object({
    propertyId: z.uuid(),
    period: googlePerformancePeriodSchema,
    compare: z.enum(GOOGLE_PERFORMANCE_COMPARES),
  })
  .strict()
  .refine(({ period, compare }) => googlePerformanceCompareFits(period, compare), {
    message: 'The comparison does not fit the period',
    path: ['compare'],
  })

export type GetPropertyGooglePerformanceV2Input = z.output<
  typeof getPropertyGooglePerformanceV2InputSchema
>

export const renewPropertyGooglePerformanceLeaseInputSchema = z
  .object({
    propertyId: z.uuid(),
    leaseRef: z.string().min(1).max(512),
  })
  .strict()

// TEMPORARY (ADR 0050 history probe). Deleted with the Performance redesign (W1).
// Content-free by construction: counts and flags only, never a metric value,
// total, daily figure or per-metric breakdown (ADR 0050 section 3).

export const probeGooglePerformanceHistoryInputSchema = z
  .object({ propertyId: z.uuid() })
  .strict()

export type GooglePerformanceHistoryWindowOutcome = Readonly<{
  accepted: boolean
  errorCode: string | null
  datesReturned: number
}>

export type GooglePerformanceHistoryMonth = Readonly<{
  /** `YYYY-MM`, Property-local. */
  month: string
  datesReturned: number
  daysInWindow: number
  anyNonZero: boolean
}>

export type GooglePerformanceHistoryProbeResult =
  | Readonly<{
      status: 'ready'
      windowA: GooglePerformanceHistoryWindowOutcome
      windowB: GooglePerformanceHistoryWindowOutcome
      months: readonly GooglePerformanceHistoryMonth[]
      oldestMonthWithAnyNonZero: string | null
      probedAt: string
    }>
  | Readonly<{ status: 'refused'; reason: 'account_admin_required' }>
  | Readonly<{ status: 'unavailable'; reason: string }>
