// The history probe's server function: it must never be cached, and what the
// use case answers for a caller who is not an Account Admin reaches the caller.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000001'

const mocks = vi.hoisted(() => ({
  disableResponseCaching: vi.fn(),
  resolveTenantContext: vi.fn(),
  probeHistory: vi.fn(),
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
    integrationPublicApi: { performance: { probeHistory: mocks.probeHistory } },
  }),
}))

import { probeGooglePerformanceHistory } from './google-performance'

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
