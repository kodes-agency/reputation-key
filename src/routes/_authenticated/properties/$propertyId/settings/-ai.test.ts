import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { MERCHANT_AI_NOTICE } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import {
  deferMerchantAiDecisionFn,
  enableMerchantAiFn,
} from '#/contexts/identity/server/merchant-ai'
import { propertyQuery } from '#/routes/-queries/route-queries'
import { createRouteHarness } from '#/routes/route-harness'
import { propertyKeys } from '#/shared/queries/query-keys'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { merchantAiAuthorizationQuery } from '../-settings-queries'
import { Route } from './ai'

vi.mock('#/components/hooks/use-action-mutation', async (original) => {
  const actual = await original<typeof import('#/components/hooks/use-action-mutation')>()
  return { ...actual, useActionMutation: vi.fn(actual.useActionMutation) }
})

afterEach(() => {
  vi.restoreAllMocks()
})

const keysRefreshedAfter = (command: unknown) =>
  vi.mocked(useActionMutation).mock.calls.find(([fn]) => fn === command)?.[1]
    ?.invalidateKeys

it('puts the AI decision off from the page every "Decide on AI" link opens', async () => {
  const { provide, context, queryClient } = await createRouteHarness()
  queryClient.setQueryData([...propertyQuery('a').queryKey], {
    property: { id: 'a', name: 'Harbor Hotel', googleBindingState: 'active' },
  })
  queryClient.setQueryData(
    [...merchantAiAuthorizationQuery(tenantScope(context), 'a').queryKey],
    {
      notice: MERCHANT_AI_NOTICE,
      authorization: {
        propertyId: 'a',
        state: 'disabled',
        capabilities: [],
        stateVersion: 0,
        decisionDeferredAt: null,
      },
    },
  )
  vi.spyOn(Route, 'useParams').mockReturnValue({ propertyId: 'a' })
  const component = Route.options.component
  if (!component) throw new Error('Missing AI settings page')

  expect(renderToStaticMarkup(provide(createElement(component)))).toContain('>Not now<')

  // The step is read on the setup page, in the property list and in the AI overview.
  const refreshed = keysRefreshedAfter(deferMerchantAiDecisionFn)
  expect(refreshed).toContainEqual(propertyKeys.setup('a'))
  expect(refreshed).toContainEqual(propertyKeys.setupSummaries())
  expect(refreshed).toEqual(keysRefreshedAfter(enableMerchantAiFn))
})
