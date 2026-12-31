import { act, createElement, useEffect, useState, type ComponentProps } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { createKeys } from '#/shared/queries/query-keys'
import { StaffHome } from './staff-home'
import { STAFF_HOME_FIXTURE, STAFF_HOME_FNS } from './staff-home-fixtures'
import { StaffResults } from './staff-results'
import type { StaffHomeView } from './staff-home-view'
import type { StaffHomeData, StaffHomeSearch } from './types'

const { staffSelfKeys } = createKeys({ userId: 'polly', organizationId: null })

const drawn = vi.hoisted(() => ({
  view: vi.fn(),
  notice: vi.fn(),
  invalidate: vi.fn(),
  error: vi.fn(),
  results: vi.fn(),
  list: vi.fn(),
}))
vi.mock('./staff-surface', () => ({
  StaffSurface: ({ children }: { children: unknown }) => children,
}))
vi.mock('./staff-home-view', () => ({
  StaffHomeView: (props: ComponentProps<typeof StaffHomeView>) => {
    drawn.view(props)
    return props.search.tab === 'results'
      ? createElement(StaffResults, {
          participation: props.participation,
          period: props.search.period,
          fns: props.fns,
          onPeriod: () => undefined,
        })
      : null
  },
}))
vi.mock('#/components/ui/control-size', () => ({ ControlSize: () => null }))
vi.mock('#/components/ui/skeleton', () => ({ Skeleton: () => null }))
vi.mock('./staff-results-view', () => ({
  StaffResultsView: ({ results }: { results: unknown }) => {
    drawn.results(results)
    return null
  },
  StaffGoals: () => null,
  StaffColleagues: () => {
    useEffect(() => {
      drawn.list(true)
      return () => {
        drawn.list(false)
      }
    }, [])
    return null
  },
}))
vi.mock('./staff-notice', () => ({
  StaffNotice: (props: unknown) => {
    drawn.notice(props)
    return null
  },
}))
vi.mock('#/components/ui/region-error', () => ({
  RegionError: (props: unknown) => {
    drawn.error(props)
    return null
  },
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ invalidate: drawn.invalidate }),
}))
const root = setupHookRoot()
async function mount({
  acknowledged = true,
  p = 'stale-id',
  navigation,
  colleagueListEnabled = false,
}: {
  acknowledged?: boolean
  p?: string
  navigation?: Promise<void>
  colleagueListEnabled?: boolean
} = {}) {
  vi.clearAllMocks()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const home = {
    ...STAFF_HOME_FIXTURE,
    participations: [
      ...STAFF_HOME_FIXTURE.participations,
      ...(navigation
        ? [
            {
              ...STAFF_HOME_FIXTURE.participations[0]!,
              participationId: 'other',
              propertyName: 'Spa',
            },
          ]
        : []),
    ].map((row) => ({
      ...row,
      noticeAcknowledged: acknowledged,
      colleagueListEnabled,
    })),
  }
  const getMyStaffHome = vi.fn().mockResolvedValue(home)
  const getMyColleagues = vi.fn().mockResolvedValue({
    colleagues: [{ displayName: 'Alex', scans: 4, isYou: false }],
  })
  const acknowledgeStaffNotice = vi.fn().mockImplementation(async () => {
    getMyStaffHome.mockResolvedValue({
      ...home,
      participations: home.participations.map((row) => ({
        ...row,
        noticeAcknowledged: true,
      })),
    })
    return { acknowledged: true }
  })
  function Screen() {
    const [search, setSearch] = useState<StaffHomeSearch>({
      p,
      tab: 'code',
      period: 'month',
      compare: false,
    })
    return createElement(StaffHome, {
      home,
      userId: 'polly',
      search,
      onSearch: async (next) => {
        if (navigation) await navigation
        setSearch(next)
      },
      fns: { ...STAFF_HOME_FNS, getMyStaffHome, acknowledgeStaffNotice, getMyColleagues },
    })
  }
  await root.render(createElement(QueryClientProvider, { client }, createElement(Screen)))
  return { client, getMyStaffHome, acknowledgeStaffNotice, getMyColleagues }
}
it('gates all everyday content behind notice acknowledgement', async () => {
  const { acknowledgeStaffNotice } = await mount({ acknowledged: false })
  expect(drawn.view).not.toHaveBeenCalled()
  await act(async () => drawn.notice.mock.lastCall![0].onAccept())
  await root.flush()
  expect(acknowledgeStaffNotice).toHaveBeenCalledOnce()
  expect(drawn.view).toHaveBeenCalled()
})
it('uses an owned participation for stale p and switches tabs through URL state', async () => {
  await mount()
  const props = drawn.view.mock.lastCall![0]
  expect(props.participation.participationId).toBe(
    STAFF_HOME_FIXTURE.participations[0]!.participationId,
  )
  await act(async () => props.onSearch({ ...props.search, tab: 'results' }))
  expect(drawn.view.mock.lastCall![0].search.tab).toBe('results')
})
it('hides the pass while a switch is pending and refreshes the destination code', async () => {
  let arrive = () => {}
  const navigation = new Promise<void>((resolve) => {
    arrive = resolve
  })
  const { client } = await mount({
    p: STAFF_HOME_FIXTURE.participations[0]!.participationId,
    navigation,
  })
  const otherPass = staffSelfKeys.codeVersion('other', 1)
  client.setQueryData(otherPass, { state: 'live', qr: 'obsolete' })
  const previous = drawn.view.mock.lastCall![0]
  await act(async () => {
    void previous.onSearch({ ...previous.search, p: 'other' })
  })
  expect(drawn.view.mock.lastCall![0].switching).toBe(true)
  expect(client.getQueryData(otherPass)).toBeUndefined()
  await act(async () => arrive())
  await root.flush()
  expect(drawn.view.mock.lastCall![0].participation.propertyName).toBe('Spa')
  expect(drawn.view.mock.lastCall![0].switching).toBe(false)
  client.clear()
})
it('hides the pass during route revalidation when a cached staff read is refused', async () => {
  const { client, getMyStaffHome } = await mount()
  drawn.invalidate.mockImplementationOnce(() => new Promise(() => {}))
  getMyStaffHome.mockRejectedValue({ status: 403 })
  await act(async () => client.refetchQueries({ queryKey: staffSelfKeys.home('polly') }))
  await root.flush()
  expect(drawn.invalidate).toHaveBeenCalledOnce()
  expect(drawn.error).toHaveBeenCalled()
  client.clear()
})

async function openResults() {
  const screen = await mount({ colleagueListEnabled: true })
  const view = drawn.view.mock.lastCall![0]
  const id = view.participation.participationId
  const passKey = staffSelfKeys.codeVersion(id, view.participation.codeVersion)
  screen.client.setQueryData(passKey, { state: 'live', preview: 'image:current' })
  await act(async () => view.onSearch({ ...view.search, tab: 'results' }))
  await root.flush()
  expect(drawn.list).toHaveBeenLastCalledWith(true)
  expect(drawn.results).toHaveBeenLastCalledWith(expect.objectContaining({ scans: 47 }))
  return { ...screen, passKey, listKey: staffSelfKeys.colleagues(id, 'month') }
}

const disabled = () =>
  new ServerFunctionError('StaffAccountError', 'Disabled', 'colleague_list_disabled', 403)

it.each(['home', 'colleagues'])(
  'keeps the pass and results when the list is disabled on return (%s first)',
  async (first) => {
    const { client, getMyStaffHome, getMyColleagues, passKey } = await openResults()

    const home = Promise.withResolvers<StaffHomeData>()
    const list = Promise.withResolvers<never>()
    getMyStaffHome.mockReturnValue(home.promise)
    getMyColleagues.mockReturnValue(list.promise)
    await act(async () => {
      window.dispatchEvent(new Event('visibilitychange'))
    })
    expect(getMyColleagues).toHaveBeenCalledTimes(2)
    const closeList = () => list.reject(disabled())
    const updateHome = () => home.resolve(STAFF_HOME_FIXTURE)
    await act(async () => (first === 'home' ? updateHome() : closeList()))
    await root.flush()
    expect(drawn.list).toHaveBeenLastCalledWith(false)
    await act(async () => (first === 'home' ? closeList() : updateHome()))
    await root.flush()
    expect(drawn.error).not.toHaveBeenCalled()
    expect(drawn.invalidate).not.toHaveBeenCalled()
    expect(drawn.view.mock.lastCall![0].participation.colleagueListEnabled).toBe(false)
    expect(drawn.results).toHaveBeenLastCalledWith(expect.objectContaining({ scans: 47 }))
    expect(client.getQueryData(passKey)).toMatchObject({ preview: 'image:current' })
    client.clear()
  },
)

it('refreshes the home setting when only the list reports that it closed', async () => {
  const { client, listKey, getMyStaffHome, getMyColleagues } = await openResults()
  getMyStaffHome.mockResolvedValue(STAFF_HOME_FIXTURE)
  getMyColleagues.mockRejectedValue(disabled())
  await act(async () => client.refetchQueries({ queryKey: listKey }))
  await root.flush()
  expect(drawn.view.mock.lastCall![0].participation.colleagueListEnabled).toBe(false)
  expect(drawn.list).toHaveBeenLastCalledWith(false)
  expect(drawn.error).not.toHaveBeenCalled()
  client.clear()
})

it('still clears the pass and leaves results on a real access refusal from the list', async () => {
  const { client, listKey, passKey, getMyColleagues } = await openResults()
  getMyColleagues.mockRejectedValue(
    new ServerFunctionError('AuthError', 'Removed', 'forbidden', 403),
  )
  await act(async () => client.refetchQueries({ queryKey: listKey }))
  await root.flush()
  expect(client.getQueryData(passKey)).toBeUndefined()
  expect(drawn.invalidate).toHaveBeenCalledOnce()
  expect(drawn.error).toHaveBeenCalled()
  client.clear()
})

it.each([2, null])(
  'removes a retained pass when home reports code version %s during My results',
  async (codeVersion) => {
    const { client, getMyStaffHome, passKey } = await openResults()
    getMyStaffHome.mockResolvedValue({
      participations: STAFF_HOME_FIXTURE.participations.map((row) => ({
        ...row,
        codeVersion,
      })),
    })
    await act(async () => client.refetchQueries({ queryKey: staffSelfKeys.home() }))
    await root.flush()
    expect(client.getQueryData(passKey)).toBeUndefined()
    expect(drawn.view.mock.lastCall![0].search.tab).toBe('results')
    expect(drawn.error).not.toHaveBeenCalled()
    client.clear()
  },
)

it('keeps Code and its data when a background refetch fails', async () => {
  const { client, getMyStaffHome } = await mount()
  getMyStaffHome.mockRejectedValue(new Error('Try again later.'))
  await act(async () => client.refetchQueries({ queryKey: staffSelfKeys.home('polly') }))
  await root.flush()
  expect(drawn.error).not.toHaveBeenCalled()
  expect(drawn.view.mock.lastCall![0].search.tab).toBe('code')
  expect(drawn.view.mock.lastCall![0].home).toEqual(STAFF_HOME_FIXTURE)
})

vi.mock('#/shared/hooks/useTenantScope', () => ({
  useTenantScope: () => ({ userId: 'polly', organizationId: null }),
}))
