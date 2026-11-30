// The history probe is reachable only for an Account Admin who asked for it with
// `?probe=history`: the route decides, and the page draws the panel only when
// it is handed the probe.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  role: 'AccountAdmin',
  probe: 'history' as string | undefined,
  pageProps: vi.fn<(props: { historyProbe: unknown }) => void>(),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (options: unknown) => ({
      options,
      useParams: () => ({ propertyId: 'p-1' }),
      useSearch: () => ({ period: '28d', compare: 'previous', probe: state.probe }),
      useRouteContext: () => ({ role: state.role }),
      useNavigate: () => vi.fn(),
    }),
  }
})
vi.mock('#/contexts/integration/server/google-performance', () => ({
  getPropertyGooglePerformance: vi.fn(),
  renewPropertyGooglePerformanceLease: vi.fn(),
  probeGooglePerformanceHistory: 'the-probe',
}))
vi.mock('#/routes/-queries/route-queries', async () => {
  const { queryOptions } = await import('@tanstack/react-query')
  return {
    propertyQuery: (id: string) =>
      queryOptions({
        queryKey: ['test', 'property', id],
        queryFn: () => ({ property: { id, name: 'The Harbour' } }),
        staleTime: Infinity,
      }),
  }
})
vi.mock('#/contexts/integration/performance/ui/property-google-page', () => ({
  PropertyGooglePage: (props: { historyProbe: unknown }) => {
    state.pageProps(props)
    return null
  },
}))

import { propertyQuery } from '#/routes/-queries/route-queries'
import { Route } from './google'

async function renderRoute() {
  const client = new QueryClient()
  await client.fetchQuery(propertyQuery('p-1'))
  const component = Route.options.component
  if (!component) throw new Error('the Google route has no component')
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(component)),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  state.role = 'AccountAdmin'
  state.probe = 'history'
})

describe('the Google route and the history probe', () => {
  it('gives the page the probe to an Account Admin on ?probe=history', async () => {
    await renderRoute()
    expect(state.pageProps).toHaveBeenCalledWith(
      expect.objectContaining({ historyProbe: 'the-probe' }),
    )
  })

  it('gives a non-admin no probe even with ?probe=history', async () => {
    state.role = 'PropertyManager'
    await renderRoute()
    expect(state.pageProps).toHaveBeenCalledWith(
      expect.objectContaining({ historyProbe: null }),
    )
  })

  it('gives an Account Admin no probe without the search parameter', async () => {
    state.probe = undefined
    await renderRoute()
    expect(state.pageProps).toHaveBeenCalledWith(
      expect.objectContaining({ historyProbe: null }),
    )
  })
})
