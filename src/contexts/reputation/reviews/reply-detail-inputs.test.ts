import { describe, expect, it } from 'vitest'
import type { Database } from '#/shared/db'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import {
  createReplyDetailInputsRead,
  toReplyDetailInputs,
  type ReplyDetailInputsRow,
} from './reply-detail-inputs.server'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const REQUEST = {
  organizationId: organizationId('org-1'),
  propertyId: propertyId('7d0c2a4e-1f1b-4c8e-9d34-0a1b2c3d4e5f'),
  reviewId: reviewId('1b9f4c3e-7a2d-4e6f-8b1a-2c3d4e5f6a7b'),
}
const VERSION = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c'

function row(overrides: Partial<ReplyDetailInputsRow> = {}): ReplyDetailInputsRow {
  return {
    organizationId: REQUEST.organizationId,
    propertyId: REQUEST.propertyId,
    reviewId: REQUEST.reviewId,
    sourceContentState: 'active',
    reviewSourceEpoch: 2,
    reviewSourceRevision: 7,
    contentSourceEpoch: 2,
    contentSourceRevision: 7,
    platform: 'google',
    externalLocationId: 'locations/1',
    externalId: 'reviews/1',
    googleConnectionId: '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
    contentExpiresAt: new Date(NOW.getTime() + 60_000),
    replyInputVersion: VERSION,
    ...overrides,
  }
}

describe('toReplyDetailInputs', () => {
  it('returns the current source metadata and its version, with no review content', () => {
    const result = toReplyDetailInputs(REQUEST, row(), NOW)

    expect(result).toEqual({
      status: 'eligible',
      ...REQUEST,
      sourceBinding: expect.any(String),
      sourceEpoch: 2,
      sourceRevision: 7,
      contentExpiresAtEpochMillis: NOW.getTime() + 60_000,
      replyInputVersion: VERSION,
    })
    expect(JSON.stringify(result)).not.toMatch(/reviews\/1|locations\/1/)
  })

  it('carries a null version while the protected default is not active', () => {
    const result = toReplyDetailInputs(REQUEST, row({ replyInputVersion: null }), NOW)

    expect(result).toMatchObject({ status: 'eligible', replyInputVersion: null })
  })

  it('normalises the version to lower case', () => {
    const result = toReplyDetailInputs(
      REQUEST,
      row({ replyInputVersion: VERSION.toUpperCase() }),
      NOW,
    )

    expect(result).toMatchObject({ replyInputVersion: VERSION })
  })

  it.each([
    ['no row', undefined],
    ['another organisation', row({ organizationId: 'org-2' })],
    ['another property', row({ propertyId: 'ffffffff-1f1b-4c8e-9d34-0a1b2c3d4e5f' })],
    ['another review', row({ reviewId: 'ffffffff-7a2d-4e6f-8b1a-2c3d4e5f6a7b' })],
    ['expired content', row({ contentExpiresAt: NOW })],
    ['no expiry clock', row({ contentExpiresAt: null })],
    ['provider-deleted content', row({ sourceContentState: 'provider_deleted' })],
    ['an epoch the content row does not share', row({ contentSourceEpoch: 3 })],
    ['a revision the content row does not share', row({ contentSourceRevision: 8 })],
    ['an unsafe revision', row({ reviewSourceRevision: '9007199254740993' })],
    ['a malformed version', row({ replyInputVersion: 'not-a-uuid' })],
  ])('is unavailable for %s', (_label, candidate) => {
    expect(toReplyDetailInputs(REQUEST, candidate, NOW)).toEqual({
      status: 'unavailable',
    })
  })

  it('changes the binding when the connection, location or external id changes', () => {
    const binding = (candidate: ReplyDetailInputsRow) => {
      const result = toReplyDetailInputs(REQUEST, candidate, NOW)
      return result.status === 'eligible' ? result.sourceBinding : null
    }
    const base = binding(row())

    expect(binding(row())).toBe(base)
    expect(binding(row({ googleConnectionId: null }))).not.toBe(base)
    expect(binding(row({ externalLocationId: 'locations/2' }))).not.toBe(base)
    expect(binding(row({ externalId: 'reviews/2' }))).not.toBe(base)
    expect(binding(row({ contentExpiresAt: new Date(NOW.getTime() + 120_000) }))).toBe(
      base,
    )
  })
})

describe('createReplyDetailInputsRead', () => {
  it('answers unavailable for a non-UUID Property or Review without querying', async () => {
    // Any database access on this stand-in throws.
    const read = createReplyDetailInputsRead({
      db: {} as Database,
      clock: () => NOW,
    })

    await expect(read({ ...REQUEST, reviewId: reviewId('rev-1') })).resolves.toEqual({
      status: 'unavailable',
    })
    await expect(read({ ...REQUEST, propertyId: propertyId('prop-1') })).resolves.toEqual(
      { status: 'unavailable' },
    )
  })
})
