import { QueryClient } from '@tanstack/react-query'
import { shellContextKeys } from '#/shared/queries/shell-context-cache'
import { createKeys } from '#/shared/queries/query-keys'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  home: vi.fn(),
  session: vi.fn(),
  organization: vi.fn(),
  properties: vi.fn(),
  ensure: vi.fn(),
}))
vi.mock('#/shared/auth/auth.functions', () => ({
  getSession: mocks.session,
  ensureActiveOrg: mocks.ensure,
}))
vi.mock('#/contexts/property/server/properties', () => ({
  listProperties: mocks.properties,
}))
vi.mock('#/contexts/identity/server/staff-self', () => ({
  getMyStaffHome: mocks.home,
  getMyCode: vi.fn(),
  acknowledgeStaffNotice: vi.fn(),
}))
vi.mock('#/contexts/identity/server/organizations.query', () => ({
  getActiveOrganization: mocks.organization,
}))
vi.mock('#/contexts/reporting/server/staff-self-results', () => ({
  getMyResults: vi.fn(),
  getMyGoals: vi.fn(),
  getMyColleagues: vi.fn(),
}))
vi.mock('#/contexts/identity/server/staff-self-account', () => ({
  changeMyStaffPassword: vi.fn(),
  submitMyStaffFeedback: vi.fn(),
  listMyStaffFeedback: vi.fn(),
}))
import { staffHomeEntry } from './-staff-home-entry'
import { signInDestination } from './-sign-in-destination'
import { validateStaffHomeSearch } from '#/shared/routing/staff-home-search'
import { staffHomeFns } from './-staff-home-fns'
import { Route as MyRoute } from './my'
import { Route as MyCodeRoute } from './_authenticated/my-code'
import { Route as MyLazy } from './my.lazy'
import { Route as MyCodeLazy } from './_authenticated/my-code.lazy'
import { ServerFunctionError } from '#/shared/auth/server-function-error'

const home = { participations: [{ participationId: 'own' }] }
beforeEach(() => {
  vi.resetAllMocks()
  mocks.session.mockResolvedValue({ user: { id: 'polly' } })
  mocks.home.mockResolvedValue(home)
})
describe('staff routes', () => {
  it('lands a staff sign-in on my and keeps managers in their workspace', async () => {
    mocks.organization.mockResolvedValue({ availability: 'staff' })
    expect(await signInDestination()).toEqual({ to: '/my' })
    mocks.organization.mockResolvedValue({ availability: 'available' })
    expect(await signInDestination()).toEqual({ to: '/properties' })
    mocks.organization.mockRejectedValue(
      new ServerFunctionError('AuthError', 'Staff login', 'beta_role_inactive', 403),
    )
    expect(await signInDestination()).toEqual({ to: '/my' })
  })
  it('opens the only working property for a manager with a personal code', async () => {
    mocks.organization.mockResolvedValue({
      availability: 'available',
      organization: { hasPersonalPortal: true },
      role: 'PropertyManager',
    })
    const hotel = { id: 'harbor', lifecycleState: 'active' }
    mocks.properties.mockResolvedValue({
      properties: [hotel, { id: 'retired', lifecycleState: 'archived' }],
    })
    expect(await signInDestination()).toEqual({
      to: '/properties/$propertyId',
      params: { propertyId: 'harbor' },
    })
    mocks.properties.mockResolvedValue({
      properties: [hotel, { id: 'annex', lifecycleState: 'suspended' }],
    })
    expect(await signInDestination()).toEqual({ to: '/properties' })
    mocks.properties.mockResolvedValue({ properties: [] })
    expect(await signInDestination()).toEqual({ to: '/properties' })
  })
  it('makes no manager reads for staff, pending invitations, or a suspended organization', async () => {
    for (const availability of ['staff', 'available', 'suspended']) {
      mocks.organization.mockResolvedValue({ availability, organization: null })
      await signInDestination()
    }
    expect(mocks.properties).not.toHaveBeenCalled()
  })
  it('returns a signed-out arrival through login with the full return path', async () => {
    mocks.session.mockResolvedValue(null)
    await expect(staffHomeEntry('/my?tab=results')).rejects.toMatchObject({
      options: { to: '/login', search: { redirect: '/my?tab=results' } },
    })
    expect(mocks.home).not.toHaveBeenCalled()
  })
  it('refuses missing staff access and a capability that is off', async () => {
    for (const code of ['forbidden', 'capability_disabled']) {
      mocks.home.mockRejectedValue(
        new ServerFunctionError('AuthError', 'Not available', code, 403),
      )
      await expect(staffHomeEntry('/my')).rejects.toMatchObject({
        options: { to: '/unavailable' },
      })
    }
  })
  it('keeps an unassigned manager in the shell and never invents a staff pass', async () => {
    const guard = MyCodeRoute.options.beforeLoad
    if (!guard) throw new Error('My code needs an entry guard')
    const request = () => guard({ location: { href: '/my-code' } } as never)
    const refusal = {
      routeId: '/_authenticated',
      data: { cause: 'role', title: 'My code', back: 'properties' },
    }
    mocks.home.mockResolvedValueOnce({ participations: [] })
    await expect(request()).rejects.toMatchObject(refusal)
    mocks.home.mockRejectedValueOnce(
      new ServerFunctionError('AuthError', 'No active personal portal', 'forbidden', 403),
    )
    await expect(request()).rejects.toMatchObject(refusal)
    mocks.home.mockRejectedValueOnce(
      new ServerFunctionError('AuthError', 'Not signed in', 'unauthorized', 401),
    )
    await expect(request()).rejects.toMatchObject({
      options: { to: '/login', search: { redirect: '/my-code' } },
    })
  })
  it('keeps an infrastructure failure available for retry', async () => {
    const error = new Error('database down')
    mocks.home.mockRejectedValue(error)
    await expect(staffHomeEntry('/my')).rejects.toBe(error)
  })
  it('opens a manager personal code through the same owned home read', async () => {
    expect(await staffHomeEntry('/my-code')).toEqual({
      staffHome: home,
      staffUserId: 'polly',
    })
    const beforeLoad = MyCodeRoute.options.beforeLoad
    if (!beforeLoad) throw new Error('My code needs an entry guard')
    expect(await beforeLoad({ location: { href: '/my-code' } } as never)).toEqual({
      staffHome: home,
      staffUserId: 'polly',
    })
  })
  it('leaves Compare off out of the address on both staff routes', () => {
    for (const route of [MyRoute, MyCodeRoute]) {
      const [middleware] = route.options.search?.middlewares ?? []
      const search = { p: 'a', tab: 'results', period: 'week', compare: false }
      const off = middleware?.({ search, next: (s: unknown) => s } as never)
      expect(off).not.toHaveProperty('compare')
      expect(off).toMatchObject({ tab: 'results', period: 'week' })
      const on = middleware?.({
        search: { ...search, compare: true },
        next: (s: unknown) => s,
      } as never)
      expect(on).toMatchObject({ compare: true })
    }
  })
  it('keeps feature code lazy and the manifest on my alone', () => {
    expect(MyRoute.options.validateSearch).toBe(validateStaffHomeSearch)
    expect(MyCodeRoute.options.validateSearch).toBe(validateStaffHomeSearch)
    expect(MyRoute.options.head?.({} as never)).toMatchObject({
      links: expect.arrayContaining([{ rel: 'manifest', href: '/staff.webmanifest' }]),
    })
    expect(MyCodeRoute.options.head).toBeUndefined()
    expect(MyRoute.options.head?.({} as never)).toMatchObject({
      links: expect.arrayContaining([
        { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
      ]),
    })
    expect(MyRoute.options.head?.({} as never)).toMatchObject({
      meta: expect.arrayContaining([
        {
          name: 'viewport',
          content: 'width=device-width, initial-scale=1, viewport-fit=cover',
        },
      ]),
    })
    expect(MyLazy.options.component).toBeTypeOf('function')
    expect(MyCodeLazy.options.component).toBeTypeOf('function')
    expect(staffHomeFns.getMyStaffHome).toBe(mocks.home)
  })
})

it('remembers browser entry checks for thirty seconds under the signed-in person', async () => {
  vi.stubGlobal('document', {})
  try {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await staffHomeEntry('/my', client)
    await staffHomeEntry('/my?tab=results&period=week&p=own', client)
    expect(mocks.session).toHaveBeenCalledOnce()
    expect(mocks.home).toHaveBeenCalledOnce()
    client.setQueryData(shellContextKeys.session(), { user: { id: 'another-person' } })
    await staffHomeEntry('/my', client)
    expect(mocks.home).toHaveBeenCalledTimes(2)
    client.invalidateQueries({
      queryKey: createKeys({
        userId: 'another-person',
        organizationId: null,
      }).staffSelfKeys.home('another-person'),
    })
    mocks.home.mockRejectedValue(
      new ServerFunctionError('AuthError', 'Removed', 'forbidden', 403),
    )
    await expect(staffHomeEntry('/my', client)).rejects.toMatchObject({
      options: { to: '/unavailable' },
    })
    client.clear()
  } finally {
    vi.unstubAllGlobals()
  }
})
