// The in-memory Inbox runs the real detail use case against the story-only
// review sources: one seeded source per Organization, Property and Review
// feeds both the snippet and the reply input metadata read.
import { describe, expect, it } from 'vitest'
import { createInboxContainer, inboxTestIds, makeInboxItem } from './inbox-container'
import type { StoryReplySource, StoryReplySourceRead } from './story-only-reply-sources'
import type { AuthContext } from '#/shared/domain/auth-context'
import { inboxItemId, propertyId, reviewId } from '#/shared/domain/ids'

const ITEM = 'rev-00000000-0000-0000-0000-00000000000a'
const PRAISE_VERSION = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c'
const CHARGE_VERSION = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d'
const CONTAINER_START = new Date('2025-01-15T12:00:00Z')

const MANAGER = {
  organizationId: inboxTestIds.ORG,
  userId: inboxTestIds.USER,
  role: 'AccountAdmin',
} as AuthContext

const PRAISE: StoryReplySource = {
  organizationId: inboxTestIds.ORG,
  propertyId: inboxTestIds.PROP,
  reviewId: reviewId(ITEM),
  original: 'Wonderful stay, spotless rooms.',
  translation: null,
  rating: 5,
  replyInputVersion: PRAISE_VERSION,
  sourceEpoch: 1,
  sourceRevision: 2,
  sourceBinding: 'story-binding-1',
  contentExpiresAt: new Date(CONTAINER_START.getTime() + 86_400_000),
}
const CHARGE: StoryReplySource = {
  ...PRAISE,
  original: 'Me cobraron dos veces.',
  translation: 'I was charged twice.',
  rating: 1,
  replyInputVersion: CHARGE_VERSION,
}

function setup(source: StoryReplySource | null = PRAISE) {
  const container = createInboxContainer()
  container.seed([makeInboxItem({ id: ITEM, sourceType: 'review', rating: 2 })])
  if (source) container.replySources.put(source)
  const reads: StoryReplySourceRead[] = []
  const detail = () =>
    container.inboxPublicApi.getInboxItemDetail(
      { inboxItemId: inboxItemId(ITEM) },
      MANAGER,
    )
  /** Run `change` once, right after the `nth` read of `kind`. */
  const changeAfter = (kind: StoryReplySourceRead, nth: number, change: () => void) => {
    let seen = 0
    container.replySources.onRead((read) => {
      reads.push(read)
      if (read === kind && ++seen === nth) change()
    })
  }
  return { container, detail, reads, changeAfter }
}

async function expectDiscarded(run: Promise<unknown>) {
  await expect(run).rejects.toMatchObject({
    _tag: 'InboxError',
    code: 'revision_conflict',
  })
}

describe('in-memory Inbox reply input fence', () => {
  it('keeps the canned display and no version for a review without a seeded source', async () => {
    const { detail } = setup(null)

    const result = await detail()

    expect(result).toMatchObject({
      reviewText: 'Test review text',
      reviewRating: 4,
      reviewContentStatus: 'available',
    })
    expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
  })

  it('serves the seeded words, translation and rating under their fixed version', async () => {
    const { detail, reads, changeAfter } = setup(CHARGE)
    changeAfter('inputs', 99, () => undefined)

    const result = await detail()

    expect(result).toMatchObject({
      reviewText: CHARGE.original,
      reviewTranslatedText: CHARGE.translation,
      reviewRating: 1,
      replyInputVersion: CHARGE_VERSION,
    })
    // Not the queue row's rating (2): the source fixture owns the stars.
    expect(result.reviewRating).not.toBe(2)
    expect(reads).toEqual(['inputs', 'snippet', 'inputs'])
    // Reads never mint a version.
    expect((await detail()).replyInputVersion).toBe(CHARGE_VERSION)
  })

  it.each([
    ['after the first check', 'inputs', 1],
    ['after the snippet', 'snippet', 1],
  ] as const)(
    'discards praise replaced by a disputed charge %s; a fresh read shows the charge',
    async (_label, kind, nth) => {
      const { container, detail, changeAfter } = setup()
      changeAfter(kind, nth, () => container.replySources.put(CHARGE))

      await expectDiscarded(detail())

      container.replySources.onRead(null)
      const fresh = await detail()
      expect(fresh).toMatchObject({
        reviewText: CHARGE.original,
        reviewRating: 1,
        replyInputVersion: CHARGE_VERSION,
      })
      // The Inbox revision never moved.
      expect(fresh.item.commandRevision).toBe(1)
    },
  )

  it('leaves the old pair stale when the source changes just after the second check', async () => {
    const { container, detail, changeAfter } = setup()
    changeAfter('inputs', 2, () => container.replySources.put(CHARGE))

    const shown = await detail()
    container.replySources.onRead(null)

    expect(shown).toMatchObject({ reviewRating: 5, replyInputVersion: PRAISE_VERSION })
    const current = await container.replySources.readReplyDetailInputs({
      organizationId: PRAISE.organizationId,
      propertyId: PRAISE.propertyId,
      reviewId: PRAISE.reviewId,
    })
    expect(current).toMatchObject({ replyInputVersion: CHARGE_VERSION })
  })

  it('handles deletion and reappearance', async () => {
    const { container, detail, changeAfter } = setup()
    changeAfter('inputs', 1, () => container.replySources.remove(PRAISE))

    const deleted = await detail()
    expect(deleted).toMatchObject({ reviewContentStatus: 'not_found', reviewText: null })
    expect(Object.hasOwn(deleted, 'replyInputVersion')).toBe(false)

    changeAfter('inputs', 1, () => container.replySources.put(PRAISE))
    await expectDiscarded(detail())

    container.replySources.onRead(null)
    expect((await detail()).replyInputVersion).toBe(PRAISE_VERSION)
  })

  it('gives an expired source its ordinary unavailable state', async () => {
    const { container, detail } = setup()
    container.advanceClock(86_400_000)

    const result = await detail()

    expect(result).toMatchObject({ reviewContentStatus: 'expired', reviewRating: null })
    expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
  })

  it('keeps the version across an identical refresh that renews expiry', async () => {
    const { container, detail, changeAfter } = setup()
    changeAfter('inputs', 1, () =>
      container.replySources.put({
        ...PRAISE,
        contentExpiresAt: new Date(PRAISE.contentExpiresAt.getTime() + 3_600_000),
      }),
    )

    expect((await detail()).replyInputVersion).toBe(PRAISE_VERSION)
  })

  it('serves a missing original as rating alone', async () => {
    const { detail } = setup({ ...PRAISE, original: null })

    expect(await detail()).toMatchObject({
      reviewContentStatus: 'available',
      reviewText: null,
      reviewRating: 5,
      replyInputVersion: PRAISE_VERSION,
    })
  })

  it('ignores a source seeded for another Property', async () => {
    const { detail } = setup({
      ...PRAISE,
      propertyId: propertyId('prop-00000000-0000-0000-0000-000000000002'),
    })

    const result = await detail()

    expect(result.reviewText).toBe('Test review text')
    expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
  })

  it('gives readers without reply.manage and feedback no version', async () => {
    const { container, detail } = setup()
    container.seed([makeInboxItem({ id: 'fb-1', sourceType: 'feedback' })])
    const reader = {
      ...MANAGER,
      role: 'Member',
      effectivePermissions: new Set(['inbox.read', 'review.read', 'feedback.read']),
      scopeByPermission: new Map([
        ['inbox.read', 'organization'],
        ['review.read', 'organization'],
        ['feedback.read', 'organization'],
      ]),
    } as AuthContext

    const read = await container.inboxPublicApi.getInboxItemDetail(
      { inboxItemId: inboxItemId(ITEM) },
      reader,
    )
    const feedback = await container.inboxPublicApi.getInboxItemDetail(
      { inboxItemId: inboxItemId('fb-1') },
      MANAGER,
    )

    expect(read.reviewText).toBe(PRAISE.original)
    expect(Object.hasOwn(read, 'replyInputVersion')).toBe(false)
    expect(Object.hasOwn(feedback, 'replyInputVersion')).toBe(false)
    expect((await detail()).replyInputVersion).toBe(PRAISE_VERSION)
  })
})
