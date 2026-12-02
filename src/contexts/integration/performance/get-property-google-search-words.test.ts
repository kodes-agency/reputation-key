import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  googleConnectionId,
  organizationId,
  propertyId,
  userId,
} from '#/shared/domain/ids'
import { createGoogleCallError } from '../domain/google-call-error'
import type {
  GoogleSearchKeywordCount,
  GoogleSearchKeywordsSourceReport,
} from '../provider/contracts'
import type { GooglePerformanceAuthorizationSnapshot } from './get-property-google-performance.server'
import {
  composeComparisonOnlyRows,
  composeSearchWordRows,
  createGetPropertyGoogleSearchWords,
  shiftMonth,
} from './get-property-google-search-words.server'

const ACTOR: AuthContext = Object.freeze({
  userId: userId('user-1'),
  organizationId: organizationId('org-1'),
  role: 'AccountAdmin',
  effectivePermissions: new Set(['property.read', 'integration.manage'] as const),
  scopeByPermission: new Map(),
})
const PROPERTY_ID = propertyId('11111111-1111-4111-8111-111111111111')
const NOW = new Date('2026-11-05T12:00:00.000Z')
const LEASE = Object.freeze({
  leaseRef: `l1.${'a'.repeat(43)}.v1.${'b'.repeat(43)}`,
  expiresAt: '2026-11-05T12:00:30.000Z',
  ttlSeconds: 30,
  renewAfterMs: 10_000 as const,
})

function snapshot(
  overrides: Partial<GooglePerformanceAuthorizationSnapshot> = {},
): GooglePerformanceAuthorizationSnapshot {
  return Object.freeze({
    organizationId: ACTOR.organizationId,
    propertyId: PROPERTY_ID,
    connectionId: googleConnectionId('22222222-2222-4222-8222-222222222222'),
    locationId: 'location-1',
    timezone: 'America/New_York',
    sourceEpoch: 2,
    profileVersion: 3,
    connectionLifecycleVersion: 4,
    connectionAccessVersion: 5,
    credentialGeneration: 6,
    authorizationVector: Object.freeze({ policyVersion: 'p', credentialGeneration: 6 }),
    authorizationVectorSha256: 'a'.repeat(64),
    authorizationFenceSha256: 'f'.repeat(64),
    principalHmacKeyVersion: 'v1',
    principalHmac: 'c'.repeat(43),
    ...overrides,
  })
}

const count = (keyword: string, value: number | null, threshold: number | null = null) =>
  ({ keyword, value, threshold }) satisfies GoogleSearchKeywordCount
const month = (
  name: string,
  keywords: GoogleSearchKeywordCount[],
  truncated = false,
): GoogleSearchKeywordsSourceReport => ({ month: name, keywords, truncated })

type Reads = Readonly<Record<string, GoogleSearchKeywordsSourceReport | Error>>

function setup(reads: Reads, options: { authorize?: ReturnType<typeof vi.fn> } = {}) {
  const current = snapshot()
  const authorize =
    options.authorize ??
    vi
      .fn()
      .mockResolvedValueOnce({ ok: true, snapshot: current, accessToken: 'access-token' })
      .mockResolvedValueOnce({ ok: true, snapshot: current, accessToken: null })
  const fetchKeywords = vi.fn(async (request: { month: string }) => {
    const read = reads[request.month]
    if (read === undefined) return month(request.month, [])
    if (read instanceof Error) throw read
    return read
  })
  const issueLease = vi.fn(async () => ({ ok: true as const, lease: LEASE }))
  let monotonic = 0
  const getWords = createGetPropertyGoogleSearchWords({
    authorize: authorize as never,
    fetchKeywords: fetchKeywords as never,
    issueLease: issueLease as never,
    clock: () => NOW,
    monotonicNowMs: () => monotonic++,
  })
  return { getWords, authorize, fetchKeywords, issueLease }
}

const readMonths = (fetchKeywords: { mock: { calls: unknown[][] } }) =>
  fetchKeywords.mock.calls.map(([request]) => (request as { month: string }).month).sort()

describe('shiftMonth', () => {
  it('moves across year ends in both directions', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-11', -24)).toBe('2024-11')
  })
})

describe('composeSearchWordRows', () => {
  it('sorts counts first by size and thresholds last, and joins the month before', () => {
    const rows = composeSearchWordRows(
      [count('b', null, 15), count('a', 10), count('c', 30), count('d', null, 15)],
      [count('c', 12), count('b', null, 15)],
    )
    expect(rows).toEqual([
      {
        keyword: 'c',
        value: 30,
        threshold: null,
        comparisonValue: 12,
        comparisonThreshold: null,
      },
      {
        keyword: 'a',
        value: 10,
        threshold: null,
        comparisonValue: null,
        comparisonThreshold: null,
      },
      {
        keyword: 'b',
        value: null,
        threshold: 15,
        comparisonValue: null,
        comparisonThreshold: 15,
      },
      {
        keyword: 'd',
        value: null,
        threshold: 15,
        comparisonValue: null,
        comparisonThreshold: null,
      },
    ])
  })

  it('lists only the keywords of the month asked for', () => {
    expect(composeSearchWordRows([], [count('gone', 5)])).toEqual([])
  })
})

describe('composeComparisonOnlyRows', () => {
  it('lists what only the month before listed, counts first, with no extra read', () => {
    expect(
      composeComparisonOnlyRows(
        [count('kept', 5)],
        [
          count('small', null, 15),
          count('gone', 9),
          count('kept', 7),
          count('bigger', 40),
        ],
      ),
    ).toEqual([
      { keyword: 'bigger', value: 40, threshold: null },
      { keyword: 'gone', value: 9, threshold: null },
      { keyword: 'small', value: null, threshold: 15 },
    ])
  })

  it('is empty when comparing is off or nothing went quiet', () => {
    expect(composeComparisonOnlyRows([count('a', 5)], [])).toEqual([])
    expect(composeComparisonOnlyRows([count('a', 5)], [count('a', 3)])).toEqual([])
  })
})

describe('getPropertyGoogleSearchWords', () => {
  it('defaults to last month, compares with the month before, and issues one lease', async () => {
    const { getWords, fetchKeywords, issueLease, authorize } = setup({
      '2026-10': month('2026-10', [count('hotel', 20), count('spa', null, 15)]),
      '2026-09': month('2026-09', [count('hotel', 8)]),
    })

    const result = await getWords({ propertyId: PROPERTY_ID, actor: ACTOR })

    expect(result).toEqual({
      status: 'ready',
      data: {
        contractVersion: 1,
        sourceLabel: 'Google Business Profile',
        retrievedAt: NOW.toISOString(),
        contentExpiresAt: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
        contentTtlSeconds: 900,
        authorizationLease: LEASE,
        month: '2026-10',
        comparisonMonth: '2026-09',
        comparison: 'available',
        truncated: false,
        rows: [
          {
            keyword: 'hotel',
            value: 20,
            threshold: null,
            comparisonValue: 8,
            comparisonThreshold: null,
          },
          {
            keyword: 'spa',
            value: null,
            threshold: 15,
            comparisonValue: null,
            comparisonThreshold: null,
          },
        ],
        comparisonOnlyRows: [],
      },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-09', '2026-10'])
    expect(authorize).toHaveBeenCalledTimes(2)
    expect(issueLease).toHaveBeenCalledOnce()
  })

  it('reads the month alone, with no comparison fields, when comparing is off', async () => {
    const { getWords, fetchKeywords } = setup({
      '2026-10': month('2026-10', [count('hotel', 20), count('spa', null, 15)]),
      '2026-09': month('2026-09', [count('hotel', 8)]),
    })

    const result = await getWords({
      propertyId: PROPERTY_ID,
      actor: ACTOR,
      compare: false,
    })

    expect(result).toMatchObject({
      status: 'ready',
      data: {
        month: '2026-10',
        comparisonMonth: null,
        comparison: 'off',
        rows: [
          {
            keyword: 'hotel',
            value: 20,
            comparisonValue: null,
            comparisonThreshold: null,
          },
          { keyword: 'spa', value: null, threshold: 15, comparisonValue: null },
        ],
      },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-10'])
  })

  it('still falls back to the month before for the list when comparing is off', async () => {
    const { getWords, fetchKeywords } = setup({
      '2026-10': month('2026-10', []),
      '2026-09': month('2026-09', [count('hotel', 8)]),
    })

    const result = await getWords({
      propertyId: PROPERTY_ID,
      actor: ACTOR,
      compare: false,
    })

    expect(result).toMatchObject({
      status: 'ready',
      data: { month: '2026-09', comparison: 'off', rows: [{ keyword: 'hotel' }] },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-09', '2026-10'])
  })

  it('falls back to the month before when Google has not listed last month yet', async () => {
    const { getWords, fetchKeywords } = setup({
      '2026-10': month('2026-10', []),
      '2026-09': month('2026-09', [count('hotel', 8)]),
      '2026-08': month('2026-08', [count('hotel', 4)]),
    })

    const result = await getWords({ propertyId: PROPERTY_ID, actor: ACTOR })

    expect(result).toMatchObject({
      status: 'ready',
      data: {
        month: '2026-09',
        comparisonMonth: '2026-08',
        comparison: 'available',
        rows: [{ keyword: 'hotel', value: 8, comparisonValue: 4 }],
      },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-08', '2026-09', '2026-10'])
  })

  it('answers an empty list for last month when the month before is empty too', async () => {
    const { getWords, fetchKeywords } = setup({})

    const result = await getWords({ propertyId: PROPERTY_ID, actor: ACTOR })

    expect(result).toMatchObject({
      status: 'ready',
      data: { month: '2026-10', rows: [], comparison: 'no_figures' },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-09', '2026-10'])
  })

  it('reports a cut main month as truncated', async () => {
    const { getWords } = setup({
      '2026-10': month('2026-10', [count('hotel', 20)], true),
      '2026-09': month('2026-09', [count('hotel', 8)]),
    })

    const result = await getWords({ propertyId: PROPERTY_ID, actor: ACTOR })

    expect(result).toMatchObject({
      status: 'ready',
      data: { truncated: true, comparison: 'available' },
    })
  })

  it('says the comparison is partial when the comparison month was cut', async () => {
    const { getWords } = setup({
      '2026-10': month('2026-10', [count('hotel', 20)]),
      '2026-09': month('2026-09', [count('hotel', 8)], true),
    })

    const result = await getWords({ propertyId: PROPERTY_ID, actor: ACTOR })

    expect(result).toMatchObject({
      status: 'ready',
      data: { truncated: false, comparison: 'partial' },
    })
  })

  it('carries the searches only the month before listed to the page', async () => {
    const { getWords } = setup({
      '2026-10': month('2026-10', [count('hotel', 20)]),
      '2026-09': month('2026-09', [count('hotel', 8), count('pool', 30)]),
    })

    const result = await getWords({ propertyId: PROPERTY_ID, actor: ACTOR })

    expect(result).toMatchObject({
      status: 'ready',
      data: { comparisonOnlyRows: [{ keyword: 'pool', value: 30, threshold: null }] },
    })
  })

  it('does not fall back when a month was asked for', async () => {
    const { getWords, fetchKeywords } = setup({
      '2026-07': month('2026-07', []),
      '2026-06': month('2026-06', [count('x', 1)]),
    })

    const result = await getWords({
      propertyId: PROPERTY_ID,
      month: '2026-07',
      actor: ACTOR,
    })

    expect(result).toMatchObject({
      status: 'ready',
      data: { month: '2026-07', comparisonMonth: '2026-06', rows: [] },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-06', '2026-07'])
  })

  it('reads the month the page compares with, earlier or later, instead of the month before', async () => {
    const { getWords, fetchKeywords } = setup({
      '2026-08': month('2026-08', [count('hotel', 40)]),
      '2026-10': month('2026-10', [count('hotel', 25), count('spa', 5)]),
    })

    const result = await getWords({
      propertyId: PROPERTY_ID,
      month: '2026-08',
      compareMonth: '2026-10',
      actor: ACTOR,
    })

    expect(result).toMatchObject({
      status: 'ready',
      data: {
        month: '2026-08',
        comparisonMonth: '2026-10',
        comparison: 'available',
        rows: [{ keyword: 'hotel', value: 40, comparisonValue: 25 }],
        comparisonOnlyRows: [{ keyword: 'spa', value: 5 }],
      },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-08', '2026-10'])
  })

  it.each([
    ['the month itself', '2026-08', '2026-08'],
    ['a month Google does not serve yet', '2026-08', '2026-11'],
    ['a month older than Google keeps', '2026-08', '2024-10'],
    ['no month at all', undefined, '2026-10'],
  ])(
    'reads the month before when it is given %s',
    async (_name, requested, compareMonth) => {
      const { getWords, fetchKeywords } = setup({})

      const result = await getWords({
        propertyId: PROPERTY_ID,
        ...(requested === undefined ? {} : { month: requested }),
        compareMonth,
        actor: ACTOR,
      })

      const first = requested ?? '2026-10'
      expect(result).toMatchObject({
        status: 'ready',
        data: { comparisonMonth: shiftMonth(first, -1) },
      })
      expect(readMonths(fetchKeywords)).toContain(shiftMonth(first, -1))
    },
  )

  it('does not read a comparison month while comparing is off', async () => {
    const { getWords, fetchKeywords } = setup({})

    const result = await getWords({
      propertyId: PROPERTY_ID,
      month: '2026-08',
      compare: false,
      compareMonth: '2026-10',
      actor: ACTOR,
    })

    expect(result).toMatchObject({
      status: 'ready',
      data: { comparisonMonth: null, comparison: 'off' },
    })
    expect(readMonths(fetchKeywords)).toEqual(['2026-08'])
  })

  it.each([
    ['this month', '2026-11'],
    ['a future month', '2027-01'],
    ['a month older than Google keeps', '2024-10'],
  ])('refuses %s without calling Google', async (_name, requested) => {
    const { getWords, fetchKeywords, issueLease } = setup({})

    await expect(
      getWords({ propertyId: PROPERTY_ID, month: requested, actor: ACTOR }),
    ).resolves.toEqual({
      status: 'unavailable',
      reason: 'month_out_of_range',
      action: null,
    })
    expect(fetchKeywords).not.toHaveBeenCalled()
    expect(issueLease).not.toHaveBeenCalled()
  })

  it('accepts the oldest month Google keeps', async () => {
    const { getWords } = setup({ '2024-11': month('2024-11', [count('x', 1)]) })
    await expect(
      getWords({ propertyId: PROPERTY_ID, month: '2024-11', actor: ACTOR }),
    ).resolves.toMatchObject({ status: 'ready' })
  })

  it('keeps the month and says so when only the comparison fails softly', async () => {
    const { getWords } = setup({
      '2026-10': month('2026-10', [count('hotel', 20)]),
      '2026-09': createGoogleCallError('fetchPerformanceKeywords', 'upstream_error'),
    })

    await expect(
      getWords({ propertyId: PROPERTY_ID, actor: ACTOR }),
    ).resolves.toMatchObject({
      status: 'ready',
      data: {
        comparison: 'unavailable',
        rows: [{ keyword: 'hotel', value: 20, comparisonValue: null }],
      },
    })
  })

  it('fails the whole read when the comparison is refused by Google', async () => {
    const { getWords, issueLease } = setup({
      '2026-10': month('2026-10', [count('hotel', 20)]),
      '2026-09': createGoogleCallError('fetchPerformanceKeywords', 'permission_denied'),
    })

    await expect(
      getWords({ propertyId: PROPERTY_ID, actor: ACTOR }),
    ).resolves.toMatchObject({
      status: 'error',
      errorCode: 'provider_rejected',
    })
    expect(issueLease).not.toHaveBeenCalled()
  })

  it.each([
    ['rate_limited', 'rate_limited'],
    ['parse_error', 'malformed_provider_response'],
  ] as const)('maps a %s read of the month itself to %s', async (kind, errorCode) => {
    const { getWords, issueLease } = setup({
      '2026-10': createGoogleCallError('fetchPerformanceKeywords', kind),
    })

    await expect(
      getWords({ propertyId: PROPERTY_ID, actor: ACTOR }),
    ).resolves.toMatchObject({
      status: 'error',
      errorCode,
    })
    expect(issueLease).not.toHaveBeenCalled()
  })

  it('returns an authorization refusal without calling Google', async () => {
    const authorize = vi.fn(async () => ({
      ok: false as const,
      result: {
        status: 'unavailable' as const,
        reason: 'policy_disabled' as const,
        action: null,
      },
    }))
    const { getWords, fetchKeywords } = setup({}, { authorize })

    await expect(getWords({ propertyId: PROPERTY_ID, actor: ACTOR })).resolves.toEqual({
      status: 'unavailable',
      reason: 'policy_disabled',
      action: null,
    })
    expect(fetchKeywords).not.toHaveBeenCalled()
  })

  it('refuses the answer when the authorization changed while Google was read', async () => {
    const authorize = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        snapshot: snapshot(),
        accessToken: 'access-token',
      })
      .mockResolvedValueOnce({
        ok: true,
        snapshot: snapshot({ authorizationFenceSha256: 'e'.repeat(64) }),
        accessToken: null,
      })
    const { getWords, issueLease } = setup({}, { authorize })

    await expect(
      getWords({ propertyId: PROPERTY_ID, actor: ACTOR }),
    ).resolves.toMatchObject({
      status: 'error',
      errorCode: 'stale_source',
    })
    expect(issueLease).not.toHaveBeenCalled()
  })

  it('refuses the answer when authorization is lost before it returns', async () => {
    const authorize = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        snapshot: snapshot(),
        accessToken: 'access-token',
      })
      .mockResolvedValueOnce({
        ok: false,
        result: {
          status: 'unavailable',
          reason: 'disconnected',
          action: 'open_integrations',
        },
      })
    const { getWords, issueLease } = setup({}, { authorize })

    await expect(
      getWords({ propertyId: PROPERTY_ID, actor: ACTOR }),
    ).resolves.toMatchObject({
      status: 'unavailable',
      reason: 'disconnected',
    })
    expect(issueLease).not.toHaveBeenCalled()
  })

  it('times out when the clock passes the deadline after the reads', async () => {
    const current = snapshot()
    const authorize = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, snapshot: current, accessToken: 'access-token' })
    const readTimes = [0, 0, 20_000]
    let index = 0
    const getWords = createGetPropertyGoogleSearchWords({
      authorize: authorize as never,
      fetchKeywords: (async (request: { month: string }) =>
        month(request.month, [count('x', 1)])) as never,
      issueLease: vi.fn() as never,
      clock: () => NOW,
      monotonicNowMs: () => readTimes[Math.min(index++, readTimes.length - 1)]!,
    })

    await expect(
      getWords({ propertyId: PROPERTY_ID, actor: ACTOR }),
    ).resolves.toMatchObject({
      status: 'error',
      errorCode: 'provider_timeout',
    })
  })

  it('turns a failed lease into a temporary error', async () => {
    const { getWords, issueLease } = setup({
      '2026-10': month('2026-10', [count('x', 1)]),
    })
    issueLease.mockResolvedValueOnce({ ok: false } as never)

    await expect(
      getWords({ propertyId: PROPERTY_ID, actor: ACTOR }),
    ).resolves.toMatchObject({
      status: 'error',
      errorCode: 'temporarily_unavailable',
    })
  })
})
