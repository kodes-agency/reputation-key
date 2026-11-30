import { describe, expect, it, vi } from 'vitest'
import { googleConnectionId, organizationId, propertyId } from '#/shared/domain/ids'
import type { GoogleAuthorizedProviderExecutor } from '../provider/google-client.port.server'
import { isGoogleCallError } from '../domain/google-call-error'
import { createGoogleSearchWordsAdapter } from './google-search-words.adapter.server'

const input = Object.freeze({
  organizationId: organizationId('organization-1'),
  propertyId: propertyId('property-1'),
  connectionId: googleConnectionId('connection-1'),
  expectedConnectionLifecycleVersion: 3,
  expectedConnectionAccessVersion: 4,
  expectedCredentialGeneration: 5,
  expectedSourceEpoch: 6,
  locationId: 'location-1',
  month: '2026-10',
})
const authorization = Object.freeze({
  capability: 'property.read_gbp_performance' as const,
  organizationId: input.organizationId,
  propertyId: input.propertyId,
  connectionId: input.connectionId,
  initiatorUserId: 'user-1',
  expectedCredentialGeneration: 5,
  authorizationVector: Object.freeze({ policyVersion: 1, credentialGeneration: 5 }),
})

const page = (counts: unknown[], nextPageToken?: string) =>
  new TextEncoder().encode(
    JSON.stringify({
      searchKeywordsCounts: counts,
      ...(nextPageToken ? { nextPageToken } : {}),
    }),
  )
const ok = (body: Uint8Array) => ({
  ok: true as const,
  status: 200,
  headers: { contentType: 'application/json', cacheControl: 'private', retryAfter: null },
  body,
})
const row = (searchKeyword: string, value = '10') => ({
  searchKeyword,
  insightsValue: { value },
})

function adapterWith(bodies: Uint8Array[]) {
  const execute = vi.fn<GoogleAuthorizedProviderExecutor['execute']>()
  for (const body of bodies) execute.mockResolvedValueOnce(ok(body))
  return {
    execute,
    adapter: createGoogleSearchWordsAdapter({
      executor: { execute },
      nowMs: () => 1_000,
    }),
  }
}

describe('Google search words adapter', () => {
  it('reads one page with the exact route descriptor', async () => {
    const body = page([
      row('a'),
      { searchKeyword: 'b', insightsValue: { threshold: '15' } },
    ])
    const { execute, adapter } = adapterWith([body])

    await expect(
      adapter.fetchKeywords(input, 'access-token', authorization),
    ).resolves.toEqual({
      month: '2026-10',
      keywords: [
        { keyword: 'a', value: 10, threshold: null },
        { keyword: 'b', value: null, threshold: 15 },
      ],
      truncated: false,
    })
    expect(execute).toHaveBeenCalledOnce()
    expect(execute).toHaveBeenCalledWith(
      {
        routeKey: 'performance.keywords',
        accessToken: 'access-token',
        locationId: 'location-1',
        month: '2026-10',
      },
      { authorization, deadlineMs: 16_000, signal: expect.any(AbortSignal) },
    )
    expect(body.every((byte) => byte === 0)).toBe(true)
  })

  it('follows the page token once and stops at the page cap', async () => {
    const { execute, adapter } = adapterWith([
      page([row('a')], 'token-1'),
      page([row('b')], 'token-2'),
      page([row('never read')]),
    ])

    const report = await adapter.fetchKeywords(input, 'access-token', authorization)

    expect(report.keywords.map((entry) => entry.keyword)).toEqual(['a', 'b'])
    expect(report.truncated).toBe(true)
    expect(execute).toHaveBeenCalledTimes(2)
    expect(execute.mock.calls[1]?.[0]).toMatchObject({ pageToken: 'token-1' })
  })

  it('fails the read when a keyword repeats across pages', async () => {
    const { adapter } = adapterWith([page([row('a')], 'token-1'), page([row('a')])])
    await expect(
      adapter.fetchKeywords(input, 'access-token', authorization),
    ).rejects.toSatisfy(
      (error: unknown) => isGoogleCallError(error) && error.kind === 'parse_error',
    )
  })

  it('refuses a malformed month or location before any request', async () => {
    const { execute, adapter } = adapterWith([])
    await expect(
      adapter.fetchKeywords(
        { ...input, month: '2026-13' },
        'access-token',
        authorization,
      ),
    ).rejects.toSatisfy(
      (error: unknown) => isGoogleCallError(error) && error.kind === 'parse_error',
    )
    await expect(
      adapter.fetchKeywords(
        { ...input, locationId: 'a/b' },
        'access-token',
        authorization,
      ),
    ).rejects.toSatisfy(
      (error: unknown) => isGoogleCallError(error) && error.kind === 'parse_error',
    )
    expect(execute).not.toHaveBeenCalled()
  })

  it('classifies throttling without keeping the body', async () => {
    const body = new TextEncoder().encode('{"provider":"detail"}')
    const adapter = createGoogleSearchWordsAdapter({
      executor: {
        execute: async () => ({
          ok: true,
          status: 429,
          headers: {
            contentType: 'application/json',
            cacheControl: 'no-store',
            retryAfter: '11',
          },
          body,
        }),
      },
      nowMs: () => 0,
    })
    await expect(
      adapter.fetchKeywords(input, 'access-token', authorization),
    ).rejects.toSatisfy(
      (error: unknown) =>
        isGoogleCallError(error) &&
        error.kind === 'rate_limited' &&
        error.retryAfterMs === 11_000,
    )
    expect(body.every((byte) => byte === 0)).toBe(true)
  })
})
