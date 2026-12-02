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
  renewPropertyGooglePerformanceLeaseInputSchema,
} from '../performance/contracts'

/**
 * The Google page's read: a period (a preset or a month) and its comparison.
 * A comparison the period does not offer is refused here, since the address
 * already put it back to the period's default; whether Google reaches the
 * period is the read's answer (`period_out_of_range`).
 */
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
            period: data.period,
            compare: data.compare,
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
            ...(data.compare === undefined ? {} : { compare: data.compare }),
            ...(data.compareMonth === undefined
              ? {}
              : { compareMonth: data.compareMonth }),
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
