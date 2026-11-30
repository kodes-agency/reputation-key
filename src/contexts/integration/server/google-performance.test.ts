import { withStartContext } from '#/shared/testing/tanstack-start-als'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getPerformance: vi.fn(),
  getPerformanceV2: vi.fn(),
  renewLease: vi.fn(),
  resolveTenantContext: vi.fn(),
  setResponseHeader: vi.fn(),
}))

vi.mock('#/composition', () => ({
  getContainer: () => ({
    integrationPublicApi: {
      performance: {
        get: mocks.getPerformance,
        getV2: mocks.getPerformanceV2,
        renewLease: mocks.renewLease,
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
  getPropertyGooglePerformance,
  getPropertyGooglePerformanceV2,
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

  it('forwards the validated property, preset, and resolved tenant actor', async () => {
    const result = { status: 'ready', report: { preset: '30d' } }
    mocks.getPerformance.mockResolvedValue(result)

    await withStartContext(() =>
      getPropertyGooglePerformance({
        data: { propertyId: PROPERTY_ID, preset: '30d' },
      }),
    )
    expect(mocks.getPerformance).toHaveBeenCalledWith({
      propertyId: PROPERTY_ID,
      preset: '30d',
      actor,
    })
    expect(mocks.setResponseHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-store, max-age=0',
    )
  })

  it.each([
    ['28d', 'previous'],
    ['175d', 'last_year'],
    ['2026-10', 'month_before'],
    ['2025-11', 'last_year'],
  ] as const)(
    'forwards %s against %s with the resolved tenant actor, uncached',
    async (period, compare) => {
      mocks.getPerformanceV2.mockResolvedValue({ status: 'ready', data: {} })

      await withStartContext(() =>
        getPropertyGooglePerformanceV2({
          data: { propertyId: PROPERTY_ID, period, compare },
        }),
      )
      expect(mocks.getPerformanceV2).toHaveBeenCalledWith({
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
