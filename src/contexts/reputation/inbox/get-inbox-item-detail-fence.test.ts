import { describe, expect, it } from 'vitest'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type { ReplyDetailInputs } from '../reviews/reply-detail-inputs.port.server'
import { decideReplyInputFence } from './get-inbox-item-detail-fence.server'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const REQUEST = {
  organizationId: organizationId('org-1'),
  propertyId: propertyId('prop-1'),
  reviewId: reviewId('rev-1'),
}
const VERSION = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c'
const OTHER_VERSION = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d'
const UNAVAILABLE: ReplyDetailInputs = { status: 'unavailable' }

function eligible(
  overrides: Partial<Extract<ReplyDetailInputs, { status: 'eligible' }>> = {},
): ReplyDetailInputs {
  return {
    status: 'eligible',
    ...REQUEST,
    sourceBinding: 'binding-1',
    sourceEpoch: 1,
    sourceRevision: 4,
    contentExpiresAtEpochMillis: NOW.getTime() + 60_000,
    replyInputVersion: VERSION,
    ...overrides,
  }
}

const decide = (
  first: ReplyDetailInputs,
  second: ReplyDetailInputs,
  snippetAvailable = true,
) =>
  decideReplyInputFence({ request: REQUEST, first, second, snippetAvailable, now: NOW })

describe('decideReplyInputFence', () => {
  it('verifies the version when both reads agree on an eligible source', () => {
    expect(decide(eligible(), eligible())).toEqual({
      kind: 'verified',
      replyInputVersion: VERSION,
    })
  })

  it('lets a continuous renewal extend expiry under the same version', () => {
    const renewed = eligible({ contentExpiresAtEpochMillis: NOW.getTime() + 600_000 })

    expect(decide(eligible(), renewed)).toMatchObject({ kind: 'verified' })
  })

  describe('before protected activation (no version on either side)', () => {
    it.each([
      [
        'both eligible',
        eligible({ replyInputVersion: null }),
        eligible({ replyInputVersion: null }),
      ],
      ['both unavailable', UNAVAILABLE, UNAVAILABLE],
      [
        'a changed revision',
        eligible({ replyInputVersion: null }),
        eligible({ replyInputVersion: null, sourceRevision: 5 }),
      ],
      ['a vanished source', eligible({ replyInputVersion: null }), UNAVAILABLE],
    ])('keeps the ordinary detail: %s', (_label, first, second) => {
      expect(decide(first, second)).toEqual({ kind: 'ordinary' })
    })
  })

  describe('with an unavailable snippet', () => {
    it.each([
      ['an expired snippet', eligible(), UNAVAILABLE],
      ['a deleted source', eligible(), eligible({ replyInputVersion: OTHER_VERSION })],
      ['agreeing reads', eligible(), eligible()],
    ])('keeps the ordinary unavailable state: %s', (_label, first, second) => {
      expect(decide(first, second, false)).toEqual({ kind: 'ordinary' })
    })
  })

  describe('a changed or unverified source with a real version', () => {
    it.each([
      ['a new version', eligible(), eligible({ replyInputVersion: OTHER_VERSION })],
      ['a new revision', eligible(), eligible({ sourceRevision: 5 })],
      ['a new epoch', eligible(), eligible({ sourceEpoch: 2 })],
      ['a new binding', eligible(), eligible({ sourceBinding: 'binding-2' })],
      ['a source that vanished', eligible(), UNAVAILABLE],
      ['a source that reappeared', UNAVAILABLE, eligible()],
      ['activation between the reads', eligible({ replyInputVersion: null }), eligible()],
      [
        'a version cleared between the reads',
        eligible(),
        eligible({ replyInputVersion: null }),
      ],
      [
        'expiry passing before the second check',
        eligible(),
        eligible({ contentExpiresAtEpochMillis: NOW.getTime() }),
      ],
      ['another property', eligible(), eligible({ propertyId: propertyId('prop-2') })],
      ['another review', eligible(), eligible({ reviewId: reviewId('rev-2') })],
      [
        'another organisation',
        eligible({ organizationId: organizationId('org-2') }),
        eligible({ organizationId: organizationId('org-2') }),
      ],
    ])('discards the response: %s', (_label, first, second) => {
      expect(decide(first, second)).toEqual({ kind: 'discard' })
    })
  })
})
