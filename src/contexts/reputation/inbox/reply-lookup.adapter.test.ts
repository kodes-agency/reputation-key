// Reply lookup adapter — getEffectiveReplyByReviewId selection tests.
// A reply Google shows is served from its current observation, so the panel
// never renders a compose box over an existing Google-visible reply.

import { describe, it, expect, vi } from 'vitest'
import { createReplyLookupAdapter } from './reply-lookup.adapter.server'
import type { ReplyEntityView, ReplyLookupPort } from './reply-lookup.port.server'
import type { ReplyLookupSource } from './lookup-sources.port.server'
import {
  organizationId,
  propertyId,
  replyId,
  reviewId,
  userId,
} from '#/shared/domain/ids'

const ORG = organizationId('org-1')
const REVIEW = reviewId('d4000000-0000-4000-8000-000000000010')

const NOW = new Date('2026-07-19T12:00:00Z')

function makeReply(overrides: Partial<ReplyEntityView> = {}): ReplyEntityView {
  return {
    id: replyId('reply-1'),
    reviewId: REVIEW,
    organizationId: ORG,
    text: 'reply text',
    status: 'published',
    source: 'internal',
    createdBy: userId('user-1'),
    approvedBy: null,
    rejectedBy: null,
    rejectionReason: null,
    aiGenerated: false,
    stateRevision: 1,
    submittedAt: NOW,
    approvedAt: NOW,
    publishedAt: NOW,
    publicationState: 'published',
    publicationAttempts: 1,
    publicationCycle: 1,
    publicationLastErrorClass: null,
    reconcileDueAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

const setup = (
  replies: ReadonlyArray<ReplyEntityView>,
  getCurrentGoogleReplyByReviewId: ReplyLookupSource['getCurrentGoogleReplyByReviewId'] = async () =>
    null,
) =>
  createReplyLookupAdapter({
    findByReviewId: async () => replies,
    getCurrentGoogleReplyByReviewId,
    findMilestonesByReviewIds: async () => [],
    findCurrentGoogleReplyHeadsByReviewIds: async () => [],
    findStatesByReviewIds: async () => [],
    findReviewIdsByReplyStage: async () => [],
  })

describe('getEffectiveReplyByReviewId', () => {
  it('returns the internal reply when both internal and mirror exist', async () => {
    const internal = makeReply({ id: replyId('internal-1'), source: 'internal' })
    const mirror = makeReply({ id: replyId('mirror-1'), source: 'google_sync' })
    const adapter = setup([mirror, internal])

    const result = await adapter.getEffectiveReplyByReviewId(REVIEW, ORG)

    expect(result?.id).toBe(replyId('internal-1'))
    expect(result?.source).toBe('internal')
  })

  it('does not serve a google_sync row when Google shows no reply and none is internal', async () => {
    const mirror = makeReply({ id: replyId('mirror-1'), source: 'google_sync' })
    const adapter = setup([mirror])

    await expect(adapter.getEffectiveReplyByReviewId(REVIEW, ORG)).resolves.toBeNull()
  })

  it('returns null when the review has no replies at all', async () => {
    const adapter = setup([])

    await expect(adapter.getEffectiveReplyByReviewId(REVIEW, ORG)).resolves.toBeNull()
  })

  it('serves a current external Google observation after its legacy mirror is removed', async () => {
    const observedAt = new Date('2026-07-19T11:00:00Z')
    const providerUpdatedAt = new Date('2026-07-14T09:30:00Z')
    const adapter = createReplyLookupAdapter({
      findByReviewId: async () => [],
      getCurrentGoogleReplyByReviewId: async () => ({
        state: 'live',
        id: 'observation-1',
        reviewId: REVIEW,
        organizationId: ORG,
        text: 'Thank you for your review.',
        observationRevision: 3,
        provenance: 'external_or_unknown',
        matchedReplyId: null,
        providerUpdatedAt,
        observedAt,
      }),
      findMilestonesByReviewIds: async () => [],
      findCurrentGoogleReplyHeadsByReviewIds: async () => [],
      findStatesByReviewIds: async () => [],
      findReviewIdsByReplyStage: async () => [],
    })

    const result = await adapter.getEffectiveReplyByReviewId(REVIEW, ORG)

    expect(result).toMatchObject({
      kind: 'google_observation',
      id: 'observation-1',
      source: 'google_sync',
      status: 'published',
      text: 'Thank you for your review.',
      publishedAt: providerUpdatedAt,
      updatedAt: observedAt,
    })
  })

  it.each(['direct', 'carried', 'replacement'])(
    'recognises ownership of a %s Google reply',
    async (kind) => {
      const internal = makeReply({ id: replyId('internal-1') })
      const adapter = setup([internal], async () => ({
        state: 'live',
        id: 'observation-1',
        reviewId: REVIEW,
        organizationId: ORG,
        text: internal.text,
        observationRevision: 2,
        provenance: kind === 'direct' ? 'repkey_confirmed' : 'external_or_unknown',
        matchedReplyId: kind === 'direct' ? internal.id : null,
        carriedReplyId: kind === 'carried' ? internal.id : null,
        providerUpdatedAt: NOW,
        observedAt: NOW,
      }))

      const result = await adapter.getEffectiveReplyByReviewId(REVIEW, ORG)
      if (kind === 'replacement') {
        expect(result).toMatchObject({
          kind: 'google_observation',
          source: 'google_sync',
        })
      } else {
        expect(result).toEqual({ kind: 'reply', ...internal })
      }
    },
  )

  it.each(['direct', 'carried'])(
    'returns the %s live wording alongside a replacement draft',
    async (kind) => {
      const draft = makeReply({
        status: 'draft',
        text: 'Replacement',
        publishedAt: null,
        publicationState: null,
      })
      const adapter = setup([draft], async () => ({
        state: 'live',
        id: 'public-answer',
        reviewId: REVIEW,
        organizationId: ORG,
        text: 'Still live',
        observationRevision: 3,
        provenance: kind === 'direct' ? 'repkey_confirmed' : 'external_or_unknown',
        matchedReplyId: kind === 'direct' ? draft.id : null,
        carriedReplyId: kind === 'carried' ? draft.id : null,
        providerUpdatedAt: NOW,
        observedAt: NOW,
      }))

      await expect(
        adapter.getEffectiveReplyByReviewId(REVIEW, ORG),
      ).resolves.toMatchObject({
        kind: 'reply',
        status: 'draft',
        text: 'Replacement',
        liveGoogleReply: { kind: 'google_observation', text: 'Still live' },
      })
    },
  )

  it('keeps the editable internal reply and tells the pane Google no longer shows it', async () => {
    const internal = makeReply()
    const adapter = setup([internal], async () => ({
      state: 'absent',
      observationRevision: 7,
    }))
    await expect(adapter.getEffectiveReplyByReviewId(REVIEW, ORG)).resolves.toEqual({
      kind: 'reply',
      ...internal,
      googleReplyAbsent: true,
      googleReplyRemovalRevision: 7,
    })
  })
})

describe('getReplyMilestonesByReviewIds', () => {
  it('delegates the whole batch to one content-free source read', async () => {
    const secondReview = reviewId('d4000000-0000-4000-8000-000000000011')
    const firstSubmittedAt = new Date('2026-07-18T10:00:00Z')
    const firstPublishedAt = new Date('2026-07-19T10:00:00Z')
    const findMilestonesByReviewIds = vi.fn(async () => [
      {
        reviewId: REVIEW,
        firstSubmittedAt,
        firstPublishedAt,
      },
    ])
    const findByReviewId = vi.fn(async () => [])
    const source = {
      findByReviewId,
      findMilestonesByReviewIds,
    } as unknown as ReplyLookupSource
    const adapter = createReplyLookupAdapter(source) as ReplyLookupPort

    const result = await adapter.getReplyMilestonesByReviewIds(
      [REVIEW, secondReview],
      ORG,
    )

    expect(findMilestonesByReviewIds).toHaveBeenCalledOnce()
    expect(findMilestonesByReviewIds).toHaveBeenCalledWith([REVIEW, secondReview], ORG)
    expect(findByReviewId).not.toHaveBeenCalled()
    expect(result).toEqual(
      new Map([
        [
          REVIEW,
          {
            firstSubmittedAt,
            firstPublishedAt,
          },
        ],
      ]),
    )
  })
})

describe('getGoogleReplyHeadsByReviewIds', () => {
  it('keys one content-free source batch by review', async () => {
    const neverRead = reviewId('d4000000-0000-4000-8000-000000000012')
    const head = {
      reviewId: REVIEW,
      propertyId: propertyId('d4000000-0000-4000-8000-0000000000f1'),
      observationRevision: 4,
      sourceEpoch: 1,
      materialReviewRevision: 2,
      state: 'live' as const,
      change: 'added' as const,
      resolution: 'external_current_live' as const,
      provenance: 'external_or_unknown' as const,
      matchedReplyId: null,
      matchedPublicationCycle: null,
      observedAt: NOW,
    }
    const findCurrentGoogleReplyHeadsByReviewIds = vi.fn(async () => [head])
    const source = {
      findCurrentGoogleReplyHeadsByReviewIds,
    } as unknown as ReplyLookupSource
    const adapter = createReplyLookupAdapter(source)

    const result = await adapter.getGoogleReplyHeadsByReviewIds([REVIEW, neverRead], ORG)

    expect(findCurrentGoogleReplyHeadsByReviewIds).toHaveBeenCalledOnce()
    expect(findCurrentGoogleReplyHeadsByReviewIds).toHaveBeenCalledWith(
      [REVIEW, neverRead],
      ORG,
    )
    expect(result).toEqual(new Map([[REVIEW, head]]))
  })
})

describe('getReplyStatesByReviewIds', () => {
  it('selects the effective reply from one content-free source batch', async () => {
    const secondReview = reviewId('d4000000-0000-4000-8000-000000000011')
    const findStatesByReviewIds = vi.fn(async () => [
      {
        reviewId: REVIEW,
        source: 'google_sync' as const,
        status: 'published' as const,
        publicationState: 'published' as const,
        publicationLastErrorClass: null,
        updatedAt: NOW,
      },
      {
        reviewId: REVIEW,
        source: 'internal' as const,
        status: 'pending_approval' as const,
        publicationState: null,
        publicationLastErrorClass: null,
        updatedAt: NOW,
      },
      {
        reviewId: secondReview,
        source: 'google_sync' as const,
        status: 'published' as const,
        publicationState: 'published' as const,
        publicationLastErrorClass: null,
        updatedAt: NOW,
      },
    ])
    const findByReviewId = vi.fn(async () => [])
    const adapter = createReplyLookupAdapter({
      findByReviewId,
      getCurrentGoogleReplyByReviewId: async () => null,
      findMilestonesByReviewIds: async () => [],
      findCurrentGoogleReplyHeadsByReviewIds: async () => [],
      findStatesByReviewIds,
      findReviewIdsByReplyStage: async () => [],
    })

    const result = await adapter.getReplyStatesByReviewIds([REVIEW, secondReview], ORG)

    expect(findStatesByReviewIds).toHaveBeenCalledOnce()
    expect(findStatesByReviewIds).toHaveBeenCalledWith([REVIEW, secondReview], ORG)
    expect(findByReviewId).not.toHaveBeenCalled()
    expect(result).toEqual(
      new Map([
        [
          REVIEW,
          {
            status: 'pending_approval',
            publicationState: null,
            publicationLastErrorClass: null,
            updatedAt: NOW,
          },
        ],
        [
          secondReview,
          {
            status: 'published',
            publicationState: 'published',
            publicationLastErrorClass: null,
            updatedAt: NOW,
          },
        ],
      ]),
    )
  })
})

describe('findReviewIdsByReplyStage', () => {
  it('partitions effective replies and gives internal state precedence', async () => {
    const waitingReview = reviewId('d4000000-0000-4000-8000-000000000011')
    const needsReplyReview = reviewId('d4000000-0000-4000-8000-000000000012')
    const findReviewIdsByReplyStage = vi.fn(async () => [
      { reviewId: REVIEW, source: 'google_sync' as const, stage: 'waiting' as const },
      {
        reviewId: REVIEW,
        source: 'internal' as const,
        stage: 'awaiting' as const,
      },
      {
        reviewId: waitingReview,
        source: 'google_sync' as const,
        stage: 'waiting' as const,
      },
      {
        reviewId: needsReplyReview,
        source: 'google_sync' as const,
        stage: 'waiting' as const,
      },
      {
        reviewId: needsReplyReview,
        source: 'internal' as const,
        stage: 'needs_reply' as const,
      },
    ])
    const adapter = createReplyLookupAdapter({
      findByReviewId: async () => [],
      getCurrentGoogleReplyByReviewId: async () => null,
      findMilestonesByReviewIds: async () => [],
      findCurrentGoogleReplyHeadsByReviewIds: async () => [],
      findStatesByReviewIds: async () => [],
      findReviewIdsByReplyStage,
    })

    const result = await adapter.findReviewIdsByReplyStage(ORG)

    expect(findReviewIdsByReplyStage).toHaveBeenCalledWith(ORG, undefined)
    expect(result).toEqual({ awaiting: [REVIEW], waiting: [waitingReview] })
  })
})
