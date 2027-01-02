// The governed read interface: every serving read crosses
// eligible-reads. Expired or clock-less content is never served (fail
// closed); filters run against eligible rows only.

import { describe, it, expect, vi } from 'vitest'
import {
  createEligibleGoogleReplyReads,
  createEligibleReads,
} from './eligible-reads.server'
import type { ReviewRepository } from './review-repository.port.server'
import type { Review } from '../domain/review-types'
import { organizationId, replyId, reviewId } from '#/shared/domain/ids'
import type { CurrentGoogleReplyObservation } from '../publication/google-reply-observation-store.port.server'

const ORG = organizationId('org-1')
const NOW = new Date('2026-07-17T12:00:00Z')
const FRESH_EXPIRY = new Date(NOW.getTime() + 10 * 24 * 60 * 60 * 1000)
const STALE_EXPIRY = new Date(NOW.getTime() - 1)

function makeReview(overrides: Record<string, unknown> = {}): Review {
  return {
    id: reviewId('rev-1'),
    organizationId: ORG,
    reviewerName: 'Jane Guest',
    text: 'Great stay',
    translatedText: null,
    reviewerProfilePhotoUrl: 'https://photo.example/j.jpg',
    googleReviewUrl: null,
    rating: 5,
    languageCode: null,
    contentExpiresAt: FRESH_EXPIRY,
    ...overrides,
  } as Review
}

/** Synthetic (test-fixtures/google-provider-identifiers-v1.json). */
const REVIEW_PAGE =
  'https://business.google.com/n/repkey-synthetic-do-not-use-location-0001/reviews/repkey-synthetic-do-not-use-reply-token-0001'

function makeDeps(
  rowOverrides: Record<string, unknown> | null = {},
  currentObservation: CurrentGoogleReplyObservation | null = null,
  contentStates: Awaited<ReturnType<ReviewRepository['findContentStatesByIds']>> = [],
) {
  const reviewRepo = {
    findById: vi.fn(async () =>
      rowOverrides === null ? null : makeReview(rowOverrides),
    ),
    findByIds: vi.fn(async () =>
      rowOverrides === null ? [] : [makeReview(rowOverrides)],
    ),
    findIdsByContentFilter: vi.fn(async () => ['rev-1', 'rev-2']),
    findContentStatesByIds: vi.fn(async () => contentStates),
  }
  const reads = {
    ...createEligibleReads({
      reviewRepo: reviewRepo as unknown as ReviewRepository,
      clock: () => NOW,
    }),
    ...createEligibleGoogleReplyReads({
      googleReplyObservations: {
        findCurrentByReviewId: vi.fn(async () => currentObservation),
      },
      clock: () => NOW,
    }),
  }
  return { reads, reviewRepo }
}

describe('eligible reads (BQC-1.4)', () => {
  it('serves content when the fetch clock is fresh', async () => {
    const { reads } = makeDeps()
    const result = await reads.getReviewSnippetById(reviewId('rev-1'), ORG)
    expect(result.status).toBe('available')
    if (result.status !== 'available') throw new Error('expected available')
    expect(result.snippet).toEqual({
      reviewerName: 'Jane Guest',
      text: 'Great stay',
      translatedText: null,
      reviewerProfilePhotoUrl: 'https://photo.example/j.jpg',
      googleReviewUrl: null,
      rating: 5,
      languageCode: null,
    })
  })

  it("serves the review's Google page with the words, single and batch", async () => {
    const { reads } = makeDeps({ googleReviewUrl: REVIEW_PAGE })
    const result = await reads.getReviewSnippetById(reviewId('rev-1'), ORG)
    if (result.status !== 'available') throw new Error('expected available')
    expect(result.snippet.googleReviewUrl).toBe(REVIEW_PAGE)

    const map = await reads.getReviewSnippetsByIds([reviewId('rev-1')], ORG)
    expect(map.get('rev-1')?.googleReviewUrl).toBe(REVIEW_PAGE)
  })

  it("offers no Google page once the review's content has expired", async () => {
    const { reads } = makeDeps({
      googleReviewUrl: REVIEW_PAGE,
      contentExpiresAt: STALE_EXPIRY,
    })
    const result = await reads.getReviewSnippetById(reviewId('rev-1'), ORG)
    expect(result).toEqual({ status: 'expired' })
    expect(JSON.stringify(result)).not.toContain('business.google.com')

    const map = await reads.getReviewSnippetsByIds([reviewId('rev-1')], ORG)
    expect(map.size).toBe(0)
  })

  it("carries the provider translation alongside the guest's original text", async () => {
    const { reads } = makeDeps({
      text: 'Хотелът беше чист и уютен.',
      translatedText: 'The hotel was clean and cosy.',
    })
    const result = await reads.getReviewSnippetById(reviewId('rev-1'), ORG)
    if (result.status !== 'available') throw new Error('expected available')
    expect(result.snippet.text).toBe('Хотелът беше чист и уютен.')
    expect(result.snippet.translatedText).toBe('The hotel was clean and cosy.')

    const map = await reads.getReviewSnippetsByIds([reviewId('rev-1')], ORG)
    expect(map.get('rev-1')?.translatedText).toBe('The hotel was clean and cosy.')
  })

  it('denies content when contentExpiresAt is in the past', async () => {
    const { reads } = makeDeps({ contentExpiresAt: STALE_EXPIRY })
    expect((await reads.getReviewSnippetById(reviewId('rev-1'), ORG)).status).toBe(
      'expired',
    )
  })

  it('denies content when the fetch clock is missing (fail closed)', async () => {
    const { reads } = makeDeps({ contentExpiresAt: null })
    expect((await reads.getReviewSnippetById(reviewId('rev-1'), ORG)).status).toBe(
      'expired',
    )
  })

  it('denies content at the exact expiry boundary', async () => {
    const { reads } = makeDeps({ contentExpiresAt: NOW })
    expect((await reads.getReviewSnippetById(reviewId('rev-1'), ORG)).status).toBe(
      'expired',
    )
  })

  it('reports not_found when the review does not exist', async () => {
    const { reads } = makeDeps(null)
    expect((await reads.getReviewSnippetById(reviewId('rev-x'), ORG)).status).toBe(
      'not_found',
    )
  })

  it('batch read returns only eligible snippets', async () => {
    const { reads } = makeDeps()
    const map = await reads.getReviewSnippetsByIds([reviewId('rev-1')], ORG)
    expect(map.get('rev-1')?.rating).toBe(5)
  })

  it('batch read omits expired rows', async () => {
    const { reads } = makeDeps({ contentExpiresAt: STALE_EXPIRY })
    expect((await reads.getReviewSnippetsByIds([reviewId('rev-1')], ORG)).size).toBe(0)
  })

  it.each([
    ['a deleted review', 'provider_deleted', null, 'gone_from_google'],
    // An erase can leave a clock that is still running behind.
    [
      'a deleted review with its clock',
      'provider_deleted',
      FRESH_EXPIRY,
      'gone_from_google',
    ],
    ['an expired review', 'source_expired', null, 'copy_expired'],
    ['an active review past its expiry', 'active', STALE_EXPIRY, 'copy_expired'],
    ['an active review at its exact expiry', 'active', NOW, 'copy_expired'],
    ['an active review before its expiry', 'active', FRESH_EXPIRY, undefined],
    ['an active review without an expiry', 'active', null, undefined],
  ] as const)(
    'says why the content of %s is missing',
    async (_name, sourceContentState, contentExpiresAt, reason) => {
      const id = reviewId('rev-1')
      const { reads, reviewRepo } = makeDeps({}, null, [
        { id, sourceContentState, contentExpiresAt },
      ])

      const reasons = await reads.findUnavailableReasons([id], ORG)

      expect(reviewRepo.findContentStatesByIds).toHaveBeenCalledWith([id], ORG)
      expect([...reasons]).toEqual(reason ? [['rev-1', reason]] : [])
    },
  )

  it('rating lookup returns null for expired or missing content', async () => {
    expect(await makeDeps().reads.getEligibleRatingById(reviewId('rev-1'), ORG)).toBe(5)
    expect(
      await makeDeps({ contentExpiresAt: STALE_EXPIRY }).reads.getEligibleRatingById(
        reviewId('rev-1'),
        ORG,
      ),
    ).toBeNull()
    expect(
      await makeDeps(null).reads.getEligibleRatingById(reviewId('rev-x'), ORG),
    ).toBeNull()
  })

  it('serves eligible live content with its ownership proof and reports absence without content', async () => {
    const current: CurrentGoogleReplyObservation = {
      id: 'observation-1',
      reviewId: reviewId('rev-1'),
      organizationId: ORG,
      observationRevision: 4,
      state: 'live',
      provenance: 'external_or_unknown',
      normalizedText: 'Reply already on Google',
      matchedReplyId: null,
      carriedReplyId: replyId('our-reply'),
      providerUpdatedAt: new Date('2026-07-16T10:00:00Z'),
      observedAt: new Date('2026-07-17T10:00:00Z'),
      contentExpiresAt: FRESH_EXPIRY,
      contentState: 'active',
    }

    await expect(
      makeDeps({}, current).reads.getCurrentGoogleReplyByReviewId(reviewId('rev-1'), ORG),
    ).resolves.toMatchObject({
      id: 'observation-1',
      text: 'Reply already on Google',
      observationRevision: 4,
      matchedReplyId: null,
      carriedReplyId: replyId('our-reply'),
    })

    await expect(
      makeDeps(
        {},
        { ...current, contentExpiresAt: STALE_EXPIRY },
      ).reads.getCurrentGoogleReplyByReviewId(reviewId('rev-1'), ORG),
    ).resolves.toBeNull()
    await expect(
      makeDeps(
        {},
        { ...current, contentState: 'provider_deleted' },
      ).reads.getCurrentGoogleReplyByReviewId(reviewId('rev-1'), ORG),
    ).resolves.toBeNull()
    await expect(
      makeDeps(
        {},
        { ...current, state: 'absent', provenance: 'none', normalizedText: null },
      ).reads.getCurrentGoogleReplyByReviewId(reviewId('rev-1'), ORG),
    ).resolves.toEqual({
      state: 'absent',
      observationRevision: current.observationRevision,
    })
  })

  it('findEligibleReviewIds delegates to the repository eligible query with the clock', async () => {
    const { reads, reviewRepo } = makeDeps()
    const ids = await reads.findEligibleReviewIds(ORG, { ratingMin: 4, textQuery: 'spa' })
    expect(ids).toEqual(['rev-1', 'rev-2'])
    expect(reviewRepo.findIdsByContentFilter).toHaveBeenCalledWith(
      ORG,
      { ratingMin: 4, textQuery: 'spa' },
      NOW,
    )
  })
})
