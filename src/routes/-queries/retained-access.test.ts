import { expect, it, vi } from 'vitest'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { QueryObserver } from '@tanstack/react-query'
import { useSetupFacts } from '#/components/features/property-setup/use-setup-facts'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { createRouteHarness, routeQueryClient } from '../route-harness'
import { responsibleManagersQuery } from '../_authenticated/properties/$propertyId/-settings-queries'
import {
  invitationsQuery,
  memberPropertyAccessQuery,
} from '../_authenticated/settings/-member-actions'
import { membersQuery, propertiesQuery, propertyQuery } from './route-queries'

const scope = { userId: 'ana', organizationId: 'harbor' }
const reads = [
  membersQuery(scope),
  invitationsQuery(scope),
  memberPropertyAccessQuery(scope),
  propertiesQuery,
  propertyQuery('a'),
  responsibleManagersQuery('a'),
]
const denied = new ServerFunctionError('MemberError', 'Unavailable', 'forbidden', 403)
const unavailable = new ServerFunctionError('MemberError', 'Unavailable', 'busy', 503)
const lookupFailed = new ServerFunctionError(
  'AuthError',
  'Unavailable',
  'policy_unavailable',
  403,
)

it.each(reads)('requires a new success after a refusal of $queryKey', async (options) => {
  const client = routeQueryClient()
  const queryKey = [...options.queryKey]
  const queryFn = vi.fn<() => Promise<string>>().mockRejectedValue(unavailable)
  // Match the router's default when a read does not specify a retry policy.
  const read = () =>
    client.fetchQuery({
      queryKey,
      queryFn,
      retry: options.retry ?? 1,
      retryDelay: 0,
      meta: options.meta,
      staleTime: 0,
    })
  client.setQueryData(queryKey, 'held')
  await expect(read()).rejects.toBe(unavailable)
  expect(client.getQueryData(queryKey)).toBe('held')
  queryFn.mockClear().mockRejectedValue(lookupFailed)
  await expect(read()).rejects.toBe(lookupFailed)
  expect(queryFn).toHaveBeenCalledTimes(2)
  expect(client.getQueryData(queryKey)).toBe('held')
  queryFn.mockClear().mockRejectedValueOnce(denied).mockRejectedValue(unavailable)
  await expect(read()).rejects.toBe(denied)
  expect(queryFn).toHaveBeenCalledTimes(1)
  expect(client.getQueryData(queryKey)).toBeUndefined()
  await expect(read()).rejects.toBe(unavailable)
  expect(client.getQueryData(queryKey)).toBeUndefined()
  queryFn.mockResolvedValueOnce('current')
  await expect(read()).resolves.toBe('current')
  expect(client.getQueryData(queryKey)).toBe('current')
})

it('retains the refusal policy when Setup observes the same Team reads', async () => {
  const { queryClient, renderHook, context } = await createRouteHarness()
  queryClient.setDefaultOptions({
    queries: { retry: 1, retryDelay: 0, gcTime: Infinity },
  })
  const observers = [
    membersQuery(tenantScope(context)),
    propertiesQuery,
    responsibleManagersQuery('a'),
  ].map(({ queryKey, retry, meta }) => {
    queryClient.setQueryData([...queryKey], 'held')
    return new QueryObserver(queryClient, {
      queryKey: [...queryKey],
      retry,
      meta,
      staleTime: Infinity,
      queryFn: vi.fn().mockRejectedValue(denied),
    })
  })
  const stop = observers.map((observer) => observer.subscribe(() => {}))
  const fail = () => vi.fn().mockRejectedValueOnce(denied).mockRejectedValue(unavailable)
  const reads = {
    listMembers: fail(),
    listProperties: fail(),
    listPropertyResponsibleManagers: fail(),
  }
  try {
    renderHook(() =>
      useSetupFacts([{ propertyId: 'a', propertyName: 'Harbor' }], reads as never),
    )
    await queryClient.invalidateQueries()
    for (const read of Object.values(reads)) expect(read).toHaveBeenCalledTimes(1)
    for (const observer of observers) {
      expect(observer.getCurrentResult()).toMatchObject({
        error: denied,
        data: undefined,
      })
    }
  } finally {
    for (const unsubscribe of stop) unsubscribe()
    queryClient.clear()
  }
})
