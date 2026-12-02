import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  googleConnectionId,
  organizationId,
  propertyId,
  userId,
} from '#/shared/domain/ids'
import { addLocalDays, daysBetween } from '#/shared/domain/local-days'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type { PropertyGooglePerformanceResultV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { createGoogleCallError } from '../domain/google-call-error'
import type { GooglePerformanceSourceReport } from '../provider/contracts'
import {
  createGetPropertyGooglePerformance,
  type GooglePerformanceAuthorizationSnapshot,
} from './get-property-google-performance.server'

const ACTOR: AuthContext = Object.freeze({
  userId: userId('user-1'),
  organizationId: organizationId('org-1'),
  role: 'AccountAdmin',
  effectivePermissions: new Set(['property.read', 'integration.manage'] as const),
  scopeByPermission: new Map(),
})
const PROPERTY_ID = propertyId('11111111-1111-4111-8111-111111111111')
const CONNECTION_ID = googleConnectionId('22222222-2222-4222-8222-222222222222')
/** 10:00 in New York: confirmed local yesterday is 29 November. */
const NOW = new Date('2026-11-30T15:00:00.000Z')
const LEASE = Object.freeze({
  leaseRef: `l1.${'a'.repeat(43)}.v1.${'b'.repeat(43)}`,
  expiresAt: '2026-11-30T15:00:30.000Z',
  ttlSeconds: 30,
  renewAfterMs: 10_000,
})
const CURRENT_28 = { startLocalDate: '2026-11-02', endLocalDate: '2026-11-29' }
const LAST_YEAR_28 = { startLocalDate: '2025-11-03', endLocalDate: '2025-11-30' }

function snapshot(
  overrides: Partial<GooglePerformanceAuthorizationSnapshot> = {},
): GooglePerformanceAuthorizationSnapshot {
  return Object.freeze({
    organizationId: ACTOR.organizationId,
    propertyId: PROPERTY_ID,
    connectionId: CONNECTION_ID,
    locationId: 'location-1',
    timezone: 'America/New_York',
    sourceEpoch: 2,
    profileVersion: 3,
    connectionLifecycleVersion: 4,
    connectionAccessVersion: 5,
    credentialGeneration: 6,
    authorizationVector: Object.freeze({
      policyVersion: 'beta-local-2',
      credentialGeneration: 6,
    }),
    authorizationVectorSha256: 'a'.repeat(64),
    authorizationFenceSha256: 'f'.repeat(64),
    principalHmacKeyVersion: 'v1',
    principalHmac: 'c'.repeat(43),
    ...overrides,
  })
}

type Deps = Parameters<typeof createGetPropertyGooglePerformance>[0]
type FetchInput = Parameters<Deps['fetchReport']>[0]

/** Google's answer for the asked dates: three calls a day before 2026, four after. */
function answer(input: FetchInput): GooglePerformanceSourceReport {
  const dates = Array.from(
    { length: daysBetween(input.startLocalDate, input.endLocalDate) + 1 },
    (_, offset) => addLocalDays(input.startLocalDate, offset),
  )
  return {
    requestedRange: {
      startLocalDate: input.startLocalDate,
      endLocalDate: input.endLocalDate,
    },
    series: [
      {
        metric: 'CALL_CLICKS',
        points: dates.map((localDate) => ({
          localDate,
          value: localDate < '2026-11-02' ? 3 : 4,
        })),
      },
    ],
  }
}

const isLastYear = (input: FetchInput): boolean => input.startLocalDate < '2026-01-01'

function setup(
  input: Readonly<{
    authorize?: ReturnType<typeof vi.fn<Deps['authorize']>>
    fetchReport?: Deps['fetchReport']
    issueLease?: ReturnType<typeof vi.fn<Deps['issueLease']>>
    /** Monotonic readings in order; the last one repeats. */
    readings?: readonly number[]
    current?: GooglePerformanceAuthorizationSnapshot
  }> = {},
) {
  const current = input.current ?? snapshot()
  const authorize =
    input.authorize ??
    vi
      .fn<Deps['authorize']>()
      .mockResolvedValueOnce({ ok: true, snapshot: current, accessToken: 'access-token' })
      .mockResolvedValueOnce({ ok: true, snapshot: current, accessToken: null })
  const fetchReport = vi.fn<Deps['fetchReport']>(
    input.fetchReport ?? (async (request) => answer(request)),
  )
  const issueLease =
    input.issueLease ??
    vi.fn<Deps['issueLease']>(async () => ({ ok: true, lease: LEASE }))
  const readings = input.readings ?? [0]
  let reading = 0
  const getPerformance = createGetPropertyGooglePerformance({
    authorize,
    fetchReport,
    issueLease,
    clock: () => NOW,
    monotonicNowMs: () => readings[Math.min(reading++, readings.length - 1)]!,
  })
  const read = (
    period: GooglePerformancePeriod,
    compare: GooglePerformanceCompareChoice,
  ) => getPerformance({ propertyId: PROPERTY_ID, period, compare, actor: ACTOR })
  return { read, authorize, fetchReport, issueLease, current }
}

function ready(result: PropertyGooglePerformanceResultV2) {
  if (result.status !== 'ready') throw new Error(`expected ready, got ${result.status}`)
  return result.data
}

const calls = (result: PropertyGooglePerformanceResultV2) =>
  ready(result).metrics.find((metric) => metric.key === 'calls')

/** Waits for the abort and throws its reason, as the provider adapter does. */
async function untilAborted(input: FetchInput): Promise<never> {
  const signal = input.signal!
  await new Promise<void>((resolve) =>
    signal.addEventListener('abort', () => resolve(), { once: true }),
  )
  throw signal.reason
}

describe('getPropertyGooglePerformance', () => {
  it.each([
    ['28d', '2026-11-02', '2026-11-29'],
    ['2026-10', '2026-10-01', '2026-10-31'],
  ] as const)(
    'reads %s with comparing off as one request for the current window only',
    async (period, startLocalDate, endLocalDate) => {
      const { read, fetchReport, current } = setup()

      const result = await read(period, 'off')

      expect(fetchReport).toHaveBeenCalledTimes(1)
      expect(fetchReport).toHaveBeenCalledWith(
        expect.objectContaining({ startLocalDate, endLocalDate }),
        ACTOR,
        current,
        'access-token',
      )
      const report = ready(result)
      expect(report.period.compare).toBe('off')
      expect(report.period.comparison).toBeNull()
      expect(report.comparison).toEqual({
        kind: 'off',
        status: 'off',
        returnedDays: 0,
        failure: null,
      })
      expect(report.daily.every((entry) => entry.comparison === null)).toBe(true)
      expect(
        report.metrics.every(
          (metric) => metric.comparison === null && metric.change === null,
        ),
      ).toBe(true)
      expect(calls(result)?.current.total).not.toBeNull()
    },
  )

  it.each([
    ['28d', 'previous', '2026-10-05', '2026-11-29'],
    ['175d', 'previous', '2025-12-15', '2026-11-29'],
    ['2026-10', 'month_before', '2026-09-01', '2026-10-31'],
    ['2026-11', 'month_before', '2026-10-01', '2026-11-29'],
  ] as const)(
    'reads %s against %s with one Google request',
    async (period, compare, startLocalDate, endLocalDate) => {
      const { read, fetchReport, current } = setup()

      const result = await read(period, compare)

      expect(fetchReport).toHaveBeenCalledTimes(1)
      expect(fetchReport).toHaveBeenCalledWith(
        {
          organizationId: ACTOR.organizationId,
          propertyId: PROPERTY_ID,
          connectionId: CONNECTION_ID,
          expectedConnectionLifecycleVersion: 4,
          expectedConnectionAccessVersion: 5,
          expectedCredentialGeneration: 6,
          expectedSourceEpoch: 2,
          locationId: 'location-1',
          startLocalDate,
          endLocalDate,
          signal: expect.any(AbortSignal),
        },
        ACTOR,
        current,
        'access-token',
      )
      expect(daysBetween(startLocalDate, endLocalDate) + 1).toBeLessThanOrEqual(350)
      expect(ready(result).comparison).toEqual({
        kind: compare,
        status: 'ready',
        returnedDays: ready(result).period.comparison?.dayCount,
        failure: null,
      })
    },
  )

  it('compares October with September by their totals, 31 days against 30', async () => {
    const { read } = setup()

    const result = await read('2026-10', 'month_before')

    expect(calls(result)).toEqual({
      key: 'calls',
      returned: true,
      current: { total: 93, days: 31 },
      comparison: { total: 90, days: 30 },
      change: {
        basis: 'all_days',
        matchingDays: 30,
        current: 93,
        comparison: 90,
        diff: 3,
        percent: (3 / 90) * 100,
        noise: true,
      },
    })
  })

  it('returns the volatile report under a 15-minute lease after re-authorizing', async () => {
    const { read, authorize, issueLease, current } = setup()

    const result = await read('28d', 'previous')

    expect(authorize).toHaveBeenNthCalledWith(1, {
      actor: ACTOR,
      propertyId: PROPERTY_ID,
      phase: 'before_provider',
    })
    expect(authorize).toHaveBeenNthCalledWith(2, {
      actor: ACTOR,
      propertyId: PROPERTY_ID,
      phase: 'before_return',
    })
    expect(issueLease).toHaveBeenCalledWith({
      actor: ACTOR,
      snapshot: current,
      absoluteDeadlineMs: NOW.getTime() + 15 * 60_000,
      nowMs: NOW.getTime(),
    })
    expect(ready(result)).toMatchObject({
      contractVersion: 2,
      contentExpiresAt: '2026-11-30T15:15:00.000Z',
      contentTtlSeconds: 900,
      authorizationLease: LEASE,
      period: {
        key: '28d',
        compare: 'previous',
        confirmedThroughLocalDate: '2026-11-29',
      },
    })
  })

  it('reads last year with a second request sent alongside the first', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { read, fetchReport } = setup({
      fetchReport: async (request) => {
        await gate
        return answer(request)
      },
    })

    const pending = read('28d', 'last_year')
    await vi.waitFor(() => expect(fetchReport).toHaveBeenCalledTimes(2))
    release()
    const result = await pending

    const asked = fetchReport.mock.calls.map(([request]) => [
      request.startLocalDate,
      request.endLocalDate,
    ])
    expect(asked).toEqual([
      [CURRENT_28.startLocalDate, CURRENT_28.endLocalDate],
      [LAST_YEAR_28.startLocalDate, LAST_YEAR_28.endLocalDate],
    ])
    expect(ready(result).comparison).toEqual({
      kind: 'last_year',
      status: 'ready',
      returnedDays: 28,
      failure: null,
    })
    expect(calls(result)?.change).toMatchObject({
      basis: 'all_days',
      current: 112,
      comparison: 84,
      diff: 28,
    })
  })

  it.each([
    [
      createGoogleCallError('fetchPerformanceReport', 'upstream_error'),
      { errorCode: 'temporarily_unavailable', retryable: true, retryAfterSeconds: null },
    ],
    [
      createGoogleCallError('fetchPerformanceReport', 'rate_limited', {
        retryAfterMs: 1_500,
      }),
      { errorCode: 'rate_limited', retryable: true, retryAfterSeconds: 2 },
    ],
  ] as const)(
    'still shows the current period when last year fails',
    async (error, failure) => {
      const { read, issueLease } = setup({
        fetchReport: async (request) => {
          if (isLastYear(request)) throw error
          return answer(request)
        },
      })

      const result = await read('28d', 'last_year')

      expect(ready(result).comparison).toEqual({
        kind: 'last_year',
        status: 'failed',
        returnedDays: 0,
        failure,
      })
      expect(calls(result)).toEqual({
        key: 'calls',
        returned: true,
        current: { total: 112, days: 28 },
        comparison: null,
        change: null,
      })
      expect(ready(result).daily.every((series) => series.comparison === null)).toBe(true)
      expect(issueLease).toHaveBeenCalledTimes(1)
    },
  )

  it('gives last year the time left minus three seconds, then shows the current period', async () => {
    const signals = new Map<string, AbortSignal>()
    // Deadline 15_000; at the request 3_010 ms are left, so last year gets 10 ms.
    const { read } = setup({
      readings: [0, 11_990, 12_000],
      fetchReport: async (request) => {
        signals.set(isLastYear(request) ? 'lastYear' : 'current', request.signal!)
        return isLastYear(request) ? untilAborted(request) : answer(request)
      },
    })

    const result = await read('28d', 'last_year')

    expect(signals.get('lastYear')?.aborted).toBe(true)
    expect(signals.get('current')?.aborted).toBe(false)
    expect(ready(result).comparison).toEqual({
      kind: 'last_year',
      status: 'failed',
      returnedDays: 0,
      failure: {
        errorCode: 'provider_timeout',
        retryable: true,
        retryAfterSeconds: null,
      },
    })
    expect(calls(result)?.current).toEqual({ total: 112, days: 28 })
  })

  it('reads a month against a later month with one request when both fit in 360 days', async () => {
    const { read, fetchReport } = setup()

    const result = await read('2026-08', '2026-10')

    expect(fetchReport).toHaveBeenCalledTimes(1)
    expect(fetchReport).toHaveBeenCalledWith(
      expect.objectContaining({
        startLocalDate: '2026-08-01',
        endLocalDate: '2026-10-31',
      }),
      ACTOR,
      expect.anything(),
      'access-token',
    )
    const report = ready(result)
    expect(report.period).toMatchObject({
      compare: '2026-10',
      compareMonth: '2026-10',
      comparison: { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' },
    })
    expect(report.comparison).toEqual({
      kind: 'month',
      status: 'ready',
      returnedDays: 31,
      failure: null,
    })
    expect(calls(result)?.change).toMatchObject({ current: 93, comparison: 93 })
  })

  it('reads a month against a month a year away with two requests sent together', async () => {
    const { read, fetchReport } = setup()

    const result = await read('2026-10', '2025-07')

    expect(fetchReport).toHaveBeenCalledTimes(2)
    expect(
      fetchReport.mock.calls.map(([request]) => [
        request.startLocalDate,
        request.endLocalDate,
      ]),
    ).toEqual([
      ['2026-10-01', '2026-10-31'],
      ['2025-07-01', '2025-07-31'],
    ])
    expect(ready(result).comparison).toMatchObject({
      kind: 'month',
      status: 'ready',
      returnedDays: 31,
    })
  })

  it('keeps the current month and says so when the far month fails', async () => {
    const { read } = setup({
      fetchReport: async (request) => {
        if (request.startLocalDate === '2025-07-01') {
          throw createGoogleCallError('fetchPerformanceReport', 'upstream_error')
        }
        return answer(request)
      },
    })

    const result = await read('2026-10', '2025-07')

    expect(ready(result).comparison).toMatchObject({ kind: 'month', status: 'failed' })
    expect(calls(result)?.current).toEqual({ total: 93, days: 31 })
    expect(ready(result).daily.every((series) => series.comparison === null)).toBe(true)
  })

  it('reads the default comparison, still on, when the month compared with is still running', async () => {
    const { read, fetchReport } = setup()

    const result = await read('2026-08', '2026-11')

    expect(fetchReport).toHaveBeenCalledTimes(1)
    expect(ready(result).period).toMatchObject({
      compare: 'month_before',
      compareMonth: null,
    })
    expect(ready(result).comparison.kind).toBe('month_before')
  })

  it('does not send last year when under three seconds are left', async () => {
    const { read, fetchReport } = setup({ readings: [0, 12_500, 12_600] })

    const result = await read('28d', 'last_year')

    expect(fetchReport).toHaveBeenCalledTimes(1)
    expect(ready(result).comparison).toMatchObject({
      status: 'failed',
      failure: {
        errorCode: 'provider_timeout',
        retryable: true,
        retryAfterSeconds: null,
      },
    })
  })

  it('fails the read when the current period fails, and abandons last year', async () => {
    let lastYearSignal: AbortSignal | undefined
    const { read, authorize, issueLease } = setup({
      fetchReport: async (request) => {
        if (!isLastYear(request)) {
          throw createGoogleCallError('fetchPerformanceReport', 'rate_limited', {
            retryAfterMs: 4_500,
          })
        }
        lastYearSignal = request.signal
        return untilAborted(request)
      },
    })

    await expect(read('28d', 'last_year')).resolves.toEqual({
      status: 'error',
      errorCode: 'rate_limited',
      retryable: true,
      retryAfterSeconds: 5,
    })
    expect(lastYearSignal?.aborted).toBe(true)
    expect(authorize).toHaveBeenCalledTimes(1)
    expect(issueLease).not.toHaveBeenCalled()
  })

  it.each([
    ['a month that has not started', '2026-12', 'month_before'],
    ['a month before the look-back', '2025-04', 'month_before'],
    ['a preset compared with the month before', '28d', 'month_before'],
    ['a month compared with the previous period', '2026-10', 'previous'],
  ] as const)('refuses %s without asking Google', async (_name, period, compare) => {
    const { read, fetchReport, issueLease } = setup()

    await expect(read(period, compare)).resolves.toEqual({
      status: 'error',
      errorCode: 'period_out_of_range',
      retryable: false,
      retryAfterSeconds: null,
    })
    expect(fetchReport).not.toHaveBeenCalled()
    expect(issueLease).not.toHaveBeenCalled()
  })

  it('answers a policy denial without calling Google or issuing a lease', async () => {
    const authorize = vi.fn<Deps['authorize']>(async () => ({
      ok: false,
      result: { status: 'unavailable', reason: 'policy_disabled', action: null },
    }))
    const { read, fetchReport, issueLease } = setup({ authorize })

    await expect(read('28d', 'previous')).resolves.toEqual({
      status: 'unavailable',
      reason: 'policy_disabled',
      action: null,
    })
    expect(fetchReport).not.toHaveBeenCalled()
    expect(issueLease).not.toHaveBeenCalled()
  })

  it('asks for the timezone when the Property has none Google can use', async () => {
    const current = snapshot({ timezone: 'Not/A_Zone' })
    const { read, fetchReport } = setup({ current })

    await expect(read('28d', 'previous')).resolves.toEqual({
      status: 'unavailable',
      reason: 'timezone_required',
      action: 'set_timezone',
    })
    expect(fetchReport).not.toHaveBeenCalled()
  })

  it.each([
    [
      'the authorization changed',
      {
        ok: true,
        snapshot: snapshot({
          authorizationVector: Object.freeze({
            policyVersion: 'beta-local-3',
            credentialGeneration: 6,
          }),
          authorizationFenceSha256: 'd'.repeat(64),
        }),
        accessToken: null,
      },
      {
        status: 'error',
        errorCode: 'stale_source',
        retryable: true,
        retryAfterSeconds: null,
      },
    ],
    [
      'the connection went away',
      {
        ok: false,
        result: {
          status: 'unavailable',
          reason: 'disconnected',
          action: 'open_integrations',
        },
      },
      { status: 'unavailable', reason: 'disconnected', action: 'open_integrations' },
    ],
  ] as const)(
    'discards both reads when %s before return',
    async (_name, refreshed, expected) => {
      const authorize = vi
        .fn<Deps['authorize']>()
        .mockResolvedValueOnce({ ok: true, snapshot: snapshot(), accessToken: 'token' })
        .mockResolvedValueOnce(refreshed)
      const { read, fetchReport, issueLease } = setup({ authorize })

      await expect(read('28d', 'last_year')).resolves.toEqual(expected)
      expect(fetchReport).toHaveBeenCalledTimes(2)
      expect(issueLease).not.toHaveBeenCalled()
    },
  )

  it('times out when the reads used up the deadline', async () => {
    const { read, authorize, issueLease } = setup({ readings: [0, 1, 15_000] })

    await expect(read('28d', 'previous')).resolves.toEqual({
      status: 'error',
      errorCode: 'provider_timeout',
      retryable: true,
      retryAfterSeconds: null,
    })
    expect(authorize).toHaveBeenCalledTimes(1)
    expect(issueLease).not.toHaveBeenCalled()
  })

  it('fails closed when the lease cannot be issued', async () => {
    const issueLease = vi.fn<Deps['issueLease']>(async () => ({
      ok: false,
      code: 'runtime_unavailable',
    }))
    const { read } = setup({ issueLease })

    await expect(read('28d', 'previous')).resolves.toEqual({
      status: 'error',
      errorCode: 'temporarily_unavailable',
      retryable: true,
      retryAfterSeconds: null,
    })
  })
})
