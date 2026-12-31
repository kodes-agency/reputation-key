// The Guest voice route: its permission, its search, and its loader, which reads the
// range the address names once through the shared page reader (contract marker, reader
// scope) and throws only a refusal of access; any other failure, an answer from another
// release included, stays on the query for the page to show.
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as PermissionsModule from '#/shared/domain/permissions'
import {
  GUEST_VOICE_CONTRACT,
  guestVoicePageKey,
} from '#/contexts/ai/guest-voice/contracts'
import { PROPERTY_ID } from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-build'
import { HAMPTON_READ } from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'

const server = vi.hoisted(() => ({ page: vi.fn() }))
const permissions = vi.hoisted(() => ({ can: vi.fn(() => true) }))

vi.mock('./-guest-voice-fns', () => ({
  guestVoiceFns: {
    getGuestVoicePage: server.page,
    getGuestVoiceDetail: vi.fn(),
    getGuestVoiceGoogle: vi.fn(),
  },
}))
vi.mock('#/shared/domain/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof PermissionsModule>()),
  can: permissions.can,
}))

import { propertyGuestsSearchSchema, Route } from './guests'

const READER = { readerId: 'user-1', organizationId: 'organization-1' }
const DISABLED = { contract: GUEST_VOICE_CONTRACT, status: 'disabled' }

let client: QueryClient

function load(
  search: object,
  organization: { id: string } | null = { id: 'organization-1' },
) {
  const loader = Route.options.loader
  if (typeof loader !== 'function')
    throw new Error('Guest voice route must define a loader')
  return loader({
    params: { propertyId: PROPERTY_ID },
    location: { search },
    context: {
      queryClient: client,
      user: { id: READER.readerId },
      activeOrganization: organization,
    },
  } as never)
}

const failure = (status: number, extra: object = {}) =>
  Object.assign(new Error(`failed ${status}`), { status, ...extra })

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  permissions.can.mockReset()
  permissions.can.mockReturnValue(true)
  server.page.mockReset()
  server.page.mockResolvedValue(structuredClone(HAMPTON_READ))
})

describe('Guest voice route', () => {
  it('uses the CORE dashboard permission and answers in the shell when it is denied', async () => {
    const beforeLoad = Route.options.beforeLoad
    if (!beforeLoad) throw new Error('Guest voice route must define beforeLoad')

    permissions.can.mockReturnValue(false)
    await expect(
      Promise.resolve().then(() =>
        beforeLoad({ context: { role: 'PropertyManager' } } as never),
      ),
    ).rejects.toMatchObject({
      // The denial is explained in the app shell, with the properties list (which
      // every role that reaches this route can read) as the way back.
      routeId: '/_authenticated',
      data: { cause: 'role', title: 'Customer voice', back: 'properties' },
    })
    expect(permissions.can).toHaveBeenCalledWith('PropertyManager', 'dashboard.read')
  })

  it('opens on the automatic window and retains each preset a reader can choose', () => {
    expect(propertyGuestsSearchSchema.parse({})).toEqual({ range: 'auto' })
    expect(propertyGuestsSearchSchema.parse({ range: 'invalid' })).toEqual({
      range: 'auto',
    })
    // The old numeric vocabulary is not accepted, so a stale `/insights?range=90`
    // link falls back to the default rather than half-parsing.
    expect(propertyGuestsSearchSchema.parse({ range: 90 })).toEqual({ range: 'auto' })
    for (const range of ['auto', '30d', '90d', '180d', '365d', 'all'] as const) {
      expect(propertyGuestsSearchSchema.parse({ range })).toEqual({ range })
    }
  })

  it('reads the range the URL names, not a loader dependency', () => {
    // The range is not a dependency: a new range must not be a new route match,
    // which would swap the page for its skeleton under the range control.
    expect(Route.options.loaderDeps).toBeUndefined()
  })
})

describe('the Guest voice loader', () => {
  it.each([undefined, 'auto', 'all', 'bad', '30d'])(
    'uses the pinned dates for a %s range in both loader and page, including across daylight saving',
    async (range) => {
      const dates = { startLocalDate: '2026-03-10', endLocalDate: '2026-04-08' }
      const search = { dates, range, detail: 'open:other:health' }
      server.page.mockResolvedValue(DISABLED)
      expect(propertyGuestsSearchSchema.parse(search)).toEqual({
        ...search,
        range: '30d',
      })
      await load(search)
      expect(server.page).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ range: '30d', dates }),
        }),
      )
      expect(
        client.getQueryData(
          guestVoicePageKey({
            ...READER,
            propertyId: PROPERTY_ID,
            range: '30d',
            dates,
          }),
        ),
      ).toEqual({ readNumber: 1, page: DISABLED })
    },
  )

  it.each([
    {
      range: 'auto',
      dates: { startLocalDate: '2026-03-10', endLocalDate: '2026-04-07' },
    },
    { range: '90d', dates: { startLocalDate: '2026-03-10', endLocalDate: '2026-04-08' } },
    { range: '30d', dates: { startLocalDate: '2026-02-29', endLocalDate: '2026-03-30' } },
    { range: '30d', dates: 'malformed' },
    { range: '30d', dates: null },
  ])('allows recovery without fetching evidence for %o', async (input) => {
    const search = { ...input, detail: 'open:other:health' }
    expect(propertyGuestsSearchSchema.parse(search)).toEqual({
      range: 'auto',
      dates: null,
    })
    await load(search)
    expect(server.page).not.toHaveBeenCalled()
    await load({})
    expect(server.page).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { propertyId: PROPERTY_ID, range: 'auto', contract: GUEST_VOICE_CONTRACT },
      }),
    )
  })

  it('reads the range the URL names once, with the contract marker, and primes nothing else', async () => {
    server.page.mockResolvedValue(DISABLED)
    await load({ range: '180d' })
    expect(server.page).toHaveBeenCalledOnce()
    expect(server.page).toHaveBeenCalledWith({
      data: { propertyId: PROPERTY_ID, range: '180d', contract: GUEST_VOICE_CONTRACT },
      signal: expect.any(AbortSignal),
    })
    const keys = client
      .getQueryCache()
      .getAll()
      .map((query) => query.queryKey)
    expect(keys).toEqual([
      guestVoicePageKey({ ...READER, propertyId: PROPERTY_ID, range: '180d' }),
    ])
    expect(client.getQueryData(keys[0]!)).toEqual({ readNumber: 1, page: DISABLED })
  })

  it.each([{}, { range: 'all' }, { range: 'weekly' }, { range: 90 }])(
    'reads the automatic window when the URL names %o',
    async (search) => {
      await load(search)
      expect(server.page).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ range: 'auto' }),
        }),
      )
      expect(
        client.getQueryData(
          guestVoicePageKey({ ...READER, propertyId: PROPERTY_ID, range: 'auto' }),
        ),
      ).toMatchObject({ readNumber: 1, page: { status: 'ready' } })
    },
  )

  it('throws a refusal of access to the route', async () => {
    server.page.mockRejectedValue(failure(403))
    await expect(load({})).rejects.toMatchObject({ status: 403 })
  })

  it.each([
    ['a server failure', () => Promise.reject(failure(500))],
    ['a timeout', () => Promise.reject(failure(504))],
    ['a stale client', () => Promise.reject(failure(409, { code: 'stale_client' }))],
    ['an unmarked success', () => Promise.resolve({ status: 'ready' })],
  ])('leaves %s on the query for the page, never the route', async (_, answer) => {
    server.page.mockImplementation(answer)
    await expect(load({})).resolves.toBeUndefined()
    const key = guestVoicePageKey({ ...READER, propertyId: PROPERTY_ID, range: 'auto' })
    expect(client.getQueryState(key)).toMatchObject({ status: 'error', data: undefined })
    expect(server.page).toHaveBeenCalledOnce()
  })

  it('reads nothing outside an Organization', async () => {
    await load({}, null)
    expect(server.page).not.toHaveBeenCalled()
    expect(client.getQueryCache().getAll()).toHaveLength(0)
  })
})
