import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  googleConnectionId,
  organizationId,
  propertyId,
  userId,
} from '#/shared/domain/ids'
import { createGoogleCallError } from '../domain/google-call-error'
import type { GooglePerformanceSourceReport } from '../provider/contracts'
import type { GooglePerformanceAuthorizationSnapshot } from './get-property-google-performance.server'
import {
  buildHistoryWindows,
  createGooglePerformanceHistoryProbe,
  summarizeHistoryMonths,
} from './google-performance-probe.server'

const PROPERTY_ID = propertyId('11111111-1111-4111-8111-111111111111')
const NOW = new Date('2026-03-09T12:00:00.000Z')

function actor(role: AuthContext['role']): AuthContext {
  return Object.freeze({
    userId: userId('user-1'),
    organizationId: organizationId('org-1'),
    role,
    effectivePermissions: new Set(['property.read'] as const),
    scopeByPermission: new Map(),
  })
}

const SNAPSHOT: GooglePerformanceAuthorizationSnapshot = Object.freeze({
  organizationId: organizationId('org-1'),
  propertyId: PROPERTY_ID,
  connectionId: googleConnectionId('22222222-2222-4222-8222-222222222222'),
  locationId: 'location-1',
  timezone: 'America/New_York',
  sourceEpoch: 2,
  profileVersion: 3,
  connectionLifecycleVersion: 4,
  connectionAccessVersion: 5,
  credentialGeneration: 6,
  authorizationVector: Object.freeze({ credentialGeneration: 6 }),
  authorizationVectorSha256: 'a'.repeat(64),
  authorizationFenceSha256: 'f'.repeat(64),
  principalHmacKeyVersion: 'v1',
  principalHmac: 'c'.repeat(43),
})

const ok = (overrides: Partial<GooglePerformanceAuthorizationSnapshot> = {}) =>
  ({
    ok: true,
    snapshot: { ...SNAPSHOT, ...overrides },
    accessToken: 'token',
  }) as const

function source(
  start: string,
  end: string,
  points: readonly (readonly [string, number])[],
): GooglePerformanceSourceReport {
  return {
    requestedRange: { startLocalDate: start, endLocalDate: end },
    series: [
      {
        metric: 'WEBSITE_CLICKS',
        points: points.map(([localDate, value]) => ({ localDate, value })),
      },
      {
        metric: 'CALL_CLICKS',
        points: points.map(([localDate]) => ({ localDate, value: 0 })),
      },
    ],
  }
}

describe('buildHistoryWindows', () => {
  it('ends window A at Property-local yesterday and puts window B right before it', () => {
    // 2026-03-09 12:00Z is 08:00 on the 9th in New York, so yesterday is the 8th.
    const { windowA, windowB } = buildHistoryWindows('America/New_York', NOW)
    expect(windowA).toEqual({ startLocalDate: '2025-03-14', endLocalDate: '2026-03-08' })
    expect(windowB).toEqual({ startLocalDate: '2024-03-19', endLocalDate: '2025-03-13' })
  })
})

describe('summarizeHistoryMonths', () => {
  it('counts returned days, days asked for and activity per month', () => {
    const months = summarizeHistoryMonths([
      {
        startLocalDate: '2026-01-30',
        endLocalDate: '2026-02-02',
        source: source('2026-01-30', '2026-02-02', [
          ['2026-01-30', 0],
          ['2026-02-01', 4],
          ['2026-02-02', 0],
        ]),
      },
    ])
    expect(months).toEqual([
      { month: '2026-01', datesReturned: 1, daysInWindow: 2, anyNonZero: false },
      { month: '2026-02', datesReturned: 2, daysInWindow: 2, anyNonZero: true },
    ])
  })

  it('reports a month with only zeros as returned but not active', () => {
    const [month] = summarizeHistoryMonths([
      {
        startLocalDate: '2026-02-01',
        endLocalDate: '2026-02-28',
        source: source(
          '2026-02-01',
          '2026-02-28',
          Array.from({ length: 28 }, (_, i) => [
            `2026-02-${String(i + 1).padStart(2, '0')}`,
            0,
          ]),
        ),
      },
    ])
    expect(month).toEqual({
      month: '2026-02',
      datesReturned: 28,
      daysInWindow: 28,
      anyNonZero: false,
    })
  })

  it('shows a gap as fewer days returned than asked for', () => {
    const [month] = summarizeHistoryMonths([
      {
        startLocalDate: '2026-04-01',
        endLocalDate: '2026-04-30',
        source: source('2026-04-01', '2026-04-30', [['2026-04-10', 1]]),
      },
    ])
    expect(month).toMatchObject({ datesReturned: 1, daysInWindow: 30, anyNonZero: true })
  })

  it('merges a month that two windows share and sorts oldest first', () => {
    const months = summarizeHistoryMonths([
      {
        startLocalDate: '2026-03-01',
        endLocalDate: '2026-03-10',
        source: source('2026-03-01', '2026-03-10', [['2026-03-05', 2]]),
      },
      {
        startLocalDate: '2026-02-20',
        endLocalDate: '2026-02-28',
        source: null,
      },
      {
        startLocalDate: '2026-02-01',
        endLocalDate: '2026-02-19',
        source: source('2026-02-01', '2026-02-19', [['2026-02-03', 0]]),
      },
    ])
    expect(months.map((m) => m.month)).toEqual(['2026-02', '2026-03'])
    expect(months[0]).toEqual({
      month: '2026-02',
      datesReturned: 1,
      daysInWindow: 28,
      anyNonZero: false,
    })
  })

  it('ignores points outside the window', () => {
    const months = summarizeHistoryMonths([
      {
        startLocalDate: '2026-05-02',
        endLocalDate: '2026-05-03',
        source: source('2026-05-02', '2026-05-03', [
          ['2026-05-01', 9],
          ['2026-05-02', 0],
        ]),
      },
    ])
    expect(months).toEqual([
      { month: '2026-05', datesReturned: 1, daysInWindow: 2, anyNonZero: false },
    ])
  })
})

function probeWith(
  overrides: {
    authorize?: ReturnType<typeof vi.fn>
    fetchReport?: ReturnType<typeof vi.fn>
  } = {},
) {
  const authorize = overrides.authorize ?? vi.fn(async () => ok())
  const fetchReport =
    overrides.fetchReport ??
    vi.fn(async (input: { startLocalDate: string; endLocalDate: string }) =>
      source(input.startLocalDate, input.endLocalDate, [[input.endLocalDate, 98765]]),
    )
  const wait = vi.fn(async () => undefined)
  const probe = createGooglePerformanceHistoryProbe({
    authorize: authorize as never,
    fetchReport: fetchReport as never,
    clock: () => NOW,
    wait,
  })
  return { probe, authorize, fetchReport, wait }
}

describe('createGooglePerformanceHistoryProbe', () => {
  it('refuses a caller who is not an Account Admin before anything else runs', async () => {
    for (const role of ['PropertyManager', 'Member'] as const) {
      const { probe, authorize, fetchReport } = probeWith()
      await expect(
        probe({ propertyId: PROPERTY_ID, actor: actor(role) }),
      ).resolves.toEqual({
        status: 'refused',
        reason: 'account_admin_required',
      })
      expect(authorize).not.toHaveBeenCalled()
      expect(fetchReport).not.toHaveBeenCalled()
    }
  })

  it('stops with the authorizer reason and never calls Google when it refuses', async () => {
    const authorize = vi.fn(async () => ({
      ok: false,
      result: { status: 'unavailable', reason: 'disconnected', action: null },
    }))
    const { probe, fetchReport } = probeWith({ authorize })
    await expect(
      probe({ propertyId: PROPERTY_ID, actor: actor('AccountAdmin') }),
    ).resolves.toEqual({ status: 'unavailable', reason: 'disconnected' })
    expect(fetchReport).not.toHaveBeenCalled()
  })

  it('makes two sequential requests of 360 days, 300 ms apart', async () => {
    const { probe, fetchReport, wait } = probeWith()
    const result = await probe({ propertyId: PROPERTY_ID, actor: actor('AccountAdmin') })
    expect(result.status).toBe('ready')
    expect(fetchReport).toHaveBeenCalledTimes(2)
    expect(
      fetchReport.mock.calls.map(([input]) => [input.startLocalDate, input.endLocalDate]),
    ).toEqual([
      ['2025-03-14', '2026-03-08'],
      ['2024-03-19', '2025-03-13'],
    ])
    expect(wait).toHaveBeenCalledWith(300)
    expect(wait.mock.invocationCallOrder[0]!).toBeGreaterThan(
      fetchReport.mock.invocationCallOrder[0]!,
    )
    expect(wait.mock.invocationCallOrder[0]!).toBeLessThan(
      fetchReport.mock.invocationCallOrder[1]!,
    )
  })

  it('records a refused window as an error code and still reports the other', async () => {
    const fetchReport = vi
      .fn()
      .mockImplementationOnce(
        async (input: { startLocalDate: string; endLocalDate: string }) =>
          source(input.startLocalDate, input.endLocalDate, [[input.endLocalDate, 3]]),
      )
      .mockRejectedValueOnce(
        createGoogleCallError('fetchPerformanceReport', 'permission_denied'),
      )
    const { probe } = probeWith({ fetchReport })
    const result = await probe({ propertyId: PROPERTY_ID, actor: actor('AccountAdmin') })
    expect(result).toMatchObject({
      status: 'ready',
      windowA: { accepted: true, errorCode: null, datesReturned: 1 },
      windowB: { accepted: false, errorCode: 'provider_rejected', datesReturned: 0 },
      oldestMonthWithAnyNonZero: '2026-03',
    })
  })

  it('returns nothing but counts and flags: no value, total or per-metric field', async () => {
    const { probe } = probeWith()
    const result = await probe({ propertyId: PROPERTY_ID, actor: actor('AccountAdmin') })
    if (result.status !== 'ready') throw new Error('expected ready')
    expect(Object.keys(result).sort()).toEqual(
      [
        'months',
        'oldestMonthWithAnyNonZero',
        'probedAt',
        'status',
        'windowA',
        'windowB',
      ].sort(),
    )
    expect(Object.keys(result.windowA).sort()).toEqual([
      'accepted',
      'datesReturned',
      'errorCode',
    ])
    for (const month of result.months) {
      expect(Object.keys(month).sort()).toEqual(
        ['anyNonZero', 'daysInWindow', 'datesReturned', 'month'].sort(),
      )
    }
    // The fake source returned the value 98765 and a CALL_CLICKS series: neither may appear.
    const text = JSON.stringify(result)
    expect(text).not.toMatch(/CLICKS|IMPRESSIONS|"value"|"series"|"total"/)
    expect(text).not.toContain('98765')
  })

  it('refuses to answer when authorization changed while the requests ran', async () => {
    const authorize = vi
      .fn()
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok({ authorizationFenceSha256: 'e'.repeat(64) }))
    const { probe } = probeWith({ authorize })
    await expect(
      probe({ propertyId: PROPERTY_ID, actor: actor('AccountAdmin') }),
    ).resolves.toEqual({ status: 'unavailable', reason: 'authorization_stale' })
  })

  it('refuses to answer when only the authorization vector changed', async () => {
    const authorize = vi
      .fn()
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(
        ok({
          authorizationVector: Object.freeze({ credentialGeneration: 6, extra: 1 }),
        } as never),
      )
    const { probe } = probeWith({ authorize })
    await expect(
      probe({ propertyId: PROPERTY_ID, actor: actor('AccountAdmin') }),
    ).resolves.toEqual({ status: 'unavailable', reason: 'authorization_stale' })
  })

  it('passes a signal that follows the caller abort to both requests', async () => {
    const controller = new AbortController()
    const { probe, fetchReport } = probeWith()
    await probe({
      propertyId: PROPERTY_ID,
      actor: actor('AccountAdmin'),
      signal: controller.signal,
    })
    const signals = fetchReport.mock.calls.map(
      (call) => (call[0] as { signal: AbortSignal }).signal,
    )
    expect(signals).toHaveLength(2)
    expect(signals.every((s) => !s.aborted)).toBe(true)
    controller.abort()
    expect(signals.every((s) => s.aborted)).toBe(true)
  })
})
