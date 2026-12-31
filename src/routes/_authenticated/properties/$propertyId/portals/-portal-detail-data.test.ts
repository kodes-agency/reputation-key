import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { routeQueryClient, runRouteHook } from '#/routes/route-harness'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { portalKeys } from '#/shared/queries/query-keys'
import { isNotFound } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const reads = vi.hoisted(() => ({
  listPortals: vi.fn(),
  getPortal: vi.fn(),
  getPropertyPortalExperience: vi.fn(),
  getPortalPublicationHistory: vi.fn(),
  listPortalApprovedDestinations: vi.fn(),
  getPortalLinktree: vi.fn(),
  listPortalLinks: vi.fn(),
  getPortalReview: vi.fn(),
  getPortalLanguageCoverage: vi.fn(),
  listPortalGroups: vi.fn(),
  listPortalResponsibleManagers: vi.fn(),
  listMembers: vi.fn(),
}))

vi.mock('#/contexts/portal/server/portals', () => ({
  listPortals: reads.listPortals,
  getPortal: reads.getPortal,
  getPropertyPortalExperience: reads.getPropertyPortalExperience,
  getPortalPublicationHistory: reads.getPortalPublicationHistory,
  listPortalApprovedDestinations: reads.listPortalApprovedDestinations,
}))
vi.mock('#/contexts/portal/server/portal-links', () => ({
  getPortalLinktree: reads.getPortalLinktree,
  listPortalLinks: reads.listPortalLinks,
}))
vi.mock('#/contexts/portal/server/portal-review', () => ({
  getPortalReview: reads.getPortalReview,
}))
vi.mock('#/contexts/portal/server/portal-language-coverage', () => ({
  getPortalLanguageCoverage: reads.getPortalLanguageCoverage,
}))
vi.mock('#/contexts/portal/server/portal-groups', () => ({
  listPortalGroups: reads.listPortalGroups,
}))
vi.mock('#/contexts/portal/server/portal-responsible-managers', () => ({
  listPortalResponsibleManagers: reads.listPortalResponsibleManagers,
}))
vi.mock('#/routes/-queries/route-queries', () => ({
  membersQuery: () => ({
    queryKey: ['members-test'],
    queryFn: () => reads.listMembers(),
    staleTime: 30_000,
  }),
  propertyQuery: (propertyId: string) => ({
    queryKey: ['property-test', propertyId],
    queryFn: () => Promise.resolve({ property: { id: propertyId } }),
  }),
}))

import {
  loadPortalWorkspace,
  portalQuery,
  portalReviewQuery,
  refreshPortalReview,
} from './-portal-detail-data'
import { Route as Review } from './$portalId/review'

const PROPERTY = 'property-1'
const PORTAL = 'portal-1'

function loadReview(
  queryClient: QueryClient,
  status: 'success' | 'notFound' = 'success',
) {
  const loader = Review.options.loader
  if (typeof loader !== 'function') throw new Error('Review loader missing')
  return runRouteHook(loader, {
    context: {
      queryClient,
      user: { id: 'm1', name: 'Ana', email: 'ana@example.test', image: null },
      activeOrganization: {
        id: 'o1',
        name: 'Harbor',
        slug: 'harbor',
        contactEmail: null,
      },
    },
    params: { propertyId: PROPERTY, portalId: PORTAL },
    parentMatchPromise: Promise.resolve({ status }) as never,
  })
}

it('waits for the Portal workspace before loading Review or its people', async () => {
  await loadReview(routeQueryClient(), 'notFound')
  expect(reads.getPortalReview).not.toHaveBeenCalled()
  expect(reads.listMembers).not.toHaveBeenCalled()
  expect(reads.listPortalResponsibleManagers).not.toHaveBeenCalled()
})

it.each([
  ['listMembers', 403],
  ['listMembers', 503],
  ['listPortalResponsibleManagers', 503],
] as const)('retries the required %s read after a %i on Review', async (name, status) => {
  const queryClient = routeQueryClient()
  reads.getPortalReview.mockResolvedValue({ reviewDigest: 'now' })
  reads.listMembers.mockResolvedValue({ members: [] })
  reads.listPortalResponsibleManagers.mockResolvedValue({ managers: [] })
  const failed = reads[name].mockClear()
  const error = new ServerFunctionError(
    'MemberError',
    'Unavailable',
    'read_failed',
    status,
  )
  failed.mockRejectedValueOnce(error)
  await expect(loadReview(queryClient)).rejects.toBe(error)
  await loadReview(queryClient)
  expect(failed).toHaveBeenCalledTimes(2)
  queryClient.clear()
})

it('requests the draft preview as part of the publish review even with an editor preview in cache', async () => {
  const client = new QueryClient()
  client.setQueryData(portalKeys.preview(PORTAL, 'draft'), 'earlier save')
  reads.getPortalReview.mockImplementationOnce(async ({ data }) => ({
    reviewDigest: 'later',
    draftPreview: data.includePreview ? 'later save' : undefined,
  }))
  const review = await client.fetchQuery(portalReviewQuery(PORTAL))
  expect(review).toEqual({ reviewDigest: 'later', draftPreview: 'later save' })
  client.clear()
})

it('refreshes checks and the guest preview together after a refused publication', async () => {
  const client = new QueryClient()
  const keys = [portalKeys.review(PORTAL), portalKeys.preview(PORTAL, 'draft')]
  const other = portalKeys.preview('other', 'draft')
  client.setQueryData(other, 'unchanged')
  const unsubscribe = keys.map((queryKey) => {
    client.setQueryData(queryKey, 'Google')
    return new QueryObserver(client, {
      queryKey,
      queryFn: async () => 'Rating',
      staleTime: Infinity,
    }).subscribe(() => {})
  })

  await refreshPortalReview(client, PORTAL)

  for (const key of keys) expect(client.getQueryData(key)).toBe('Rating')
  expect(client.getQueryState(other)?.isInvalidated).toBe(false)
  for (const stop of unsubscribe) stop()
  client.clear()
})

const DETAIL_READS = [
  reads.getPortal,
  reads.listPortalLinks,
  reads.getPortalLanguageCoverage,
  reads.getPortalLinktree,
  reads.listPortalGroups,
  reads.listPortalResponsibleManagers,
  reads.listMembers,
  reads.getPortalPublicationHistory,
  reads.getPropertyPortalExperience,
  reads.listPortalApprovedDestinations,
] as const

function listing(ids: readonly string[]) {
  return { portals: ids.map((id) => ({ id })) }
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  return undefined
}

describe('loadPortalWorkspace', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    reads.listPortals.mockResolvedValue(listing([PORTAL]))
    for (const read of DETAIL_READS) read.mockResolvedValue({ ok: true })
  })

  it('waits for authorization before starting any portal detail read', async () => {
    // Arrange: a list that stays out until we say so.
    let releaseList: (value: unknown) => void = () => undefined
    reads.listPortals.mockReturnValue(
      new Promise((resolve) => {
        releaseList = resolve
      }),
    )

    // Act
    const loading = loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL)
    await Promise.resolve()

    // No detail endpoint may probe a portal outside the authorized collection.
    expect(reads.listPortals).toHaveBeenCalledOnce()
    for (const read of DETAIL_READS) expect(read).not.toHaveBeenCalled()
    releaseList(listing([PORTAL]))
    await loading
  })

  it('fills the cache for a portal in the list', async () => {
    const queryClient = new QueryClient()

    await loadPortalWorkspace(queryClient, PROPERTY, PORTAL)

    expect(queryClient.getQueryData(portalQuery(PORTAL).queryKey)).toEqual({ ok: true })
    expect(reads.getPortal).toHaveBeenCalledOnce()
    expect(queryClient.getQueryData(['members-test'])).toBeUndefined()
  })

  it('says not found for a portal that is absent, even when other reads failed', async () => {
    reads.listPortals.mockResolvedValue(listing(['another-portal']))
    reads.getPortal.mockRejectedValue(new Error('forbidden'))
    reads.listPortalLinks.mockRejectedValue(new Error('forbidden'))

    const error = await caught(loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL))

    // No read's failure tells a portal of another property from a removed one.
    expect(isNotFound(error)).toBe(true)
    for (const read of DETAIL_READS) expect(read).not.toHaveBeenCalled()
  })

  it('refetches the list once before concluding the portal is gone', async () => {
    reads.listPortals.mockResolvedValue(listing([]))

    const error = await caught(loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL))

    expect(isNotFound(error)).toBe(true)
    expect(reads.listPortals).toHaveBeenCalledTimes(2)
  })

  it('finds a portal created since the list was cached, on the second look', async () => {
    reads.listPortals
      .mockResolvedValueOnce(listing([]))
      .mockResolvedValueOnce(listing([PORTAL]))

    await expect(
      loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL),
    ).resolves.toBeUndefined()
  })

  it('resolves entry without starting ancillary reads that would reject', async () => {
    const first = new Error('links failed')
    reads.listPortalLinks.mockRejectedValue(first)
    reads.getPortalLinktree.mockRejectedValue(new Error('linktree failed'))

    const error = await caught(loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL))

    expect(error).toBeUndefined()
    expect(reads.listPortalLinks).not.toHaveBeenCalled()
    expect(reads.getPortalLinktree).not.toHaveBeenCalled()
  })

  it('preserves the detail failure after authorization', async () => {
    const failure = new Error('detail failed')
    reads.getPortal.mockRejectedValue(failure)
    expect(await caught(loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL))).toBe(
      failure,
    )
  })

  it('rethrows the list failing, not not-found', async () => {
    const failure = new Error('list failed')
    reads.listPortals.mockRejectedValue(failure)

    const error = await caught(loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL))

    expect(error).toBe(failure)
  })

  it('resolves entry without waiting for pending ancillary reads', async () => {
    let finished = false
    reads.getPortalLinktree.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            finished = true
            resolve({ ok: true })
          }, 20),
        ),
    )
    reads.listPortalLinks.mockRejectedValue(new Error('links failed'))

    await caught(loadPortalWorkspace(new QueryClient(), PROPERTY, PORTAL))

    expect(finished).toBe(false)
    expect(reads.getPortalLinktree).not.toHaveBeenCalled()
  })
})
