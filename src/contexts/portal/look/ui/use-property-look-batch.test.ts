// A portal the manager unticked stays unticked when its review is read again,
// even if the new read changes where the portal starts.

import { act, createElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PortalReview } from '#/contexts/portal/application/portal-management-contracts'
import { portalKeys } from '#/shared/queries/query-keys'
import { setupHookRoot } from '#/shared/testing/hook-root'
import type { usePropertyLookBatch as UsePropertyLookBatch } from './use-property-look-batch'

const LOOK_EDIT = {
  type: 'edit',
  kind: 'property_brand_profile',
  subject: { area: 'look', facet: null },
  propertyWide: true,
  actor: null,
  occurredAt: '2026-10-01T09:00:00.000Z',
  previousText: null,
  newText: null,
  editCount: 1,
} as const

const reviewOf = (changes: PortalReview['changes']): PortalReview =>
  ({
    portalId: 'portal-1',
    action: 'publish_changes',
    nothingToPublish: false,
    canPublish: true,
    reviewDigest: 'digest',
    publishesAsVersion: 3,
    changes,
    changesMayBeIncomplete: false,
    checks: [],
    languages: [],
  }) as unknown as PortalReview

const LIVE = [{ portalId: 'portal-1' }] as never

const root = setupHookRoot()

describe('usePropertyLookBatch', () => {
  let useBatch: typeof UsePropertyLookBatch
  let latest: ReturnType<typeof UsePropertyLookBatch> | undefined
  let client: QueryClient

  beforeAll(async () => {
    ;({ usePropertyLookBatch: useBatch } = await import('./use-property-look-batch'))
  })
  afterEach(async () => {
    client.clear()
    latest = undefined
  })

  const reads: PortalReview[] = []
  function Probe() {
    latest = useBatch({
      propertyId: 'property-1',
      live: LIVE,
      getPortalReview: vi.fn(async () => reads[0]!),
      publishPortals: vi.fn() as never,
    })
    return null
  }

  async function show() {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await root.render(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    )
  }

  it('requires an explicit tick before a layout edit can carry a changed Google link live', async () => {
    const layout = { ...LOOK_EDIT, subject: { area: 'look', facet: 'layout' } } as const
    reads.splice(
      0,
      reads.length,
      reviewOf([layout, { type: 'google_destination_moved' }]),
    )
    await show()
    expect(latest!.publishable).toEqual([])
    await act(async () => latest!.toggle('portal-1'))
    expect(latest!.publishable).toEqual(['portal-1'])
  })

  it('requires a new tick when the omitted links change outside the publication digest', async () => {
    const withOmission = (label: string): PortalReview => ({
      ...reviewOf([LOOK_EDIT]),
      checks: [
        {
          code: 'omitted_links',
          status: 'warning',
          locale: null,
          keys: [],
          omittedLabels: [label],
        },
      ],
    })
    reads.splice(0, reads.length, withOmission('Menu'))
    await show()
    expect(latest!.publishable).toEqual([])
    await act(async () => latest!.toggle('portal-1'))
    expect(latest!.publishable).toEqual(['portal-1'])

    reads.splice(0, reads.length, withOmission('Spa'))
    await act(async () => {
      await client.refetchQueries({
        queryKey: portalKeys.lookReviewOf('property-1', 'portal-1'),
      })
    })
    await root.flush()
    expect(latest!.publishable).toEqual([])
  })

  it.each([{ reviewDigest: 'later' }, { reviewedActivation: 4 }])(
    'requires a new tick when an opted-in draft changes (%j)',
    async (change) => {
      const reviewed = {
        ...reviewOf([LOOK_EDIT, { type: 'unlisted' }]),
        reviewedActivation: 3,
      }
      reads.splice(0, reads.length, reviewed)
      await show()
      expect(latest!.publishable).toEqual([])
      await act(async () => latest!.toggle('portal-1'))
      expect(latest!.publishable).toEqual(['portal-1'])

      reads.splice(0, reads.length, { ...reviewed, ...change })
      await act(async () => {
        await client.refetchQueries({
          queryKey: portalKeys.lookReviewOf('property-1', 'portal-1'),
        })
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(latest!.rows![0]!.entry).toMatchObject(change)
      expect(latest!.publishable).toEqual([])
    },
  )

  it('keeps a portal unticked when a fresh review makes it start unticked', async () => {
    reads.splice(0, reads.length, reviewOf([LOOK_EDIT]))
    await show()
    expect(latest!.leftOut.has('portal-1')).toBe(false)

    await act(async () => latest!.toggle('portal-1'))
    expect(latest!.leftOut.has('portal-1')).toBe(true)

    // Someone else saves another edit: the portal now starts unticked.
    reads.splice(0, reads.length, reviewOf([LOOK_EDIT, { type: 'unlisted' }]))
    await act(async () => {
      await client.refetchQueries({
        queryKey: portalKeys.lookReviewOf('property-1', 'portal-1'),
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(latest!.rows![0]!.entry).toMatchObject({ mix: { hasUnlisted: true } })
    expect(latest!.leftOut.has('portal-1')).toBe(true)
  })
})
