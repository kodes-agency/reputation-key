import { act, createElement } from 'react'
import { QueryClient, QueryClientProvider, useSuspenseQuery } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { portalKeys } from '#/shared/queries/query-keys'
import { PREVIEW_DRAFT } from '#/components/features/portal/portal-preview/__fixtures__/portal-preview-fixtures'
import {
  useReviewPreview,
  type ReviewPreviewData,
} from '#/components/features/portal/portal-review/use-review-preview'
import { REVIEW_LIVE_WITH_CHANGES } from './__fixtures__/portal-review-fixtures'
import { describeReviewFooter } from './portal-review-footer'

const root = setupHookRoot()
const portalId = REVIEW_LIVE_WITH_CHANGES.portalId

function reviewed(threshold: number) {
  return {
    ...REVIEW_LIVE_WITH_CHANGES,
    reviewDigest: `review-${threshold}`,
    draftPreview: {
      status: 'ready' as const,
      preview: { ...PREVIEW_DRAFT, privateFeedbackThreshold: threshold },
    },
  }
}

it('keeps the editor cache and a failed refresh out of the publish decision until retry returns a whole review', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const queryKey = portalKeys.review(portalId)
  client.setQueryData(portalKeys.preview(portalId, 'draft'), reviewed(1).draftPreview)
  client.setQueryData(portalKeys.previewCopy('en'), {})
  client.setQueryData(queryKey, reviewed(2))
  const refresh = Promise.withResolvers<ReturnType<typeof reviewed>>()
  const retry = Promise.withResolvers<ReturnType<typeof reviewed>>()
  const read = vi.fn(() => retry.promise).mockImplementationOnce(() => refresh.promise)
  let latest: ReviewPreviewData | undefined
  let publishable: string | null = null
  function Probe() {
    const review = useSuspenseQuery({ queryKey, queryFn: read, staleTime: Infinity })
    latest = useReviewPreview(portalId, review, null)
    const footer = describeReviewFooter({ ...review.data, previewStatus: latest.status })
    publishable = footer.primary?.disabled === false ? review.data.reviewDigest : null
    return null
  }
  await root.render(createElement(QueryClientProvider, { client }, createElement(Probe)))
  expect(latest).toMatchObject({
    status: 'ready',
    preview: { privateFeedbackThreshold: 2 },
  })
  expect(publishable).toBe('review-2')

  const refreshing = client.refetchQueries({ queryKey })
  await root.flush()
  expect(latest).toEqual({ status: 'loading' })
  expect(publishable).toBeNull()

  await act(async () => {
    refresh.reject(new Error('offline'))
    await refreshing
  })
  await root.flush()
  expect(publishable).toBeNull()
  if (latest?.status !== 'error')
    throw new Error('Expected to be able to retry the review')
  const retryReview = latest.retry
  await act(async () => {
    retryReview()
  })
  await root.flush()
  expect(publishable).toBeNull()
  expect(latest).toMatchObject({ status: 'error', retrying: true })

  await act(async () => {
    retry.resolve(reviewed(4))
  })
  await root.flush()
  expect(latest).toMatchObject({
    status: 'ready',
    preview: { privateFeedbackThreshold: 4 },
  })
  expect(publishable).toBe('review-4')
  await root.unmount()
  client.clear()
})
