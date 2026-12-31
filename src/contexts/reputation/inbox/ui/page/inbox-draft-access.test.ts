import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  keepsInboxDraft,
  onInboxScopeRetired,
  watchInboxAccess,
} from './inbox-access-policy'

const row = { id: 'guest', propertyId: 'hotel' }
const page = { pages: [{ items: [row] }] }

it.each([
  {
    queue: 'reply',
    failed: inboxKeys.countsFor(row.propertyId),
    code: 'policy_unavailable',
  },
  { queue: 'reply', failed: inboxKeys.countsFor(), code: 'policy_unavailable' },
  {
    queue: 'waiting',
    failed: inboxKeys.list({ queue: 'waiting' }),
    code: 'capability_disabled',
  },
] as const)(
  'withdraws reads without destroying drafts on $code from $failed',
  async ({ queue, failed, code }) => {
    const qc = new QueryClient()
    const key = inboxKeys.list({ queue })
    qc.setQueryData(key, page)
    const stop = watchInboxAccess(qc, key, undefined)
    const retire = vi.fn()
    const unsubscribe = onInboxScopeRetired(qc, retire)
    // First refusal while drafts have outlived their item reads.
    const queryFn = () => Promise.reject({ status: 403, code })
    const fail = () => qc.prefetchQuery({ queryKey: failed, queryFn, retry: false })
    await fail()
    expect(qc.getQueryData(key)).toBeUndefined()
    expect(retire).not.toHaveBeenCalled()

    // The pane must also hide a mounted detail without losing the reason.
    qc.setQueryData(key, page)
    const detail = inboxKeys.detail(row.id)
    qc.setQueryData(detail, { item: row })
    const observer = new QueryObserver(qc, {
      queryKey: detail,
      enabled: false,
      queryFn: async () => ({ item: row }),
    })
    const unmount = observer.subscribe(() => {})
    await fail()
    expect(qc.getQueryData(detail)).toBeUndefined()
    expect(keepsInboxDraft(qc.getQueryState(detail)?.error)).toBe(true)
    expect(retire).not.toHaveBeenCalled()
    unmount()
    unsubscribe()
    stop()
  },
)

it.each([
  { status: 503, code: 'source_unavailable', recoverable: true },
  { status: 403, code: 'scope_denied', recoverable: false },
])(
  'withdraws a finding on $code and clears property data only for access loss',
  async ({ status, code, recoverable }) => {
    const qc = new QueryClient()
    const propertyId = row.propertyId
    const voice = { detail: 'open:other:health', range: '30d' } as const
    const key = inboxKeys.list({ propertyId, voice })
    const ordinary = inboxKeys.list({ queue: 'open', propertyId })
    const other = inboxKeys.list({ queue: 'open', propertyId: 'another' })
    const counts = inboxKeys.countsFor(propertyId)
    const detail = inboxKeys.detail(row.id)
    qc.setQueryData(ordinary, page)
    qc.setQueryData(key, page)
    qc.setQueryData(other, { pages: [{ items: [] }] })
    qc.setQueryData(counts, { open: 1 })
    qc.setQueryData(detail, { item: row })
    const stop = watchInboxAccess(qc, key, propertyId, voice, row.id)
    const retire = vi.fn()
    const unsubscribe = onInboxScopeRetired(qc, retire)
    const queryFn = () => Promise.reject({ status, code })
    await qc.prefetchQuery({ queryKey: key, queryFn, retry: false })
    expect(qc.getQueryData(key)).toBeUndefined()
    expect(qc.getQueryData(detail)).toBeUndefined()
    expect(keepsInboxDraft(qc.getQueryState(key)?.error)).toBe(recoverable)
    expect(qc.getQueryData(other)).toBeDefined()
    if (recoverable) {
      expect(retire).not.toHaveBeenCalled()
      expect(qc.getQueryData(ordinary)).toEqual(page)
    } else {
      expect(retire).toHaveBeenCalledWith(propertyId)
      expect(qc.getQueryData(ordinary)).toBeUndefined()
      expect(qc.getQueryData(counts)).toBeUndefined()
    }
    unsubscribe()
    stop()
  },
)

it('preserves a draft on a failed lookup but clears it on a genuine loss of access', () => {
  expect(keepsInboxDraft({ status: 403, code: 'policy_unavailable' })).toBe(true)
  expect(keepsInboxDraft({ status: 403, code: 'forbidden' })).toBe(false)
  expect(keepsInboxDraft({ status: 401, code: 'unauthorized' })).toBe(false)
})
