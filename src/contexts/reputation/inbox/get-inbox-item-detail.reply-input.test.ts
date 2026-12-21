// The reply input fence on review detail: two primary metadata reads bracket
// the one snippet read, and only an agreeing pair lets the displayed words carry
// a version. Each race below changes the review's words and rating while the
// Inbox revision stays the same.

import { describe, expect, it, vi } from 'vitest'
import { getInboxItemDetail } from './get-inbox-item-detail.server'
import {
  feedbackId,
  inboxItemId,
  organizationId,
  propertyId,
  reviewId,
  userId,
} from '#/shared/domain/ids'
import type { InboxItem } from '../domain/inbox-types'
import type { InboxRepository } from './inbox-repository.port.server'
import type { ReplyLookupPort } from './reply-lookup.port.server'
import type { FeedbackHandlingStore } from './feedback-handling-store.port.server'
import type { ResponseTargetStore } from '../response-targets/store.port.server'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { ReadReplyEditor } from '../replies/reply-editor-inputs.contracts'
import type { Permission } from '#/shared/domain/permissions'
import type { DataScope } from '#/shared/domain/data-scope'
import type {
  ReadReplyDetailInputs,
  ReplyDetailInputs,
} from '../reviews/reply-detail-inputs.port.server'
import { isInboxError } from '../domain/inbox-errors'
import { reviewError } from '../domain/review-errors'
import { inertPropertyLookup } from './inert-property-lookup.test-fixtures'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const ORG = organizationId('org-1')
const PROP = propertyId('prop-1')
const OTHER_PROP = propertyId('prop-2')
const REVIEW = reviewId('rev-1')
const ITEM = inboxItemId('ii-1')
const USER = userId('user-1')
const PRAISE_VERSION = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c'
const CHARGE_VERSION = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d'

type Source = Readonly<{
  words: string | null
  rating: number
  version: string | null
  revision: number
  expiresAt: number
}>

const PRAISE: Source = {
  words: 'Wonderful stay, spotless rooms.',
  rating: 5,
  version: PRAISE_VERSION,
  revision: 3,
  expiresAt: NOW.getTime() + 86_400_000,
}
const CHARGE: Source = {
  words: 'I was charged twice and nobody answered.',
  rating: 1,
  version: CHARGE_VERSION,
  revision: 3,
  expiresAt: NOW.getTime() + 86_400_000,
}

type Hooks = Partial<Record<'afterFirst' | 'afterSnippet' | 'afterSecond', () => void>>

function item(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: ITEM,
    organizationId: ORG,
    propertyId: PROP,
    sourceType: 'review',
    sourceId: REVIEW,
    status: 'open',
    rating: null,
    sourceDate: NOW,
    platform: 'google',
    snippet: null,
    assignedTo: null,
    reviewerName: null,
    propertyName: null,
    isEscalated: false,
    escalatedAt: null,
    escalatedBy: null,
    escalationResolvedAt: null,
    escalationResolvedBy: null,
    closedAt: null,
    firstReplySubmittedAt: null,
    firstReplyPublishedAt: null,
    commandRevision: 7,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

/** One review source read by both the metadata check and the snippet read. */
function harness(opts: { item?: InboxItem; source?: Source | null; hooks?: Hooks } = {}) {
  const loaded = opts.item ?? item()
  let source: Source | null = opts.source === undefined ? PRAISE : opts.source
  let hooks: Hooks = opts.hooks ?? {}
  let now = NOW
  const events: string[] = []
  let inputReads = 0

  const live = () => source !== null && source.expiresAt > now.getTime()
  const readReplyDetailInputs = vi.fn<ReadReplyDetailInputs>(async (request) => {
    const answer: ReplyDetailInputs =
      source && live()
        ? {
            status: 'eligible',
            ...request,
            sourceBinding: 'google:locations/1:reviews/1',
            sourceEpoch: 1,
            sourceRevision: source.revision,
            contentExpiresAtEpochMillis: source.expiresAt,
            replyInputVersion: source.version,
          }
        : { status: 'unavailable' }
    inputReads += 1
    events.push('inputs')
    ;(inputReads % 2 === 1 ? hooks.afterFirst : hooks.afterSecond)?.()
    return answer
  })
  const findDetailById = vi.fn<InboxRepository['findDetailById']>(
    async (_id, _org, it) => {
      events.push('snippet')
      const current = it ?? loaded
      const isReview = current.sourceType === 'review'
      const status = !isReview
        ? null
        : !source
          ? 'not_found'
          : live()
            ? 'available'
            : 'expired'
      const available = status === 'available' && source !== null
      const detail = {
        item: current,
        reviewText: available ? source!.words : null,
        reviewTranslatedText: null,
        reviewerProfilePhotoUrl: null,
        googleReviewUrl: null,
        reviewContentStatus: status,
        reviewRating: available ? source!.rating : null,
        feedbackComment: isReview ? null : 'Private note',
        feedbackRatingValue: isReview ? null : 2,
      } as const
      hooks.afterSnippet?.()
      return detail
    },
  )
  const repo = {
    findById: async () => loaded,
    findDetailById,
  } as unknown as InboxRepository
  const replyLookup = {
    getEffectiveReplyByReviewId: async () => {
      events.push('reply')
      return null
    },
  } as unknown as ReplyLookupPort

  const useCase = (
    staff: StaffPublicApi = orgWideStaff,
    readReplyEditor?: ReadReplyEditor,
  ) =>
    getInboxItemDetail({
      repo,
      staffPublicApi: staff,
      replyLookup,
      propertyLookup: inertPropertyLookup,
      feedbackHandlingStore: {
        getState: async () => null,
      } as unknown as FeedbackHandlingStore,
      responseTargetStore: {
        getCycleTarget: async () => {
          events.push('target')
          return null
        },
      } as unknown as ResponseTargetStore,
      readReplyDetailInputs,
      readReplyEditor,
      clock: () => now,
    })

  return {
    useCase,
    events,
    readReplyDetailInputs,
    findDetailById,
    replace: (next: Source | null) => {
      source = next
    },
    setHooks: (next: Hooks) => {
      hooks = next
    },
    setNow: (next: Date) => {
      now = next
    },
  }
}

const orgWideStaff: StaffPublicApi = {
  getAccessiblePropertyIds: async () => null,
  getAssignedPortals: async () => [],
}

function ctx(
  permissions: ReadonlyArray<Permission>,
  scope: (permission: Permission) => DataScope = () => 'organization',
): AuthContext {
  return {
    organizationId: ORG,
    userId: USER,
    role: 'Member',
    effectivePermissions: new Set(permissions),
    scopeByPermission: new Map(permissions.map((p) => [p, scope(p)])),
  }
}

const MANAGER = ctx(['inbox.read', 'inbox.write', 'review.read', 'reply.manage'])
const READER = ctx(['inbox.read', 'review.read'])

async function discarded(run: Promise<unknown>) {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  )
  expect(isInboxError(error)).toBe(true)
  expect(error).toMatchObject({ code: 'revision_conflict' })
  // The discarded response leaves nothing of the review behind.
  expect(JSON.stringify(error)).not.toMatch(/Wonderful|charged/)
}

describe('getInboxItemDetail reply input fence', () => {
  it.each(['disabled', 'unlisted'])(
    'keeps the legacy reply and skips pilot reads when %s',
    async (mode) => {
      const h = harness()
      const editor = vi.fn<ReadReplyEditor>()
      const scope = vi.fn(
        ({ propertyId }: { propertyId: string }) => propertyId === OTHER_PROP,
      )
      const reader =
        mode === 'disabled' ? undefined : Object.assign(editor, { appliesTo: scope })
      if (!reader) Object.assign(h.readReplyDetailInputs, { appliesTo: scope })
      h.setHooks({ afterSnippet: () => h.replace(CHARGE) })

      const result = await h.useCase(orgWideStaff, reader)({ inboxItemId: ITEM }, MANAGER)

      expect(scope).toHaveBeenCalledWith({ organizationId: ORG, propertyId: PROP })
      expect(h.readReplyDetailInputs).not.toHaveBeenCalled()
      expect(editor).not.toHaveBeenCalled()
      expect(h.events).toContain('reply')
      expect(result.reviewText).toBe(PRAISE.words)
      expect(result).not.toHaveProperty('replyEditor')
      expect(result).not.toHaveProperty('replyInputVersion')
    },
  )

  it('discards the mixed read if the editor sees the changed version first', async () => {
    const h = harness()
    const read: ReadReplyEditor = async () => {
      h.replace(CHARGE)
      throw reviewError('invalid_transition', 'Source changed')
    }
    await discarded(h.useCase(orgWideStaff, read)({ inboxItemId: ITEM }, MANAGER))
    expect(h.readReplyDetailInputs).toHaveBeenCalledTimes(2)
    expect(h.findDetailById).toHaveBeenCalledOnce()
  })

  it('preserves an access refusal at the editor boundary', async () => {
    const h = harness()
    const read: ReadReplyEditor = async () => {
      throw reviewError('forbidden', 'No longer a manager')
    }
    await expect(
      h.useCase(orgWideStaff, read)({ inboxItemId: ITEM }, MANAGER),
    ).rejects.toMatchObject({ _tag: 'InboxError', code: 'forbidden' })
  })
  it('binds actual editor settings inside the same two source reads for managers only', async () => {
    const h = harness()
    const read = vi.fn<ReadReplyEditor>(async (input) => {
      h.events.push('settings')
      return {
        ...input,
        status: 'current',
        route: 'written',
        guestLanguage: 'es',
        defaultTarget: { kind: 'review_language' },
        propertyDefault: 'bg',
        action: null,
        targets: [],
        localReason: null,
        voiceVersion: 'voice',
        profileVersion: 'profile',
        catalogueVersion: 'catalogue',
      }
    })
    const run = h.useCase(orgWideStaff, read)
    const result = await run({ inboxItemId: ITEM }, MANAGER)
    expect(h.events.slice(-2)).toEqual(['settings', 'inputs'])
    expect(result).toMatchObject({
      reviewReplyLanguage: 'es',
      propertyDefaultReplyLanguage: 'bg',
      replyEditor: {
        status: 'current',
        replyInputVersion: PRAISE_VERSION,
        voiceVersion: 'voice',
        profileVersion: 'profile',
        catalogueVersion: 'catalogue',
        expectedReply: null,
      },
    })
    expect(read).toHaveBeenCalledWith(
      {
        propertyId: PROP,
        reviewId: REVIEW,
        replyInputVersion: PRAISE_VERSION,
        expectedReply: null,
        observedCycle: null,
      },
      MANAGER,
    )
    expect(await run({ inboxItemId: ITEM }, READER)).not.toHaveProperty('replyEditor')
    h.replace({ ...PRAISE, version: null })
    expect(await run({ inboxItemId: ITEM }, MANAGER)).toMatchObject({
      replyEditor: { status: 'unavailable' },
    })
    expect(read).toHaveBeenCalledTimes(1)
    h.replace(PRAISE)
    read.mockImplementationOnce(async (input) => ({
      ...(result.replyEditor as Awaited<ReturnType<ReadReplyEditor>>),
      ...input,
      replyInputVersion: CHARGE_VERSION,
    }))
    await discarded(run({ inboxItemId: ITEM }, MANAGER))
  })

  it('binds the version to the displayed words with exactly one snippet read', async () => {
    const h = harness()

    const result = await h.useCase()({ inboxItemId: ITEM }, MANAGER)

    expect(result).toMatchObject({
      reviewText: PRAISE.words,
      reviewRating: 5,
      replyInputVersion: PRAISE_VERSION,
    })
    expect(h.findDetailById).toHaveBeenCalledTimes(1)
    expect(h.readReplyDetailInputs).toHaveBeenCalledTimes(2)
    expect(h.readReplyDetailInputs).toHaveBeenCalledWith({
      organizationId: ORG,
      propertyId: PROP,
      reviewId: REVIEW,
    })
    // The first check finishes before the snippet read starts; the second runs
    // after the other detail reads.
    expect(h.events[0]).toBe('inputs')
    expect(h.events[1]).toBe('snippet')
    expect(h.events.at(-1)).toBe('inputs')
    expect(h.events.indexOf('reply')).toBeLessThan(h.events.lastIndexOf('inputs'))
    expect(h.events.indexOf('target')).toBeLessThan(h.events.lastIndexOf('inputs'))
  })

  it.each([
    ['after the first check', 'afterFirst'],
    ['after the snippet', 'afterSnippet'],
  ] as const)(
    'discards a response whose review changed %s, then shows the fresh one',
    async (_label, hook) => {
      const h = harness()
      h.setHooks({ [hook]: () => h.replace(CHARGE) })

      await discarded(h.useCase()({ inboxItemId: ITEM }, MANAGER))
      expect(h.findDetailById).toHaveBeenCalledTimes(1)

      h.setHooks({})
      const fresh = await h.useCase()({ inboxItemId: ITEM }, MANAGER)
      expect(fresh).toMatchObject({
        reviewText: CHARGE.words,
        reviewRating: 1,
        replyInputVersion: CHARGE_VERSION,
      })
      expect(fresh.item.commandRevision).toBe(7)
    },
  )

  it('hands out a version that a later change makes stale at use', async () => {
    const h = harness()
    h.setHooks({ afterSecond: () => h.replace(CHARGE) })

    const shown = await h.useCase()({ inboxItemId: ITEM }, MANAGER)

    expect(shown).toMatchObject({
      reviewText: PRAISE.words,
      replyInputVersion: PRAISE_VERSION,
    })
    const current = await h.readReplyDetailInputs({
      organizationId: ORG,
      propertyId: PROP,
      reviewId: REVIEW,
    })
    expect(current).toMatchObject({ replyInputVersion: CHARGE_VERSION })
  })

  it('keeps a deleted review in its ordinary unavailable state, without a version', async () => {
    const h = harness()
    h.setHooks({ afterFirst: () => h.replace(null) })

    const result = await h.useCase()({ inboxItemId: ITEM }, MANAGER)

    expect(result.reviewContentStatus).toBe('not_found')
    expect(result.reviewText).toBeNull()
    expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
  })

  it('discards a review that reappears between the checks', async () => {
    const h = harness({ source: null })
    h.setHooks({ afterFirst: () => h.replace(PRAISE) })

    await discarded(h.useCase()({ inboxItemId: ITEM }, MANAGER))
  })

  it('keeps an expired snippet ordinary, and discards one that expires after it was read', async () => {
    const expiring = { ...PRAISE, expiresAt: NOW.getTime() + 1_000 }
    const before = harness({ source: expiring })
    before.setHooks({ afterFirst: () => before.setNow(new Date(NOW.getTime() + 2_000)) })

    const expired = await before.useCase()({ inboxItemId: ITEM }, MANAGER)
    expect(expired.reviewContentStatus).toBe('expired')
    expect(Object.hasOwn(expired, 'replyInputVersion')).toBe(false)

    const after = harness({ source: expiring })
    after.setHooks({ afterSnippet: () => after.setNow(new Date(NOW.getTime() + 2_000)) })
    await discarded(after.useCase()({ inboxItemId: ITEM }, MANAGER))
  })

  it('keeps the version across an identical refresh that renews expiry', async () => {
    const h = harness()
    h.setHooks({
      afterFirst: () => h.replace({ ...PRAISE, expiresAt: PRAISE.expiresAt + 3_600_000 }),
    })

    const result = await h.useCase()({ inboxItemId: ITEM }, MANAGER)

    expect(result.replyInputVersion).toBe(PRAISE_VERSION)
  })

  it('carries a missing original as rating alone under its version', async () => {
    const h = harness({ source: { ...PRAISE, words: null } })

    const result = await h.useCase()({ inboxItemId: ITEM }, MANAGER)

    expect(result).toMatchObject({
      reviewContentStatus: 'available',
      reviewText: null,
      reviewRating: 5,
      replyInputVersion: PRAISE_VERSION,
    })
  })

  describe('before the protected activation', () => {
    it('serves the ordinary detail without a version, even across a change', async () => {
      const h = harness({ source: { ...PRAISE, version: null } })
      h.setHooks({
        afterFirst: () => h.replace({ ...CHARGE, version: null, revision: 4 }),
      })

      const result = await h.useCase()({ inboxItemId: ITEM }, MANAGER)

      expect(result.reviewText).toBe(CHARGE.words)
      expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
    })

    it('discards when activation lands between the checks', async () => {
      const h = harness({ source: { ...PRAISE, version: null } })
      h.setHooks({ afterSnippet: () => h.replace(PRAISE) })

      await discarded(h.useCase()({ inboxItemId: ITEM }, MANAGER))
    })
  })

  describe('readers who receive no version', () => {
    it('reads no metadata for a reader without reply.manage', async () => {
      const h = harness()

      const result = await h.useCase()({ inboxItemId: ITEM }, READER)

      expect(result.reviewText).toBe(PRAISE.words)
      expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
      expect(h.readReplyDetailInputs).not.toHaveBeenCalled()
    })

    it('reads no metadata when reply.manage does not reach the Property', async () => {
      const h = harness()
      const scoped = ctx(['inbox.read', 'review.read', 'reply.manage'], (p) =>
        p === 'reply.manage' ? 'assigned-properties' : 'organization',
      )
      const elsewhere: StaffPublicApi = {
        getAccessiblePropertyIds: async () => [OTHER_PROP],
        getAssignedPortals: async () => [],
      }

      const result = await h.useCase(elsewhere)({ inboxItemId: ITEM }, scoped)

      expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
      expect(h.readReplyDetailInputs).not.toHaveBeenCalled()
    })

    it('reads nothing when Property read access is denied', async () => {
      const h = harness()
      const scoped = ctx(
        ['inbox.read', 'review.read', 'reply.manage'],
        () => 'assigned-properties',
      )
      const elsewhere: StaffPublicApi = {
        getAccessiblePropertyIds: async () => [OTHER_PROP],
        getAssignedPortals: async () => [],
      }

      await expect(
        h.useCase(elsewhere)({ inboxItemId: ITEM }, scoped),
      ).rejects.toMatchObject({
        code: 'forbidden',
      })
      expect(h.readReplyDetailInputs).not.toHaveBeenCalled()
      expect(h.findDetailById).not.toHaveBeenCalled()
    })

    it('reads no metadata for private feedback', async () => {
      const h = harness({
        item: item({ sourceType: 'feedback', sourceId: feedbackId('fb-1') }),
      })
      const manager = ctx(['inbox.read', 'review.read', 'feedback.read', 'reply.manage'])

      const result = await h.useCase()({ inboxItemId: ITEM }, manager)

      expect(result.feedbackComment).toBe('Private note')
      expect(Object.hasOwn(result, 'replyInputVersion')).toBe(false)
      expect(h.readReplyDetailInputs).not.toHaveBeenCalled()
    })
  })

  it('fails the detail, with no partial response, when a metadata read fails', async () => {
    const h = harness()
    h.readReplyDetailInputs.mockRejectedValueOnce(new Error('primary unavailable'))

    await expect(h.useCase()({ inboxItemId: ITEM }, MANAGER)).rejects.toThrow(
      'primary unavailable',
    )
    expect(h.findDetailById).not.toHaveBeenCalled()
  })
})

it('keeps the original editor for other properties and never reads their reviewed settings', async () => {
  const settings = vi.fn<ReadReplyEditor>(async () => {
    throw new Error('Unlisted settings must not be read')
  })
  const reader = Object.assign(settings, {
    appliesTo: (scope: { organizationId: string; propertyId: string }) =>
      scope.organizationId === ORG && scope.propertyId === PROP,
  })
  const other = harness({ item: item({ propertyId: OTHER_PROP }) })
  const detail = await other.useCase(orgWideStaff, reader)({ inboxItemId: ITEM }, MANAGER)
  expect(detail).not.toHaveProperty('replyEditor')
  expect(settings).not.toHaveBeenCalled()
  const missing = harness({ source: null })
  await expect(
    missing.useCase(orgWideStaff, reader)({ inboxItemId: ITEM }, MANAGER),
  ).resolves.toMatchObject({ replyEditor: { status: 'unavailable' } })
})
