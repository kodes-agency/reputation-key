import { describe, expect, it, vi } from 'vitest'
import { organizationId, portalId, propertyId } from '#/shared/domain/ids'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import { METRIC_VERSION_IDS } from '../readings/contracts'
import type { MetricPortalMetricEvidence } from './portal-analytics.repository.port.server'
import type { PortalResultsOverviewRepository } from './portal-results-overview-repository.port.server'
import { getPortalResultsOverview } from './get-portal-results-overview.server'

const ORG = organizationId('org-star-mix')
const PROP = propertyId('a0000000-0000-4000-8000-000000000001')
const PORTAL = portalId('b0000000-0000-4000-8000-000000000001')
const NOW = new Date('2026-09-30T12:00:00.000Z')
const COMPUTED_AT = new Date('2026-10-01T00:05:00.000Z')

const ready = (definitionVersionId: string): MetricPortalMetricEvidence => ({
  definitionVersionId,
  state: 'ready',
  verifiedThrough: COMPUTED_AT,
  latestActivity: null,
  computedAt: COMPUTED_AT,
  completeness: 1,
  availabilityReason: null,
  correctionHead: null,
})

async function readWith(compare: boolean) {
  const readWindow = vi.fn<PortalResultsOverviewRepository['readWindow']>(
    async ({ portals }) => ({
      computedAt: COMPUTED_AT,
      cells: [],
      readingGroups: [],
      evidence: portals.map(({ portalId: id }) => ({
        portalId: id,
        evidence: {
          scans: ready(METRIC_VERSION_IDS.qualifiedScanGoal),
          privateRatings: ready(METRIC_VERSION_IDS.portalRatingAnalytics),
          privateFeedback: ready(METRIC_VERSION_IDS.portalFeedbackAnalytics),
          reviewLinkClicks: ready(METRIC_VERSION_IDS.portalDestinationClickAnalytics),
        },
      })),
    }),
  )
  await getPortalResultsOverview({
    results: { readWindow },
    now: () => NOW,
    propertyAccess: async () => null,
  })(
    {
      scope: { organizationId: ORG, propertyId: PROP },
      portals: [{ portalId: PORTAL, propertyId: PROP, groupId: null }],
      properties: [{ propertyId: PROP, timezone: 'UTC' }],
      timeRange: '30d',
      compare,
    },
    buildTestAuthContext({ organizationId: ORG, role: 'AccountAdmin' }),
  )
  return readWindow.mock.calls.map(([call]) => call.withStarMix)
}

describe('getPortalResultsOverview star mix', () => {
  it('asks for no star mix while Compare is off', async () => {
    expect(await readWith(false)).toEqual([false])
  })

  it('asks for the star mix in both windows when Compare is on', async () => {
    expect(await readWith(true)).toEqual([true, true])
  })
})
