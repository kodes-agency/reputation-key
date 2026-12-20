// The Guest voice route as the server renders it, after its loader. Only completed
// answers reach the browser (errors never do), so an ordinary failure of the loader's
// read must draw the same loading placeholder the browser starts from, which then reads
// for itself; a completed answer is drawn as read. A refusal is the loader's to throw.
//
// The route component is rendered once on the server renderer (the unit project has no
// DOM) over a real QueryClient the loader filled. The router, the property read, the
// tenant and the page itself stand outside.
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import {
  environmentManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GUEST_VOICE_CONTRACT } from '#/contexts/ai/guest-voice/contracts'
import { PROPERTY_ID } from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-build'
import { HAMPTON_READ } from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'
import type { PropertyGuestVoicePage } from '#/contexts/ai/guest-voice/ui/property-guest-voice-page'

type PageProps = Parameters<typeof PropertyGuestVoicePage>[0]

const page = vi.hoisted(() => ({
  /** The range in the address bar. */
  range: 'auto',
  read: vi.fn(),
  drawn: vi.fn<(props: unknown) => void>(),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (options: unknown) => ({
      options,
      useParams: () => ({ propertyId: PROPERTY_ID }),
      useSearch: () => ({ range: page.range }),
      useNavigate: () => vi.fn(),
    }),
  }
})
vi.mock('./-guest-voice-fns', () => ({
  guestVoiceFns: {
    getGuestVoicePage: page.read,
    getGuestVoiceDetail: vi.fn(),
    getGuestVoiceGoogle: vi.fn(),
  },
}))
vi.mock('#/shared/hooks/useTenantScope', () => ({
  useTenantScope: () => ({ userId: 'user-1', organizationId: 'organization-1' }),
}))
vi.mock('./goals/-rating-goal-queries', async () => {
  const { queryOptions } = await import('@tanstack/react-query')
  return {
    ratingGoalCardQuery: (propertyId: string) =>
      queryOptions({ queryKey: ['test', 'goal', propertyId], queryFn: () => null }),
  }
})
vi.mock('#/routes/-queries/route-queries', async () => {
  const { queryOptions } = await import('@tanstack/react-query')
  return {
    propertyQuery: (propertyId: string) =>
      queryOptions({
        queryKey: ['test', 'property', propertyId],
        queryFn: () => ({ property: { name: 'The Harbour' } }),
        staleTime: Infinity,
      }),
  }
})
vi.mock('#/contexts/ai/guest-voice/ui/property-guest-voice-page', () => ({
  PropertyGuestVoicePage: (props: unknown) => {
    page.drawn(props)
    return null
  },
}))

import { propertyQuery } from '#/routes/-queries/route-queries'
import { Route } from './guests'

let client: QueryClient

beforeEach(async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await client.query(propertyQuery(PROPERTY_ID))
  page.range = 'auto'
  environmentManager.setIsServer(() => true)
})

afterEach(() => {
  environmentManager.setIsServer(() => typeof window === 'undefined')
  client.clear()
  vi.clearAllMocks()
})

async function load() {
  const loader = Route.options.loader
  if (typeof loader !== 'function')
    throw new Error('Guest voice route must define a loader')
  await loader({
    params: { propertyId: PROPERTY_ID },
    location: { search: { range: page.range } },
    context: {
      queryClient: client,
      user: { id: 'user-1' },
      activeOrganization: { id: 'organization-1' },
    },
  } as never)
}

function renderRoute(): PageProps {
  const component = Route.options.component
  if (!component) throw new Error('the Guest voice route has no component')
  renderToString(createElement(QueryClientProvider, { client }, createElement(component)))
  expect(page.drawn).toHaveBeenCalledOnce()
  return page.drawn.mock.calls[0]![0] as PageProps
}

describe('the Guest voice route rendered on the server', () => {
  it.each([
    ['a server failure', Object.assign(new Error('failed'), { status: 500 })],
    ['a timeout', Object.assign(new Error('timed out'), { status: 504 })],
  ])(
    'draws the loading placeholder the browser starts from after %s',
    async (_, error) => {
      page.read.mockRejectedValue(error)
      await load()
      expect(renderRoute().content).toEqual({ kind: 'loading' })
    },
  )

  it('draws what the loader read', async () => {
    page.read.mockResolvedValue(structuredClone(HAMPTON_READ))
    await load()
    const { content } = renderRoute()
    expect(content).toMatchObject({
      kind: 'read',
      view: { read: { status: 'ready' }, newerSearchRefusal: false },
    })
  })

  it('draws the disabled answer with its settings action', async () => {
    page.read.mockResolvedValue({ contract: GUEST_VOICE_CONTRACT, status: 'disabled' })
    await load()
    expect(renderRoute().content).toEqual({ kind: 'disabled' })
  })

  it('draws the loading placeholder while the range the reader chose is unread', () => {
    page.range = '90d'
    expect(renderRoute().content).toEqual({ kind: 'loading' })
    expect(page.read).not.toHaveBeenCalled()
  })
})
