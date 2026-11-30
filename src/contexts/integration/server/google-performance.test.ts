import { withStartContext } from '#/shared/testing/tanstack-start-als'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getPerformance: vi.fn(),
  renewLease: vi.fn(),
  resolveTenantContext: vi.fn(),
  setResponseHeader: vi.fn(),
  getSearchWords: vi.fn(),
}))

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    let validate = (input: unknown): unknown => input
    const builder = {
      validator(schema: { parse: typeof validate }) {
        validate = (input) => schema.parse(input)
        return builder
      },
      handler:
        (fn: (ctx: { data: unknown }) => Promise<unknown>) =>
        async (opts: { data: unknown }) =>
          fn({ data: validate(opts.data) }),
    }
    return builder
  },
}))
vi.mock('#/composition', () => ({
  getContainer: () => ({
    integrationPublicApi: {
      performance: {
        get: mocks.getPerformance,
        renewLease: mocks.renewLease,
        getSearchWords: mocks.getSearchWords,
      },
    },
  }),
}))
vi.mock('#/shared/auth/headers', () => ({
  headersFromContext: vi.fn(async () => new Headers()),
}))
vi.mock('#/shared/auth/middleware', () => ({
  resolveTenantContext: mocks.resolveTenantContext,
}))
vi.mock('@tanstack/react-start/server', () => ({
  setResponseHeader: mocks.setResponseHeader,
}))
vi.mock('#/shared/observability/traced-server-fn', () => ({
  tracedHandler: (handler: unknown) => handler,
}))

import {
  getPropertyGoogleSearchWords,
  getPropertyGooglePerformance,
  renewPropertyGooglePerformanceLease,
} from './google-performance'

const PROPERTY_ID = '00000000-0000-4000-8000-000000000001'
const actor = {
  organizationId: '00000000-0000-4000-8000-000000000002',
  userId: 'user-1',
  role: 'AccountAdmin',
}

describe('Google Performance server functions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolveTenantContext.mockResolvedValue(actor)
  })

  it.each([
    ['28d', 'previous'],
    ['175d', 'last_year'],
    ['2026-10', 'month_before'],
    ['2025-11', 'last_year'],
  ] as const)(
    'forwards %s against %s with the resolved tenant actor, uncached',
    async (period, compare) => {
      mocks.getPerformance.mockResolvedValue({ status: 'ready', data: {} })

      await withStartContext(() =>
        getPropertyGooglePerformance({
          data: { propertyId: PROPERTY_ID, period, compare },
        }),
      )
      expect(mocks.getPerformance).toHaveBeenCalledWith({
        propertyId: PROPERTY_ID,
        period,
        compare,
        actor,
      })
      expect(mocks.setResponseHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store, max-age=0',
      )
    },
  )

  it('forwards opaque lease renewal and contains application failure', async () => {
    mocks.renewLease.mockRejectedValue(new Error('provider unavailable'))

    await withStartContext(() =>
      renewPropertyGooglePerformanceLease({
        data: { propertyId: PROPERTY_ID, leaseRef: 'lease-ref' },
      }),
    )
    expect(mocks.renewLease).toHaveBeenCalledWith({
      propertyId: PROPERTY_ID,
      leaseRef: 'lease-ref',
      actor,
    })
  })
})

describe('getPropertyGoogleSearchWords', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const callWords = (data: unknown) =>
    withStartContext(() =>
      (
        getPropertyGoogleSearchWords as unknown as (o: {
          data: unknown
        }) => Promise<unknown>
      )({ data }),
    )

  it('turns response caching off before resolving the caller', async () => {
    mocks.resolveTenantContext.mockRejectedValue(new Error('no session'))

    await expect(callWords({ propertyId: PROPERTY_ID })).rejects.toThrow('no session')

    expect(mocks.setResponseHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-store, max-age=0',
    )
    expect(mocks.getSearchWords).not.toHaveBeenCalled()
  })

  it('hands the actor, the Property and the month to the use case', async () => {
    const actor = { role: 'AccountAdmin' }
    mocks.resolveTenantContext.mockResolvedValue(actor)
    mocks.getSearchWords.mockResolvedValue({ status: 'ready' })

    await expect(
      callWords({ propertyId: PROPERTY_ID, month: '2026-10' }),
    ).resolves.toEqual({
      status: 'ready',
    })
    expect(mocks.getSearchWords).toHaveBeenCalledWith({
      propertyId: PROPERTY_ID,
      month: '2026-10',
      actor,
    })
  })

  it('leaves the month out when none was chosen', async () => {
    mocks.resolveTenantContext.mockResolvedValue({ role: 'AccountAdmin' })
    mocks.getSearchWords.mockResolvedValue({ status: 'ready' })

    await callWords({ propertyId: PROPERTY_ID })

    expect(mocks.getSearchWords.mock.calls[0]?.[0]).not.toHaveProperty('month')
  })

  it.each([
    { propertyId: 'nope' },
    { propertyId: PROPERTY_ID, month: '2026-13' },
    { propertyId: PROPERTY_ID, extra: 1 },
  ])('rejects invalid input %j before anything else', async (data) => {
    await expect(callWords(data)).rejects.toMatchObject({ name: 'ZodError' })
    expect(mocks.resolveTenantContext).not.toHaveBeenCalled()
  })
})
