import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { z } from 'zod/v4'
import {
  merchantAiOverviewQuery,
  organizationAiSpendQuery,
} from '#/routes/-queries/route-queries'
import { createRouteHarness } from '#/routes/route-harness'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { Route } from './ai'

const PROPERTY_ID = '0b9d7c1a-3e5f-4b2a-8c6d-1e2f3a4b5c6d'

/** The route's search schema, as the router calls it. */
const search = Route.options.validateSearch as z.ZodType<{ propertyId?: string }>

describe('AI overview address', () => {
  it('reads the property an old link named, to send it on to that property', () => {
    expect(search.parse({ propertyId: PROPERTY_ID })).toEqual({ propertyId: PROPERTY_ID })
  })

  // An old link whose property id cannot be read still opens the overview.
  it('drops a property id it cannot read instead of failing the page', () => {
    expect(search.parse({ propertyId: 'abc' })).toEqual({})
    expect(search.parse({ propertyId: 42 })).toEqual({})
  })
})

const spend = {
  monthStartEpochMillis: Date.parse('2026-09-01T00:00:00Z'),
  settledMicros: 3_420_000,
  reservedMicros: 60_000,
  capMicros: 50_000_000,
}

async function openOverview() {
  const { provide, context, queryClient } = await createRouteHarness({
    authz: {
      effectivePermissions: ['property.read', 'ai.manage'],
      scopeByPermission: {},
    },
  })
  const overview = merchantAiOverviewQuery(tenantScope(context))
  queryClient.setQueryData([...overview.queryKey], {
    properties: [
      {
        propertyId: PROPERTY_ID,
        propertyName: 'Pine Lodge',
        state: 'disabled',
        capabilities: [],
        noticeVersion: null,
        reconsentRequired: false,
        decisionDeferredAt: null,
        googleBindingActive: true,
      },
    ],
  })
  const component = Route.options.component
  if (!component) throw new Error('Missing AI overview page')
  const render = () => renderToStaticMarkup(provide(createElement(component)))
  const read = vi.fn(async () => spend)
  const refresh = () =>
    queryClient.fetchQuery({
      ...organizationAiSpendQuery,
      queryFn: read,
      retryDelay: 0,
      staleTime: 0,
    })
  async function fail(error: Error) {
    read.mockRejectedValue(error)
    await expect(refresh()).rejects.toBe(error)
  }
  return { render, refresh, fail }
}

describe('AI overview monthly spend', () => {
  it('keeps the previous amount and limit when a background refresh fails temporarily', async () => {
    const { render, refresh, fail } = await openOverview()
    await refresh()
    const first = render()
    expect(first).toContain('$3.42')
    expect(first).toContain('$50')
    await fail(new Error('offline'))
    const after = render()
    expect(after).toContain('$3.42')
    expect(after).toContain('$50')
  })

  it('offers retry on the first failure without hiding the property', async () => {
    const { render, fail } = await openOverview()
    await fail(new Error('offline'))
    const page = render()
    expect(page).toContain('Try again')
    expect(page).toContain('Pine Lodge')
  })

  it('withdraws the spend after losing access, even if the next retry fails temporarily', async () => {
    const { render, refresh, fail } = await openOverview()
    await refresh()
    expect(render()).toContain('$3.42')
    await fail(
      new ServerFunctionError('AuthError', 'Unavailable', 'permission_denied', 403),
    )
    expect(render()).not.toContain('$3.42')
    await fail(new Error('offline'))
    expect(render()).not.toContain('$3.42')
  })
})
