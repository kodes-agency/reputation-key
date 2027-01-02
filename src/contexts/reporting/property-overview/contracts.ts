// organizationId comes from the authenticated session, never client input.

import { z } from 'zod/v4'

export { timeRangePreset, getPortalAnalyticsDto } from '../portal-results/contracts'
export type { TimeRangePreset } from '../portal-results/contracts'

/** The two windows Overview reads: 28 whole days ending yesterday, and all of it. */
export const overviewRange = z.enum(['28d', 'all'])
export type OverviewRange = z.infer<typeof overviewRange>

// GET dashboard data — query params
export const getDashboardDataDto = z.object({
  propertyId: z.uuid(),
  timeRange: overviewRange.default('28d'),
})

// GET Portals overview results — one Property's Portals, or, with no Property
// named, every Portal of the Organization the caller may read, together. All
// Time is available on a single Portal; this overview compares bounded windows.
export const getPortalResultsOverviewDto = z.object({
  propertyId: z.uuid().optional(),
  timeRange: z
    .enum([
      '7d',
      '28d',
      '30d',
      '60d',
      '90d',
      '91d',
      '175d',
      '180d',
      'all',
      'today',
      'week',
      'month',
      'last-month',
    ])
    .exclude(['all'])
    .default('28d'),
  /** Also read the equal-length window before. */
  compare: z.boolean().default(true),
})
