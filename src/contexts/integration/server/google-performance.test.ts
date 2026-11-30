// The history probe's server function: it must never be cached, and what the
// use case answers for a caller who is not an Account Admin reaches the caller.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000001'

const mocks = vi.hoisted(() => ({
  disableResponseCaching: vi.fn(),
  resolveTenantContext: vi.fn(),
  probeHistory: vi.fn(),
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
vi.mock('#/shared/auth/headers', () => ({
  headersFromContext: vi.fn(async () => new Headers()),
}))
vi.mock('#/shared/auth/middleware', () => ({
  resolveTenantContext: mocks.resolveTenantContext,
}))
vi.mock('#/shared/http/no-store.server', () => ({
  disableResponseCaching: mocks.disableResponseCaching,
}))
vi.mock('#/shared/observability/traced-server-fn', () => ({
  tracedHandler: (fn: unknown) => fn,
}))
vi.mock('#/composition', () => ({
  getContainer: () => ({
    integrationPublicApi: {
      performance: {
        probeHistory: mocks.probeHistory,
        getSearchWords: mocks.getSearchWords,
      },
    },
  }),
}))

import {
  getPropertyGoogleSearchWords,
  probeGooglePerformanceHistory,
} from './google-performance'

const call = () =>
  (
    probeGooglePerformanceHistory as unknown as (o: { data: unknown }) => Promise<unknown>
  )({ data: { propertyId: PROPERTY_ID } })

beforeEach(() => vi.clearAllMocks())

describe('probeGooglePerformanceHistory', () => {
  it('turns response caching off before it does anything else', async () => {
    mocks.resolveTenantContext.mockRejectedValue(new Error('no session'))

    await expect(call()).rejects.toThrow('no session')

    expect(mocks.disableResponseCaching).toHaveBeenCalledTimes(1)
    expect(mocks.probeHistory).not.toHaveBeenCalled()
  })

  it('hands a non-admin caller the refusal the use case gives', async () => {
    const actor = { role: 'PropertyManager' }
    mocks.resolveTenantContext.mockResolvedValue(actor)
    mocks.probeHistory.mockResolvedValue({
      status: 'refused',
      reason: 'account_admin_required',
    })

    await expect(call()).resolves.toEqual({
      status: 'refused',
      reason: 'account_admin_required',
    })
    expect(mocks.probeHistory).toHaveBeenCalledWith(expect.objectContaining({ actor }))
    expect(mocks.disableResponseCaching).toHaveBeenCalledTimes(1)
  })
})

describe('getPropertyGoogleSearchWords', () => {
  const callWords = (data: unknown) =>
    (
      getPropertyGoogleSearchWords as unknown as (o: {
        data: unknown
      }) => Promise<unknown>
    )({ data })

  it('turns response caching off before resolving the caller', async () => {
    mocks.resolveTenantContext.mockRejectedValue(new Error('no session'))

    await expect(callWords({ propertyId: PROPERTY_ID })).rejects.toThrow('no session')

    expect(mocks.disableResponseCaching).toHaveBeenCalledTimes(1)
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
