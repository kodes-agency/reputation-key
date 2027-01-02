import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { useInboxRouteScope } from './-property-scope'

vi.mock('#/contexts/reputation/inbox/ui/page/use-inbox-scope-navigation', () => ({
  useInboxScopeNavigation: () => vi.fn(),
}))
vi.mock('#/routes/-queries/route-queries', () => ({
  propertiesQuery: { queryKey: ['properties'], queryFn: vi.fn() },
}))

it('offers the working properties, and says apart which ones were removed', () => {
  const seen = vi.fn<(scope: ReturnType<typeof useInboxRouteScope>) => void>()
  const client = new QueryClient()
  client.setQueryData(['properties'], {
    properties: [
      { id: 'a', name: 'Cedar Bay Lodge', lifecycleState: 'active' },
      { id: 'b', name: 'Rila Grand Hotel', lifecycleState: 'archived' },
    ],
  })
  const Inbox = () => {
    seen(useInboxRouteScope(null, true))
    return null
  }

  renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(Inbox)),
  )

  const [{ propertyScope }] = seen.mock.lastCall!
  expect(propertyScope.properties.map(({ id }) => id)).toEqual(['a'])
  expect(propertyScope.removed?.map(({ id }) => id)).toEqual(['b'])
})
