import { describe, it, expect, vi } from 'vitest'
import {
  getPortalAnalytics as authorizedGetPortalAnalytics,
  type GetPortalAnalyticsDeps,
} from './get-portal-analytics.server'
import { propertyId } from '#/shared/domain/ids'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import type { PortalAnalyticsRepository } from './portal-analytics.repository.port.server'
import {
  ORG,
  PROP,
  PORT,
  RESULTS_NOW,
  createFakePortalMetrics,
  metricEvidence,
  readyEvidence,
  createFakeResponseIntegrity,
  createFakePortalVersions,
  SOFIA_START,
  SOFIA_END,
  SOFIA_PRIOR_START,
  SOFIA_PRIOR_END,
  resultsTabDeps,
  runResultsTab,
} from './portal-analytics.test-fixtures'

describe('getPortalAnalytics (use case)', () => {
  it('composes portal KPI sums into PortalAnalyticsData for a whole month', async () => {
    const metrics = createFakePortalMetrics()
    const result = await runResultsTab(resultsTabDeps({ metrics }))

    // KPIs have correct values from fake data
    expect(result.kpis.scans.value).toBe(100)
    expect(result.kpis.scans.priorValue).toBe(100) // Same fake data for prior
    expect(result.kpis.feedback.value).toBe(20)
    expect(result.kpis.avgRating.value).toBe(4.4) // 22/5 = 4.4
    expect(result.kpis.avgRating.sampleCount).toBe(5)
    expect(result.kpis.avgRating.comparison).toBeNull()
    expect(result.kpis.avgRating.evidence).toMatchObject({
      state: 'ready',
      sampleCount: 5,
    })
    // October, whole days: it ends where yesterday ends, not at the clock.
    expect(result.period).toEqual({
      startAt: SOFIA_START,
      endAt: SOFIA_END,
      timezone: 'Europe/Sofia',
    })
    expect(result.localDays).toEqual({
      start: '2026-10-01',
      end: '2026-10-31',
      compareStart: '2026-09-01',
      compareEnd: '2026-09-30',
    })

    expect(result.engagementFunnel).toEqual({
      qualifiedScans: 100,
      ratings: 5,
      googleOpens: 8,
    })

    // Rating data from metrics port
    expect(result.ratingDistribution).toHaveLength(2)
    expect(result.priorRatingDistribution).toHaveLength(2)
    expect(result.series.buckets.length).toBeGreaterThan(0)
    expect(metrics.calls).toContain('getPortalKpiSums')
    expect(result.responseIntegrity).toEqual({
      accepted: 8,
      filteredAutomatically: 1,
      underReview: 1,
      total: 10,
    })
  })

  it('handles zero metric values gracefully', async () => {
    const metrics = createFakePortalMetrics({
      kpiSums: [
        { metricKey: 'portal.qualified_scan', total: 0, count: 0 },
        { metricKey: 'portal.feedback', total: 0, count: 0 },
        { metricKey: 'portal.rating', total: 0, count: 0 },
        { metricKey: 'portal.review_link_click', total: 0, count: 0 },
      ],
    })
    const result = await runResultsTab(resultsTabDeps({ metrics }))

    expect(result.kpis.scans.value).toBe(0)
    expect(result.kpis.scans.trend).toBeNull() // prior is 0 → null trend
    expect(result.kpis.avgRating.value).toBeNull()
    expect(result.kpis.avgRating.sampleCount).toBe(0)
    expect(result.kpis.avgRating.evidence.state).toBe('insufficient_data')
  })

  it('computes trends when prior period has different values', async () => {
    let callCount = 0
    const metrics = createFakePortalMetrics()
    // Return different values based on call count.
    const dynamicMetrics: PortalAnalyticsRepository & { calls: string[] } = {
      ...metrics,
      async getPortalKpiSums() {
        metrics.calls.push('getPortalKpiSums')
        callCount++
        if (callCount === 1) {
          return [
            { metricKey: 'portal.qualified_scan', total: 200, count: 20 },
            { metricKey: 'portal.feedback', total: 40, count: 10 },
            { metricKey: 'portal.rating', total: 45, count: 10 },
            { metricKey: 'portal.review_link_click', total: 16, count: 6 },
          ]
        }
        return [
          { metricKey: 'portal.qualified_scan', total: 100, count: 10 },
          { metricKey: 'portal.feedback', total: 20, count: 5 },
          { metricKey: 'portal.rating', total: 40, count: 10 },
          { metricKey: 'portal.review_link_click', total: 8, count: 3 },
        ]
      },
    }

    const result = await runResultsTab(resultsTabDeps({ metrics: dynamicMetrics }))

    // Trend: (200-100)/100 * 100 = 100%
    expect(result.kpis.scans.value).toBe(200)
    expect(result.kpis.scans.priorValue).toBe(100)
    expect(result.kpis.scans.trend).toBe(100)

    // Private-rating comparison is an absolute star delta, never a percentage.
    expect(result.kpis.avgRating.value).toBe(4.5)
    expect(result.kpis.avgRating.priorValue).toBe(4)
    expect(result.kpis.avgRating.sampleCount).toBe(10)
    expect(result.kpis.avgRating.priorSampleCount).toBe(10)
    expect(result.kpis.avgRating.comparison).toBe(0.5)
  })

  it('reads the earlier month in the Property-local calendar', async () => {
    const metrics = createFakePortalMetrics()
    const getPortalKpiSums = vi.fn(metrics.getPortalKpiSums)

    await runResultsTab(resultsTabDeps({ metrics: { ...metrics, getPortalKpiSums } }), {
      period: '2026-02',
      compare: 'month_before',
      propertyTimezone: 'America/New_York',
    })

    // February in New York, then January before it: whole local days, half-open.
    expect(getPortalKpiSums).toHaveBeenNthCalledWith(
      1,
      ORG,
      PROP,
      PORT,
      new Date('2026-02-01T05:00:00.000Z'),
      new Date('2026-03-01T05:00:00.000Z'),
    )
    expect(getPortalKpiSums).toHaveBeenNthCalledWith(
      2,
      ORG,
      PROP,
      PORT,
      new Date('2026-01-01T05:00:00.000Z'),
      new Date('2026-02-01T05:00:00.000Z'),
    )
  })

  it('derives one correction-aware engagement funnel from governed rows', async () => {
    const result = await runResultsTab(resultsTabDeps())

    expect(result.engagementFunnel).toEqual({
      qualifiedScans: 100,
      ratings: 5,
      googleOpens: 8,
    })
  })

  it('never turns updating or unavailable governed data into zero', async () => {
    const metrics = createFakePortalMetrics({
      kpiSums: [],
      evidence: {
        ...readyEvidence(),
        scans: {
          ...metricEvidence('scan-version'),
          state: 'updating',
          verifiedThrough: null,
          completeness: 0.5,
          availabilityReason: 'consumer_receipt_pending',
        },
        privateRatings: {
          ...metricEvidence('rating-version'),
          state: 'unavailable',
          verifiedThrough: null,
          completeness: 0,
          availabilityReason: 'invalid_governed_reading',
        },
      },
    })
    const result = await runResultsTab(resultsTabDeps({ metrics }))

    expect(result.kpis.scans.value).toBeNull()
    expect(result.kpis.scans.evidence.state).toBe('updating')
    expect(result.kpis.avgRating.value).toBeNull()
    expect(result.kpis.avgRating.evidence.state).toBe('temporarily_unavailable')
    expect(result.engagementFunnel).toBeNull()
    expect(result.periodView.todaySoFar).toBeNull()
  })
})

describe('getPortalAnalytics: the period and what it is compared with', () => {
  it('reads nothing earlier while the Compare switch is off', async () => {
    const metrics = createFakePortalMetrics()
    const getPortalKpiSums = vi.fn(metrics.getPortalKpiSums)
    const result = await runResultsTab(
      resultsTabDeps({ metrics: { ...metrics, getPortalKpiSums } }),
      { compare: 'off' },
    )

    expect(result.comparePeriod).toBeNull()
    expect(result.localDays).toMatchObject({ compareStart: null, compareEnd: null })
    expect(result.kpis.scans.priorValue).toBeNull()
    expect(result.priorRatingDistribution).toEqual([])
    expect(result.periodView).toMatchObject({ compare: 'off', earlierState: 'off' })
    // The month, and today so far: no earlier window.
    expect(getPortalKpiSums).toHaveBeenCalledTimes(2)
    expect(result.series.buckets.every((week) => week.priorScans === null)).toBe(true)
  })

  it('reads where counting began only from just before the earliest window needed', async () => {
    const metrics = createFakePortalMetrics()
    const getPortalFirstReadingLocalDate = vi.fn(metrics.getPortalFirstReadingLocalDate)
    await runResultsTab(
      resultsTabDeps({ metrics: { ...metrics, getPortalFirstReadingLocalDate } }),
    )
    // October asked for, September compared: from two days before 1 September
    // to the end of October, never the Portal's whole history.
    expect(getPortalFirstReadingLocalDate).toHaveBeenCalledTimes(1)
    expect(getPortalFirstReadingLocalDate).toHaveBeenCalledWith(ORG, PROP, PORT, {
      from: new Date(SOFIA_PRIOR_START.getTime() - 2 * 86_400_000),
      before: SOFIA_END,
    })
  })

  it('reads each window on one snapshot', async () => {
    const metrics = createFakePortalMetrics()
    const getPortalTotals = vi.fn(metrics.getPortalTotals)
    await runResultsTab(resultsTabDeps({ metrics: { ...metrics, getPortalTotals } }))
    expect(getPortalTotals).toHaveBeenCalledTimes(2)
  })

  it('says nothing earlier exists when counting began inside the period', async () => {
    const result = await runResultsTab(
      resultsTabDeps({
        metrics: createFakePortalMetrics({ firstReadingLocalDate: '2026-10-10' }),
      }),
    )

    expect(result.periodView).toMatchObject({
      earlierState: 'none_yet',
      dataStartLocalDate: '2026-10-10',
      earlierDates: { start: '2026-09-01', end: '2026-09-30', dayCount: 30 },
    })
    expect(result.comparePeriod).toBeNull()
    expect(result.kpis.scans.priorValue).toBeNull()
  })

  it('reads the change over the days both periods have when counting began part-way into the earlier one', async () => {
    const metrics = createFakePortalMetrics({ firstReadingLocalDate: '2026-09-18' })
    const getPortalKpiSums = vi.fn(metrics.getPortalKpiSums)
    const result = await runResultsTab(
      resultsTabDeps({ metrics: { ...metrics, getPortalKpiSums } }),
    )

    // The headline stays the whole month and September is read whole; the
    // change is read over 18-30 September against 18-30 October.
    expect(result.periodView.earlierState).toBe('matched')
    expect(result.periodView.matched?.days).toBe(13)
    expect(result.comparePeriod).toEqual({
      startAt: SOFIA_PRIOR_START,
      endAt: SOFIA_PRIOR_END,
    })
    expect(getPortalKpiSums).toHaveBeenCalledWith(
      ORG,
      PROP,
      PORT,
      new Date('2026-10-17T21:00:00.000Z'),
      new Date('2026-10-30T22:00:00.000Z'),
    )
    expect(getPortalKpiSums).toHaveBeenCalledWith(
      ORG,
      PROP,
      PORT,
      new Date('2026-09-17T21:00:00.000Z'),
      SOFIA_START,
    )
    expect(result.periodView.matched?.kpis.scans.value).toBe(100)
  })

  it('offers no last year before a year of records exists', async () => {
    const result = await runResultsTab(
      resultsTabDeps({
        metrics: createFakePortalMetrics({ firstReadingLocalDate: '2026-03-01' }),
      }),
      { period: '28d', compare: 'last_year' },
    )

    expect(result.periodView.earlierState).toBe('unavailable')
    expect(result.comparePeriod).toBeNull()
  })

  it('falls back to the default period when the month asked for is out of reach', async () => {
    const result = await runResultsTab(resultsTabDeps(), { period: '2020-01' })

    expect(result.periodView.period).toBe('28d')
    expect(result.periodView.compare).toBe('off')
    expect(result.localDays).toMatchObject({ start: '2026-10-04', end: '2026-10-31' })
  })

  it('reports today so far on its own line, from midnight to now', async () => {
    const metrics = createFakePortalMetrics()
    const getPortalKpiSums = vi.fn(metrics.getPortalKpiSums)
    const result = await runResultsTab(
      resultsTabDeps({ metrics: { ...metrics, getPortalKpiSums } }),
    )

    expect(getPortalKpiSums).toHaveBeenLastCalledWith(
      ORG,
      PROP,
      PORT,
      SOFIA_END,
      RESULTS_NOW,
    )
    expect(result.periodView.todaySoFar).toEqual({
      scans: 100,
      ratings: 5,
      googleOpens: 8,
      notes: 20,
    })
    expect(result.periodView.throughLocalDate).toBe('2026-10-31')
  })

  it('names the days of a handful of scans in place of a weekly pattern', async () => {
    const metrics = createFakePortalMetrics({
      kpiSums: [
        { metricKey: 'portal.qualified_scan', total: 3, count: 3 },
        { metricKey: 'portal.rating', total: 0, count: 0 },
      ],
    })
    const getPortalWeeklyReadings = vi.fn(
      async (
        ...args: Parameters<PortalAnalyticsRepository['getPortalWeeklyReadings']>
      ) =>
        args[6] === 1
          ? [
              { bucket: 2, metricKey: 'portal.qualified_scan', total: 1, count: 1 },
              { bucket: 8, metricKey: 'portal.qualified_scan', total: 2, count: 2 },
            ]
          : [],
    )
    const result = await runResultsTab(
      resultsTabDeps({ metrics: { ...metrics, getPortalWeeklyReadings } }),
    )

    expect(result.periodView.scanDays).toEqual(['2026-10-03', '2026-10-09'])
  })

  it('draws each day of a short period however few the scans', async () => {
    const metrics = createFakePortalMetrics({
      kpiSums: [{ metricKey: 'portal.qualified_scan', total: 2, count: 2 }],
    })
    const result = await runResultsTab(resultsTabDeps({ metrics }), {
      period: '7d',
      compare: 'off',
    })

    expect(result.periodView.scanDays).toBeNull()
  })

  it('draws the pattern when there are enough scans', async () => {
    const result = await runResultsTab(resultsTabDeps())
    expect(result.periodView.scanDays).toBeNull()
  })
})

describe('getPortalAnalytics authorization', () => {
  const OTHER_PROPERTY = propertyId('a0000000-0000-0000-0000-000000000002')
  const manager = buildTestAuthContext({ organizationId: ORG, role: 'PropertyManager' })
  const october = () => ({
    organizationId: ORG,
    propertyId: PROP,
    portalId: PORT,
    period: '2026-10' as const,
    compare: 'month_before' as const,
    now: RESULTS_NOW,
    propertyTimezone: 'UTC',
  })
  const readsFor = (propertyAccess: GetPortalAnalyticsDeps['propertyAccess']) => {
    const metrics = createFakePortalMetrics()
    const analytics = authorizedGetPortalAnalytics({
      portalMetrics: metrics,

      responseIntegrity: createFakeResponseIntegrity(),
      portalVersions: createFakePortalVersions(),
      propertyAccess,
    })
    return { metrics, analytics }
  }

  it('refuses a manager with no grant on the Property before anything is read', async () => {
    const { metrics, analytics } = readsFor(async () => [OTHER_PROPERTY])

    await expect(analytics(october(), manager)).rejects.toMatchObject({
      _tag: 'DashboardError',
      code: 'forbidden',
    })
    expect(metrics.calls).toEqual([])
  })

  it('serves a manager granted the Property', async () => {
    const { analytics } = readsFor(async () => [PROP])

    const result = await analytics(october(), manager)

    expect(result.kpis.scans.value).toBe(100)
  })
})

it('reads link counts and current Portal labels for the period', async () => {
  const deps = resultsTabDeps()
  const listResultsLinks = vi.fn(async () => ({
    enabled: true,
    rows: [
      { linkId: 'a', label: 'Menu', iconKey: null },
      { linkId: 'b', label: 'Book', iconKey: null },
    ],
  }))
  const getPortalLinkTapCounts = vi.fn(async () => [
    { linkId: 'a', taps: 3 },
    { linkId: 'gone', taps: 2 },
  ])
  const readDeps = {
    ...deps,
    portalMetrics: { ...deps.portalMetrics, getPortalLinkTapCounts },
    portalVersions: { ...deps.portalVersions, listResultsLinks },
  }
  const result = await runResultsTab(readDeps)
  expect(result.linkTaps).toEqual({
    total: 5,
    countedSince: '2026-11-01',
    removedTaps: 2,
    rows: [
      { linkId: 'a', label: 'Menu', iconKey: null, taps: 3 },
      { linkId: 'b', label: 'Book', iconKey: null, taps: 0 },
    ],
  })
  expect(getPortalLinkTapCounts).toHaveBeenLastCalledWith({
    organizationId: ORG,
    propertyId: PROP,
    portalId: PORT,
    startAt: SOFIA_START,
    endAt: SOFIA_END,
  })
})

it('reduces Guest scan counts to a summary', async () => {
  const deps = resultsTabDeps()
  const getPortalScanPatterns = vi.fn(async () => [
    { channel: 'qr' as const, hour: 12, weekday: 5, scans: 30 },
  ])
  const readDeps = {
    ...deps,
    responseIntegrity: { ...deps.responseIntegrity, getPortalScanPatterns },
  }
  expect((await runResultsTab(readDeps)).scanPatterns).toEqual({
    channels: { qr: 30, nfc: 0 },
    busiest: { slots: [{ startHour: 11, endHour: 13 }], weekday: 5 },
  })
  expect(getPortalScanPatterns).toHaveBeenCalledWith({
    organizationId: ORG,
    propertyId: PROP,
    portalId: PORT,
    startAt: SOFIA_START,
    endAt: SOFIA_END,
    timezone: 'Europe/Sofia',
  })
})
