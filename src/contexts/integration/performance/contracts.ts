import { z } from 'zod/v4'
import { PROPERTY_PERFORMANCE_PRESETS } from '#/shared/google-contracts/google-performance-report-contract'

export const getPropertyGooglePerformanceInputSchema = z
  .object({
    propertyId: z.uuid(),
    preset: z.enum(PROPERTY_PERFORMANCE_PRESETS),
  })
  .strict()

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
