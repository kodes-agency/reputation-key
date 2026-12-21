import { describe, it, expect } from 'vitest'
import {
  reviewablePublication,
  decisionForReply,
  timedAdoptionMatches,
} from './reviewed-publication'

const failure = {
  status: 'publish_failed',
  publicationState: 'terminal',
  publicationLastErrorClass: 'retryable',
  publicationCycle: 3,
  publicationAttempts: 2,
} as const
const pending = {
  status: 'pending_approval',
  publicationState: null,
  publicationLastErrorClass: null,
  publicationCycle: 0,
  publicationAttempts: 0,
} as const
const reasons = {
  guest: 'same',
  origin: 'valid',
  content: true,
  details: true,
  ai: false,
} as const
const identity = {
  adoptionId: 'adoption-a',
  end: 5000,
  reviewedInputVersion: 'a',
  sourceEpoch: 1,
  materialReviewRevision: 1,
  expectedReplyDigest: 'exact',
  normalizationVersion: 'google-reply-v1',
} as const
const attempt = { ...identity, claimedAt: 4999, outcome: 'retryable_failure' } as const

describe('return for review is a distinct decision', () => {
  it('only considers an actual pending reply or conclusive failure', () => {
    expect(reviewablePublication(pending, null)).toBe('approve')
    expect(
      reviewablePublication(
        { ...pending, publicationState: 'cancelled', publicationCycle: 1 },
        null,
      ),
    ).toBe('approve')
    expect(reviewablePublication(failure, 'retryable_failure')).toBe('retry')
    expect(reviewablePublication({ ...failure, publicationAttempts: 0 }, null)).toBe(
      'retry',
    )
    expect(
      reviewablePublication(
        { ...failure, publicationLastErrorClass: 'terminal_rejection' },
        'terminal_rejection',
      ),
    ).toBe('retry')
    for (const outcome of [
      null,
      'terminal_rejection',
      'confirmed',
      'superseded',
      'sending',
      'ambiguous',
      'provider_outcome_pending',
    ])
      expect(reviewablePublication(failure, outcome)).toBeNull()
    for (const state of [
      'sending',
      'ambiguous',
      'published',
      'authorized',
      'cancelled',
      null,
    ] as const)
      expect(
        reviewablePublication(
          { ...failure, publicationState: state },
          'retryable_failure',
        ),
      ).toBeNull()
    expect(
      reviewablePublication(
        { ...failure, publicationLastErrorClass: 'ambiguous' },
        'ambiguous',
      ),
    ).toBeNull()
    expect(
      reviewablePublication({ ...failure, publicationLastErrorClass: null }, null),
    ).toBeNull()
  })
  it('keeps all reasons and chooses a single cancellation cause', () => {
    expect(decisionForReply('approve', reasons)).toEqual({ kind: 'approve' })
    expect(decisionForReply('retry', reasons)).toEqual({ kind: 'retry' })
    expect(decisionForReply('approve', { ...reasons, origin: 'wording' })).toMatchObject({
      kind: 'return',
      cause: 'policy',
      reasons: ['wording'],
    })
    expect(decisionForReply('retry', { ...reasons, guest: 'missing' })).toMatchObject({
      kind: 'return',
      cause: 'policy',
      reasons: ['missing'],
    })
    expect(
      decisionForReply('retry', {
        ...reasons,
        guest: 'changed',
        details: false,
        content: false,
      }),
    ).toMatchObject({
      kind: 'return',
      cause: 'source_changed',
      reasons: ['changed', 'details', 'content'],
    })
    expect(
      decisionForReply('approve', {
        ...reasons,
        ai: true,
        origin: 'writer',
        guest: 'changed',
      }),
    ).toMatchObject({
      kind: 'return',
      cause: 'ai_draft_withdrawn',
      reasons: ['changed', 'writer'],
    })
  })
  it('limits the time exception to this exact prior adoption and a settled earlier claim', () => {
    expect(timedAdoptionMatches(identity, attempt)).toBe(true)
    for (const patch of [
      { claimedAt: 5000 },
      { adoptionId: 'adoption-b' },
      { adoptionId: null },
      { end: 5001 },
      { reviewedInputVersion: 'b' },
      { sourceEpoch: 2 },
      { materialReviewRevision: 2 },
      { normalizationVersion: 'future' },
      { expectedReplyDigest: 'different' },
      { outcome: 'ambiguous' },
      { outcome: 'confirmed' },
      { outcome: 'sending' },
    ])
      expect(timedAdoptionMatches(identity, { ...attempt, ...patch })).toBe(false)
    expect(
      timedAdoptionMatches(
        { ...identity, adoptionId: null },
        { ...attempt, adoptionId: null },
      ),
    ).toBe(false)
  })
})
