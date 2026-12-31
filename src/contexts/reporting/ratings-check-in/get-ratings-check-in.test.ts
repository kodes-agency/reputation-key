import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId, userId } from '#/shared/domain/ids'
import { createScopedAuthContext } from '#/shared/testing/scoped-auth-context'
import { inboxError } from '#/contexts/reputation/domain/inbox-errors'
import { getRatingsCheckIn } from './get-ratings-check-in.server'

const ORG = organizationId('00000000-0000-4000-8000-0000000000e1')
const PROPERTY = propertyId('00000000-0000-4000-8000-0000000000e2')

const reader = createScopedAuthContext({
  organizationId: ORG,
  userId: userId('reader-1'),
  permissions: [
    ['dashboard.read', 'organization'],
    ['dashboard.fleet_read', 'organization'],
    ['reply.manage', 'organization'],
    ['goal.read', 'organization'],
  ],
})
const readerWithoutReplies = createScopedAuthContext({
  organizationId: ORG,
  userId: userId('reader-2'),
  permissions: [
    ['dashboard.read', 'organization'],
    ['dashboard.fleet_read', 'organization'],
  ],
})

/** Wednesday 2026-12-02, 10:00 in Sofia: yesterday is Dec 1. */
const NOW = new Date('2026-12-02T08:00:00Z')

const analytics = (overrides: Partial<Record<string, number | null>> = {}) => ({
  targetKind: 'google_review_response' as const,
  measuredCycleCount: 6,
  activeCount: 0,
  currentOverdueCount: 0,
  respondedOnTimeCount: 5,
  respondedLateCount: 1,
  reopenCount: 0,
  historicalOnboardingExcludedCount: 0,
  legacyUnknownExcludedCount: 0,
  averageTimeToResponseMinutes: 120,
  latestTargetMinutes: 2880,
  ...overrides,
})

function build(
  overrides: Readonly<{
    stars?: ReadonlyArray<{
      date: string
      stars: number
      count: number
      written?: number
    }>
    analytics?: ReturnType<typeof analytics>
    analyticsError?: unknown
    unavailable?: boolean
    countryCode?: string | null
    firstReviewLocalDate?: string | null
    grants?: readonly (typeof PROPERTY)[]
  }> = {},
) {
  const getStarCountsByDay = vi.fn(async () =>
    (overrides.stars ?? []).map((row) => ({ written: 0, ...row })),
  )
  const queryGoalMetric = vi.fn(async () => ({
    state: overrides.unavailable ? ('unavailable' as const) : ('updating' as const),
    sampleCount: 6,
    exactValue: 6,
  }))
  const getFirstReviewLocalDate = vi.fn(async () =>
    overrides.firstReviewLocalDate === undefined
      ? '2025-01-15'
      : overrides.firstReviewLocalDate,
  )
  const getReplyFigures = vi.fn(async () => ({
    totalReviews: 8,
    repliedCount: 6,
    medianReplyHours: 5.5,
    medianTimedCount: 6,
  }))
  const getShownNumberChanges = vi.fn(async () => [
    { at: new Date('2026-10-20T08:00:00Z'), averageRating: 4.3, reviewCount: 205 },
    { at: new Date('2026-11-12T09:00:00Z'), averageRating: 4.4, reviewCount: 212 },
  ])
  const getGoogleReviewTargetAnalytics = vi.fn(async () => {
    if (overrides.analyticsError) throw overrides.analyticsError
    return overrides.analytics ?? analytics()
  })
  const warn = vi.fn()
  const read = getRatingsCheckIn({
    logger: { warn },
    queryGoalMetric,
    serving: { getStarCountsByDay, getReplyFigures, getFirstReviewLocalDate },
    shownNumbers: { getShownNumberChanges },
    inbox: { getGoogleReviewTargetAnalytics },
    facts: async () => ({
      timezone: 'Europe/Sofia',
      countryCode: overrides.countryCode ?? 'BG',
    }),
    propertyAccess: async () => overrides.grants ?? null,
    clock: () => NOW,
  })
  return {
    read,
    warn,
    queryGoalMetric,
    getStarCountsByDay,
    getReplyFigures,
    getShownNumberChanges,
    getGoogleReviewTargetAnalytics,
  }
}

const ask = (
  period: '28d' | '7d' | '2026-08' | '2026-11' | '2027-01' = '28d',
  compare:
    | 'off'
    | 'previous'
    | 'month_before'
    | 'last_year'
    | `${number}-${number}` = 'off',
) => ({
  organizationId: ORG,
  propertyId: PROPERTY,
  period,
  compare,
  goalReadEnabled: true,
})

describe('getRatingsCheckIn', () => {
  it('keeps written reviews inside the selection and private ratings in the current local month', async () => {
    const { read, queryGoalMetric } = build({
      stars: [
        { date: '2026-11-10', stars: 4, count: 7, written: 3 },
        { date: '2026-12-01', stars: 2, count: 2, written: 2 },
      ],
    })
    const result = await read(ask('2026-11', 'month_before'), reader)
    expect(result).toMatchObject({
      status: 'ready',
      report: { written: 3, privateRatings: 6 },
    })
    expect(queryGoalMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        propertyId: PROPERTY,
        organizationId: ORG,
        subject: { kind: 'property', propertyId: PROPERTY },
        periodStart: new Date('2026-11-30T22:00:00Z'),
        periodEnd: NOW,
      }),
    )
  })

  it('keeps the Google report but skips private figures when Goals is off', async () => {
    const { read, queryGoalMetric } = build({})
    const result = await read({ ...ask(), goalReadEnabled: false }, reader)
    expect(result).toHaveProperty('report')
    expect(result).not.toHaveProperty('report.privateRatings')
    expect(queryGoalMetric).not.toHaveBeenCalled()
  })

  it('uses the goal grant for the requested property even with organization-wide dashboard access', async () => {
    const scoped = createScopedAuthContext({
      organizationId: ORG,
      userId: userId('scoped-reader'),
      permissions: [
        ['dashboard.read', 'organization'],
        ['dashboard.fleet_read', 'organization'],
        ['goal.read', 'assigned-properties'],
      ],
    })
    const denied = build({ grants: [propertyId('00000000-0000-4000-8000-0000000000e3')] })
    const result = await denied.read(ask(), scoped)
    expect(result.status).toBe('ready')
    expect(result).not.toHaveProperty('report.privateRatings')
    expect(denied.queryGoalMetric).not.toHaveBeenCalled()

    const granted = build({ grants: [PROPERTY] })
    expect(await granted.read(ask(), scoped)).toMatchObject({
      report: { privateRatings: 6 },
    })
    expect(granted.queryGoalMetric).toHaveBeenCalledOnce()
  })

  it('still shows Google ratings when the optional private count cannot be read', async () => {
    const { read, queryGoalMetric } = build({
      stars: [{ date: '2026-11-20', stars: 4, count: 3, written: 3 }],
    })
    queryGoalMetric.mockRejectedValueOnce(new Error('unavailable'))
    expect(await read(ask('2026-11', 'month_before'), reader)).toMatchObject({
      status: 'ready',
      report: { written: 3, privateRatings: null },
    })
  })

  it('passes the original private rating failure to the structured warning logger', async () => {
    const { read, queryGoalMetric, warn } = build()
    const failure = new Error('metric unavailable')
    queryGoalMetric.mockRejectedValueOnce(failure)

    await read(ask(), reader)

    expect(warn).toHaveBeenCalledOnce()
    const fields = warn.mock.calls[0]?.[0]
    expect(fields?.err ?? fields?.error).toBe(failure)
  })

  it('never sends a quarantined or unavailable figure and skips the private read without access', async () => {
    const { read, queryGoalMetric } = build({ unavailable: true })
    expect(await read(ask(), reader)).toMatchObject({ report: { privateRatings: null } })
    const restricted = await read(ask(), readerWithoutReplies)
    expect(queryGoalMetric).toHaveBeenCalledTimes(1)
    expect(restricted).not.toHaveProperty('report.privateRatings')
  })
  it('ends the window yesterday and names today so far as its own line', async () => {
    const { read } = build({
      stars: [
        { date: '2026-12-02', stars: 1, count: 1 },
        { date: '2026-11-20', stars: 5, count: 2 },
      ],
    })
    const result = await read(ask(), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.period.current).toEqual({
      startLocalDate: '2026-11-04',
      endLocalDate: '2026-12-01',
      dayCount: 28,
    })
    expect(result.report.period.throughLocalDate).toBe('2026-12-01')
    expect(result.report.today.localDate).toBe('2026-12-02')
  })

  it('asks for one window and no comparison while the switch is off', async () => {
    const { read, getStarCountsByDay, getReplyFigures } = build()
    const result = await read(ask('28d', 'off'), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.period.comparison).toBeNull()
    expect(result.report.stars.comparison).toBeNull()
    // the window and today are one read
    expect(getStarCountsByDay).toHaveBeenCalledTimes(1)
    expect(getReplyFigures).toHaveBeenCalledTimes(1)
    expect(result.report.shown.comparison).toEqual({ status: 'off' })
  })

  it('reads the earlier window too when comparing', async () => {
    const { read, getStarCountsByDay, getReplyFigures } = build()
    const result = await read(ask('28d', 'previous'), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.period.comparison).toEqual({
      startLocalDate: '2026-10-07',
      endLocalDate: '2026-11-03',
      dayCount: 28,
    })
    // the window, the earlier window and today are one read, cut by local day
    expect(getStarCountsByDay).toHaveBeenCalledTimes(1)
    expect(getReplyFigures).toHaveBeenCalledTimes(2)
    expect(result.report.replies).toMatchObject({
      status: 'ready',
      comparison: { reviews: 8 },
    })
    expect(result.report.shown.comparison).toMatchObject({
      status: 'ready',
      point: { rating: 4.3 },
    })
  })

  it('reads a month against a later month in the same one star read, at the cost of one reply read more', async () => {
    const { read, getStarCountsByDay, getReplyFigures } = build()
    const result = await read(ask('2026-08', '2026-11'), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.period).toMatchObject({
      compare: '2026-11',
      comparisonKind: 'month',
      current: { startLocalDate: '2026-08-01', endLocalDate: '2026-08-31', dayCount: 31 },
      comparison: {
        startLocalDate: '2026-11-01',
        endLocalDate: '2026-11-30',
        dayCount: 30,
      },
    })
    expect(getStarCountsByDay).toHaveBeenCalledTimes(1)
    const [, , from, to] = getStarCountsByDay.mock.calls[0] as unknown as [
      string,
      string,
      Date,
      Date,
    ]
    // The read starts at the earlier of the two windows and runs to the end of today.
    expect(from.toISOString()).toBe('2026-07-31T21:00:00.000Z')
    expect(to.toISOString()).toBe('2026-12-02T22:00:00.000Z')
    expect(getReplyFigures).toHaveBeenCalledTimes(2)
  })

  it('leaves reply figures out for a reader who may not reply', async () => {
    const { read, getReplyFigures, getGoogleReviewTargetAnalytics } = build()
    const result = await read(ask(), readerWithoutReplies)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.replies).toEqual({ status: 'hidden' })
    expect(getReplyFigures).not.toHaveBeenCalled()
    expect(getGoogleReviewTargetAnalytics).not.toHaveBeenCalled()
  })

  it('reports the reply target result and the target it was measured against', async () => {
    const { read, getGoogleReviewTargetAnalytics } = build()
    const result = await read(ask(), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.replies).toMatchObject({
      status: 'ready',
      targetMinutes: 2880,
      current: {
        reviews: 8,
        replied: 6,
        medianReplyHours: 5.5,
        timedReplies: 6,
        onTime: { status: 'measured', onTime: 5, late: 1 },
      },
    })
    const call = getGoogleReviewTargetAnalytics.mock.calls[0] as unknown as [
      { propertyId: string; window: { from: Date; to: Date } },
    ]
    expect(call[0].window.from.toISOString()).toBe('2026-11-03T22:00:00.000Z')
    expect(call[0].window.to.toISOString()).toBe('2026-12-01T22:00:00.000Z')
  })

  it('says not measured when no reply target was measured for the days', async () => {
    const { read } = build({ analytics: analytics({ measuredCycleCount: 0 }) })
    const result = await read(ask(), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.replies).toMatchObject({
      current: { onTime: { status: 'not_measured' } },
    })
  })

  it('says unavailable when the reader may not see reply targets, and rethrows anything else', async () => {
    const forbidden = build({ analyticsError: inboxError('forbidden', 'no') })
    const result = await forbidden.read(ask(), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.replies).toMatchObject({
      current: { onTime: { status: 'unavailable' } },
    })

    const broken = build({ analyticsError: new Error('database down') })
    await expect(broken.read(ask(), reader)).rejects.toThrow('database down')
  })

  it('answers out_of_range, with the day the figures run to, for a month that has not started', async () => {
    const { read } = build()
    await expect(read(ask('2027-01'), reader)).resolves.toEqual({
      status: 'out_of_range',
      throughLocalDate: '2026-12-01',
      dataStartLocalDate: '2025-01-15',
    })
  })

  it('reads the stars once over the earliest window to today and cuts them by day', async () => {
    const { read, getStarCountsByDay } = build({
      stars: [
        { date: '2026-12-02', stars: 1, count: 1 },
        { date: '2026-11-20', stars: 5, count: 2 },
        { date: '2026-10-10', stars: 4, count: 3 },
      ],
    })
    const result = await read(ask('28d', 'previous'), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    const call = getStarCountsByDay.mock.calls[0] as unknown as [
      string,
      string,
      Date,
      Date,
    ]
    expect(call[2].toISOString()).toBe('2026-10-06T21:00:00.000Z')
    expect(call[3].toISOString()).toBe('2026-12-02T22:00:00.000Z')
    expect(result.report.stars).toEqual({
      current: [0, 0, 0, 0, 2],
      comparison: [0, 0, 0, 3, 0],
    })
    expect(result.report.today.stars).toEqual([1])
    expect(result.report.comparisonBars?.map((bar) => bar.startLocalDate)).toEqual([
      '2026-10-07',
      '2026-10-14',
      '2026-10-21',
      '2026-10-28',
    ])
    expect(result.report.comparisonBars?.[0]?.stars).toEqual([0, 0, 0, 3, 0])
  })

  it('carries the first review day, and has no earlier bars, while comparing is off', async () => {
    const { read } = build({ firstReviewLocalDate: '2026-09-01' })
    const result = await read(ask(), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.dataStartLocalDate).toBe('2026-09-01')
    expect(result.report.comparisonBars).toBeNull()
  })

  it('offers no earlier period when the Property has too little history for it', async () => {
    const { read } = build({ firstReviewLocalDate: '2026-09-01' })
    const result = await read(ask('28d', 'last_year'), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.period.comparisonKind).toBe('none')
    expect(result.report.period.comparison).toBeNull()
    expect(result.report.comparisonBars).toBeNull()
  })

  it('starts calendar weeks on Sunday for a US Property', async () => {
    const { read } = build({ countryCode: 'US' })
    const result = await read(ask('2026-11'), reader)
    if (result.status !== 'ready') throw new Error('expected a report')
    expect(result.report.weekStartsOn).toBe(0)
    expect(result.report.bars[0]).toMatchObject({
      startLocalDate: '2026-11-01',
      endLocalDate: '2026-11-07',
      unit: 'week',
    })
  })

  it('refuses a reader who is not scoped to the Property', async () => {
    const { read } = build()
    const outsider = createScopedAuthContext({
      organizationId: ORG,
      userId: userId('outsider'),
      permissions: [['dashboard.read', 'assigned-properties']],
    })
    await expect(read(ask(), outsider)).rejects.toMatchObject({
      _tag: 'DashboardError',
      code: 'forbidden',
    })
  })
})
