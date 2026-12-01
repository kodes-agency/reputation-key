import { describe, expect, it } from 'vitest'
import { METRIC_VERSION_IDS } from '../readings/contracts'
import type {
  MetricPortalMetricEvidence,
  MetricPortalMetricEvidenceSet,
  PortalMetricSumRow,
} from './portal-analytics.repository.port.server'
import { portalPeriodKpis, type PortalPeriodReading } from './portal-period-kpis.server'

const AT = new Date('2026-11-10T00:00:00Z')

const evidence = (versionId: string): MetricPortalMetricEvidence => ({
  definitionVersionId: versionId,
  state: 'ready',
  verifiedThrough: AT,
  latestActivity: null,
  computedAt: AT,
  completeness: 1,
  availabilityReason: null,
  correctionHead: null,
})

const ready: MetricPortalMetricEvidenceSet = {
  scans: evidence(METRIC_VERSION_IDS.qualifiedScanGoal),
  privateRatings: evidence(METRIC_VERSION_IDS.portalRatingAnalytics),
  privateFeedback: evidence(METRIC_VERSION_IDS.portalFeedbackAnalytics),
  reviewLinkClicks: evidence(METRIC_VERSION_IDS.portalDestinationClickAnalytics),
}

const reading = (sums: readonly PortalMetricSumRow[]): PortalPeriodReading => ({
  startDate: new Date('2026-10-01T00:00:00Z'),
  sums,
  evidence: ready,
})

const star = (stars: number, count: number): PortalMetricSumRow => ({
  metricKey: `portal.rating.star.${stars}`,
  total: stars * count,
  count,
})

const since = new Date('2026-01-01T00:00:00Z')

describe('the star mix on the average', () => {
  it('gives the mix of each window when the stars add up to the ratings counted', () => {
    const { kpis } = portalPeriodKpis(
      reading([
        { metricKey: 'portal.rating', total: 22, count: 5 },
        star(4, 3),
        star(5, 2),
      ]),
      reading([{ metricKey: 'portal.rating', total: 16, count: 4 }, star(4, 4)]),
      since,
    )

    expect(kpis.avgRating.ratingMix).toEqual([0, 0, 0, 3, 2])
    expect(kpis.avgRating.priorRatingMix).toEqual([0, 0, 0, 4, 0])
  })

  it('gives no mix that does not add up, and none without a comparison', () => {
    const { kpis } = portalPeriodKpis(
      reading([{ metricKey: 'portal.rating', total: 22, count: 5 }, star(4, 3)]),
      null,
      since,
    )

    expect(kpis.avgRating).not.toHaveProperty('ratingMix')
    expect(kpis.avgRating).not.toHaveProperty('priorRatingMix')
  })
})
