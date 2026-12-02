import { z } from 'zod/v4'
import type { ProviderContentLeaseDto } from '#/shared/domain/provider-content-lease'
import type { PropertyGooglePerformanceResultV2 } from './google-performance-report-contract'

/**
 * Search words: the searches that showed a Property on Google, one month at a
 * time (ADR 0050 §3 and §7, amended 2026-12-01). They are Performance values
 * under the same lease and 15-minute limit as the daily figures; the keyword
 * text appears only in the open page. Matching a keyword against the
 * Property's name or area, and grouping them, is chart composition in the
 * browser, not part of this contract.
 */

/** RepKey's limit: a month older than this is refused. Not a figure Google documents. */
export const GOOGLE_SEARCH_WORDS_LOOK_BACK_MONTHS = 24

const GOOGLE_SEARCH_WORDS_MONTH_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])$/

export const getPropertyGoogleSearchWordsInputSchema = z
  .object({
    propertyId: z.uuid(),
    /** `YYYY-MM`. Omitted: the latest month Google has published. */
    month: z.string().regex(GOOGLE_SEARCH_WORDS_MONTH_PATTERN).optional(),
    /**
     * `false` (the Compare switch is off): the month alone, no read of the month
     * before. Omitted or `true`: the month before is read for comparison.
     */
    compare: z.boolean().optional(),
    /**
     * `YYYY-MM`: the month to read instead of the month before `month`, when
     * the page compares two whole months (ADR 0050 §10, amended 2026-12-02). Ignored
     * without `month`, when it is `month` itself, or when Google does not serve it.
     */
    compareMonth: z.string().regex(GOOGLE_SEARCH_WORDS_MONTH_PATTERN).optional(),
  })
  .strict()

export type GetPropertyGoogleSearchWordsInput = z.infer<
  typeof getPropertyGoogleSearchWordsInputSchema
>

/**
 * One search. `value` is Google's count of people, or null when Google only
 * said "fewer than `threshold`". The comparison pair is the same for the month
 * before; both are null when that month does not list the search, and always
 * when comparing is off.
 */
export type GoogleSearchWordRowV1 = Readonly<{
  keyword: string
  value: number | null
  threshold: number | null
  comparisonValue: number | null
  comparisonThreshold: number | null
}>

/**
 * A search the month before listed and this month did not. They are read with
 * the month before already (no extra Google request) and let the page say which
 * searches went quiet. Empty when comparing is off.
 */
export type GoogleSearchWordComparisonOnlyRowV1 = Readonly<{
  keyword: string
  value: number | null
  threshold: number | null
}>

export type PropertyGoogleSearchWordsReportV1 = Readonly<{
  contractVersion: 1
  sourceLabel: 'Google Business Profile'
  retrievedAt: string
  contentExpiresAt: string
  contentTtlSeconds: number
  authorizationLease: ProviderContentLeaseDto
  /** `YYYY-MM`, the month the rows describe. */
  month: string
  /** `YYYY-MM`, the month before `month`; null when comparing is off. */
  comparisonMonth: string | null
  /**
   * `off`: comparing is off, so the month before was not read and the page says
   * nothing about it. `available`: the comparison month was read. `no_figures`: Google listed
   * nothing for it. `partial`: the comparison month's list was cut at the page
   * cap, so a search missing from it may still have been listed. `unavailable`:
   * the read failed; the page says so and does not estimate.
   */
  comparison: 'available' | 'partial' | 'no_figures' | 'unavailable' | 'off'
  /** True when the month's list was cut at the page cap: RepKey read two pages, the first 200 searches Google sent. */
  truncated: boolean
  /** Counts first, largest first; "fewer than" entries last. */
  rows: readonly GoogleSearchWordRowV1[]
  /** Searches only the comparison month listed, counts first. */
  comparisonOnlyRows: readonly GoogleSearchWordComparisonOnlyRowV1[]
}>

export type PropertyGoogleSearchWordsResultV1 =
  | Readonly<{ status: 'ready'; data: PropertyGoogleSearchWordsReportV1 }>
  | Exclude<PropertyGooglePerformanceResultV2, { status: 'ready' }>
  | Readonly<{
      status: 'unavailable'
      /** The month asked for is in the future, in progress, or older than Google serves. */
      reason: 'month_out_of_range'
      action: null
    }>
