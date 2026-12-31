import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { briefRefreshFailed, refreshBriefDashboard } from './brief-dashboard'

const propertyId = 'hotel'
const lifetime = dashboardKeys.property({ propertyId, timeRange: 'all' })
const pulse = dashboardKeys.property({ propertyId, timeRange: '30d' })

describe('the dashboard at property midnight', () => {
  it('keeps the last dashboard and offers a retry when the access lookup failed', () => {
    const error = Object.assign(new Error('busy'), {
      status: 403,
      code: 'policy_unavailable',
    })
    expect(briefRefreshFailed({ error, isPaused: false })).toBe(true)
  })

  it.each([401, 403, 404, 410])(
    'does not retain a refused dashboard (%i) even if the other read failed offline',
    (status) => {
      const error = Object.assign(new Error('access lost'), { status })
      expect(() =>
        briefRefreshFailed(
          { error: new Error('offline'), isPaused: false },
          { error, isPaused: false },
        ),
      ).toThrow(error)
    },
  )

  it('keeps the previous figures through a failure and retry, ignoring late work from yesterday', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: 1, retryDelay: 0 } },
    })
    const yesterday = Promise.withResolvers<string>()
    const read = vi
      .fn(async () => 'today')
      .mockImplementationOnce(() => yesterday.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('still offline'))
    client.setQueryData(lifetime, 'last known')
    client.setQueryData(pulse, 'old pulse')
    const dashboard = new QueryObserver(client, { queryKey: lifetime, queryFn: read })
    const recent = new QueryObserver(client, {
      queryKey: pulse,
      queryFn: async () => 'new pulse',
      staleTime: Infinity,
    })
    const stop = dashboard.subscribe(() => undefined)
    const stopRecent = recent.subscribe(() => undefined)
    try {
      const rollover = refreshBriefDashboard(client, propertyId)
      expect(dashboard.getCurrentResult().data).toBe('last known')
      await rollover
      yesterday.resolve('late')
      await yesterday.promise
      expect(read).toHaveBeenCalledTimes(3)
      expect(dashboard.getCurrentResult()).toMatchObject({
        isRefetchError: true,
        data: 'last known',
      })
      expect(recent.getCurrentResult().data).toBe('new pulse')
      expect(
        briefRefreshFailed(dashboard.getCurrentResult(), recent.getCurrentResult()),
      ).toBe(true)
      await refreshBriefDashboard(client, propertyId)
      expect(dashboard.getCurrentResult()).toMatchObject({
        isRefetchError: false,
        data: 'today',
      })
      expect(
        briefRefreshFailed(dashboard.getCurrentResult(), recent.getCurrentResult()),
      ).toBe(false)
    } finally {
      stop()
      stopRecent()
      client.clear()
    }
  })

  it('replaces an unfinished first read and leaves other properties alone', async () => {
    const client = new QueryClient()
    const yesterday = Promise.withResolvers<string>()
    const read = vi
      .fn(async () => 'today')
      .mockImplementationOnce(() => yesterday.promise)
    const dashboard = new QueryObserver(client, { queryKey: lifetime, queryFn: read })
    const otherRead = vi.fn(async () => 'another property')
    const other = new QueryObserver(client, {
      queryKey: dashboardKeys.property({ propertyId: 'restaurant', timeRange: 'all' }),
      queryFn: otherRead,
    })
    const stop = dashboard.subscribe(() => undefined)
    const stopOther = other.subscribe(() => undefined)
    try {
      await refreshBriefDashboard(client, propertyId)
      yesterday.resolve('late')
      await yesterday.promise
      expect(dashboard.getCurrentResult().data).toBe('today')
      expect(otherRead).toHaveBeenCalledOnce()
    } finally {
      stop()
      stopOther()
      client.clear()
    }
  })
})
