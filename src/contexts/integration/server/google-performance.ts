import { createServerFn } from '@tanstack/react-start'
import { getContainer } from '#/composition'
import { headersFromContext } from '#/shared/auth/headers'
import { resolveTenantContext } from '#/shared/auth/middleware'
import { catchUntagged } from '#/shared/auth/server-errors'
import { disableResponseCaching } from '#/shared/http/no-store.server'
import { propertyId } from '#/shared/domain/ids'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import {
  getPropertyGooglePerformanceInputSchema,
  getPropertyGooglePerformanceV2InputSchema,
  probeGooglePerformanceHistoryInputSchema,
  renewPropertyGooglePerformanceLeaseInputSchema,
} from '../performance/contracts'

export const getPropertyGooglePerformance = createServerFn({ method: 'GET' })
  .validator(getPropertyGooglePerformanceInputSchema)
  .handler(
    tracedHandler(
      async ({ data }) => {
        disableResponseCaching()
        const headers = await headersFromContext()
        const actor = await resolveTenantContext(headers)
        const getPerformance = getContainer().integrationPublicApi.performance.get
        if (!getPerformance) {
          return {
            status: 'unavailable',
            reason: 'integration_unavailable',
            action: null,
          } as const
        }

        try {
          return await getPerformance({
            propertyId: propertyId(data.propertyId),
            preset: data.preset,
            actor,
          })
        } catch (error) {
          throw catchUntagged(error)
        }
      },
      'GET',
      'integration.getPropertyGooglePerformance',
    ),
  )

/**
 * The Google page's read: a period (a preset or a month) and its comparison.
 * A comparison the period does not offer is refused here, since the address
 * already put it back to the period's default; whether Google reaches the
 * period is the read's answer (`period_out_of_range`).
 */
export const getPropertyGooglePerformanceV2 = createServerFn({ method: 'GET' })
  .validator(getPropertyGooglePerformanceV2InputSchema)
  .handler(
    tracedHandler(
      async ({ data }) => {
        disableResponseCaching()
        const headers = await headersFromContext()
        const actor = await resolveTenantContext(headers)
        const getPerformance = getContainer().integrationPublicApi.performance.getV2
        if (!getPerformance) {
          return {
            status: 'unavailable',
            reason: 'integration_unavailable',
            action: null,
          } as const
        }

        try {
          return await getPerformance({
            propertyId: propertyId(data.propertyId),
            period: data.period,
            compare: data.compare,
            actor,
          })
        } catch (error) {
          throw catchUntagged(error)
        }
      },
      'GET',
      'integration.getPropertyGooglePerformanceV2',
    ),
  )

export const renewPropertyGooglePerformanceLease = createServerFn({
  method: 'POST',
})
  .validator(renewPropertyGooglePerformanceLeaseInputSchema)
  .handler(
    tracedHandler(
      async ({ data }) => {
        disableResponseCaching()
        const headers = await headersFromContext()
        const actor = await resolveTenantContext(headers)
        const renewLease = getContainer().integrationPublicApi.performance.renewLease
        if (!renewLease) return { ok: false } as const

        try {
          return await renewLease({
            propertyId: propertyId(data.propertyId),
            leaseRef: data.leaseRef,
            actor,
          })
        } catch {
          return { ok: false } as const
        }
      },
      'POST',
      'integration.renewPropertyGooglePerformanceLease',
    ),
  )

/** TEMPORARY read-only history probe (Account Admin only); deleted with W1. */
export const probeGooglePerformanceHistory = createServerFn({ method: 'POST' })
  .validator(probeGooglePerformanceHistoryInputSchema)
  .handler(
    tracedHandler(
      async ({ data }) => {
        disableResponseCaching()
        const headers = await headersFromContext()
        const actor = await resolveTenantContext(headers)
        const probeHistory = getContainer().integrationPublicApi.performance.probeHistory
        if (!probeHistory) {
          return { status: 'unavailable', reason: 'integration_unavailable' } as const
        }

        try {
          return await probeHistory({ propertyId: propertyId(data.propertyId), actor })
        } catch (error) {
          throw catchUntagged(error)
        }
      },
      'POST',
      'integration.probeGooglePerformanceHistory',
    ),
  )
