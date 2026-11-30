import { createServerFn } from '@tanstack/react-start'
import { getContainer } from '#/composition'
import { headersFromContext } from '#/shared/auth/headers'
import { resolveTenantContext } from '#/shared/auth/middleware'
import { catchUntagged } from '#/shared/auth/server-errors'
import { disableResponseCaching } from '#/shared/http/no-store.server'
import { propertyId } from '#/shared/domain/ids'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { getPropertyGoogleSearchWordsInputSchema } from '#/shared/google-contracts/google-search-words-contract'
import {
  getPropertyGooglePerformanceInputSchema,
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

/** The searches that showed a Property last month: same actor checks and lease as the daily figures. */
export const getPropertyGoogleSearchWords = createServerFn({ method: 'GET' })
  .validator(getPropertyGoogleSearchWordsInputSchema)
  .handler(
    tracedHandler(
      async ({ data }) => {
        disableResponseCaching()
        const headers = await headersFromContext()
        const actor = await resolveTenantContext(headers)
        const getSearchWords =
          getContainer().integrationPublicApi.performance.getSearchWords
        if (!getSearchWords) {
          return {
            status: 'unavailable',
            reason: 'integration_unavailable',
            action: null,
          } as const
        }

        try {
          return await getSearchWords({
            propertyId: propertyId(data.propertyId),
            ...(data.month === undefined ? {} : { month: data.month }),
            actor,
          })
        } catch (error) {
          throw catchUntagged(error)
        }
      },
      'GET',
      'integration.getPropertyGoogleSearchWords',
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
