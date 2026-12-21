// Shared fakes and builders for the reply operation tests

import { isDeepStrictEqual } from 'node:util'
import { vi, type Mock } from 'vitest'
import {
  nextPublicationState,
  PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
} from '../domain/reply-publication-workflow'
import type { ReplyDeps } from './reply-operations.server'
import type {
  ReplyRepository,
  ConditionalReplyUpdate,
  DraftReplyContent,
} from './reply-repository.port.server'
import type { ReplyCommandStore } from './reply-command-store.port.server'
import type { ReviewRepository } from '../reviews/review-repository.port.server'
import type { ReplyQueuePort } from '../publication/reply-queue.port.server'
import {
  createRecordedOutbox,
  type RecordedOutbox,
} from '#/shared/testing/recorded-outbox'
import type { DomainEvent } from '#/shared/events/events'
import type { Reply, Review } from '../domain/review-types'
import type { ReplyDispatchEvidence } from '../publication/reply-publication-dispatch-evidence.port.server'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { PropertyId } from '#/shared/domain/ids'
import {
  reviewId,
  replyId,
  organizationId,
  userId as toUserId,
  propertyId,
} from '#/shared/domain/ids'

export const ORG_ID = organizationId('org-1')
export const OTHER_ORG_ID = organizationId('org-isolated')
export const REVIEW_ID = reviewId('51000000-0000-4000-8000-000000000010')
export const REPLY_ID = replyId('51000000-0000-4000-8000-000000000020')
export const USER_ID = toUserId('user-1')
export const ADMIN_ID = toUserId('admin-1')
export const PROP_ID = propertyId('51000000-0000-4000-8000-000000000001')
export const NOW = new Date('2025-06-01T12:00:00Z')
export const ATTEMPT_STARTED_AT = new Date('2025-06-01T10:00:00Z')
export const WONT_SEND_AGAIN =
  "RepKey won't send this reply again because Google may already have it. Use Check Google again instead."

export function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    id: REVIEW_ID,
    organizationId: ORG_ID,
    propertyId: PROP_ID,
    platform: 'google',
    externalId: 'ext-1',
    externalLocationId: 'loc-1',
    googleConnectionId: null,
    reviewerName: 'Jane',
    reviewerProfilePhotoUrl: null,
    googleReviewUrl: null,
    rating: 5,
    text: 'Great!',
    translatedText: null,
    languageCode: 'en',
    reviewedAt: NOW,
    sentimentLabel: null,
    sentimentScore: null,
    sourceCreatedAt: NOW,
    sourceUpdatedAt: null,
    firstFetchedAt: NOW,
    lastFetchedAt: NOW,
    contentExpiresAt: null,
    contentHash: null,
    sourceSeenGeneration: null,
    sourceEpoch: 0,
    sourceRevision: 1,
    analysisSequence: 0,
    aiSourceByteLength: 1,
    aiSourceDigest: '0'.repeat(64),
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

export function makeReply(overrides: Partial<Reply> = {}): Reply {
  return {
    id: REPLY_ID,
    reviewId: REVIEW_ID,
    organizationId: ORG_ID,
    text: 'Thank you!',
    source: 'internal',
    status: 'draft',
    createdBy: USER_ID,
    approvedBy: null,
    rejectedBy: null,
    rejectionReason: null,
    aiGenerated: false,
    stateRevision: 1,
    submittedAt: null,
    approvedAt: null,
    publishedAt: null,
    publicationState: null,
    publicationCycle: 0,
    publicationAttempts: 0,
    publicationLastErrorClass: null,
    reconcileDueAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

export const makeStaffApi = (
  accessible: ReadonlyArray<PropertyId> | null,
): StaffPublicApi => ({
  getAccessiblePropertyIds: async () => accessible,
  getAssignedPortals: async () => [],
})

/**
 * A repository whose stored reply is `reply`. Draft saves go through one
 * shared double, so a later read finds what a save left.
 */
export const replyRepoWith = (
  reply: Reply | null,
  overrides: Partial<FakeReplyRepository> = {},
): FakeReplyRepository => {
  const drafts = createDraftSaveDouble(reply)
  return {
    ...makeDeps().replyRepo,
    saveDraft: drafts.saveDraft,
    findInternalByReviewId: vi.fn(async () => drafts.current()),
    ...overrides,
  }
}

type SaveDraft = ReplyRepository['saveDraft']

/** The shared draft save double: its guarded write and the row it holds. */
export type DraftSaveDouble = Readonly<{
  saveDraft: Mock<SaveDraft>
  /** The stored reply, as a read inside the double would find it. */
  current: () => Reply | null
  /** Saves that changed the stored row. */
  writes: () => number
}>

/** Provenance a save may carry beside its words. */
const DRAFT_METADATA = [
  'replyLanguageTag',
  'templateLayer',
  'templateRef',
  'templateRevision',
  'templateWordingKey',
  'voiceDigest',
  'voiceChoices',
] as const

/** Draft or rejected, with no publication open: what a save may start from. */
const mayBeSavedOver = (reply: Reply): boolean =>
  (reply.status === 'draft' || reply.status === 'rejected') &&
  (reply.publicationState === null || reply.publicationState === 'cancelled')

/** The base names the stored row exactly, revision included. */
const isExactBase = (stored: Reply, base: Reply): boolean =>
  stored.id === base.id &&
  stored.organizationId === base.organizationId &&
  stored.status === base.status &&
  stored.publicationState === base.publicationState &&
  stored.publicationCycle === base.publicationCycle &&
  stored.stateRevision === base.stateRevision

/** The existing canonical rule: the words are the trimmed text. */
const sameWords = (left: string, right: string): boolean => left.trim() === right.trim()

/** Metadata the save names that differs from the stored row. Omitted means kept. */
const substitutesMetadata = (stored: Reply, content: DraftReplyContent): boolean =>
  DRAFT_METADATA.some(
    (key) =>
      content[key] !== undefined &&
      !isDeepStrictEqual(content[key] ?? null, stored[key] ?? null),
  )

/**
 * The draft save as the repository decides it, written from the save rule
 * (domain/reply-ai-text.ts, `compare_draft`) and never from the store:
 *
 *   - the base must be the stored row exactly and a reply a save may start
 *     from; otherwise nothing is written (a competing save, a retry of a save
 *     that already committed, a reply in publication);
 *   - a guarded library selection (a non-null template layer with its guard)
 *     is its own path and writes even when the words are equal;
 *   - the same words (trimmed) with metadata that differs are refused;
 *   - the same words on a draft write nothing and keep the revision;
 *   - the same words on a rejected reply reopen it once as a draft with its
 *     stored text, authorship, attachments and binding;
 *   - other words are the manager's: one new revision, human-authored.
 */
export function createDraftSaveDouble(initial: Reply | null = null): DraftSaveDouble {
  let stored = initial
  let writes = 0
  const write = (next: Reply): Reply => {
    stored = next
    writes += 1
    return next
  }
  const saveDraft = vi.fn<SaveDraft>(async (base, content, now, guard) => {
    const current = stored ?? base
    if (!mayBeSavedOver(base) || !isExactBase(current, base)) return null
    const { fenceStateRevision: _fence, ...fields } = content
    const changed = {
      ...current,
      status: 'draft' as const,
      rejectedBy: null,
      rejectionReason: null,
      stateRevision: current.stateRevision + 1,
      updatedAt: now ?? NOW,
    }
    const selection = guard !== undefined && content.templateLayer != null
    if (selection || !sameWords(content.text, current.text)) {
      return write({ ...changed, ...fields, aiGenerated: false })
    }
    if (substitutesMetadata(current, content)) return null
    stored = current
    return current.status === 'rejected' ? write(changed) : current
  })
  return { saveDraft, current: () => stored, writes: () => writes }
}

/** Deps whose reply repository finds `reply` for the review. */
export const depsWith = (
  reply: Reply | null,
  overrides: Partial<FakeReplyRepository> = {},
  depsOverrides: Partial<ReplyDeps> = {},
): TestReplyDeps =>
  makeDeps({ replyRepo: replyRepoWith(reply, overrides), ...depsOverrides })

/**
 * The fake command store's guarded write. The production store owns its SQL
 * guard; here one overridable seam stands in for it, so a test can make any
 * store command lose its race by returning null.
 */
export type FakeGuardedWrite = (
  id: Reply['id'],
  organizationId: Reply['organizationId'],
  expectedStatuses: ReadonlyArray<Reply['status']>,
  updates: ConditionalReplyUpdate,
  now?: Date,
) => Promise<Reply | null>
export type FakeReplyRepository = ReplyRepository & {
  conditionalUpdate: FakeGuardedWrite
}

/**
 * In-memory fake of ReplyCommandStore (application zone must not import
 * infra). Mirrors the production contract: guarded conditionalUpdate first,
 * then the outbox fact; a lost race (conditionalUpdate → null) records
 * nothing. `getReplyRepo` resolves lazily so per-test replyRepo overrides
 * take effect.
 */
export function makeReplyCommandStoreFake(
  getReplyRepo: () => FakeReplyRepository,
  outbox: RecordedOutbox,
): ReplyCommandStore {
  const transition = async (
    reply: Reply,
    updates: ConditionalReplyUpdate,
    event: DomainEvent | null,
    now?: Date,
  ): Promise<Reply | null> => {
    const saved = await getReplyRepo().conditionalUpdate(
      reply.id,
      reply.organizationId,
      [reply.status],
      updates,
      now,
    )
    if (saved && event) await outbox.record(event)
    return saved
  }
  return {
    submitReply: transition,
    rejectReply: transition,
    // Authorize mirrors the production write — guarded status update
    // + the new publication-cycle fields — with the same domain pre-check.
    markPublicationAuthorized: async (reply, updates, facts, now) => {
      if (!nextPublicationState(reply.publicationState, 'authorize')) return null
      const saved = await transition(
        reply,
        {
          ...updates,
          publicationState: 'authorized',
          publicationCycle: facts.publicationIntent.publicationCycle,
          publicationAttempts: 0,
          publicationLastErrorClass: null,
          reconcileDueAt: new Date(
            (now ?? NOW).getTime() + PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
          ),
        },
        facts.lifecycleEvent,
        now,
      )
      if (saved) await outbox.record(facts.publicationIntent)
      return saved
    },
    // D4: mirrors the production settle — guarded write to publish_failed /
    // terminal / retryable, the fact only when the row was not already failed.
    // The CAS keeps the attempt's cycle, so the settled row carries it forward.
    settleNeverDispatchedAttempt: vi.fn(async (reply: Reply, event, now: Date) => {
      const settled = {
        status: 'publish_failed',
        publicationState: 'terminal',
        publicationLastErrorClass: 'retryable',
        reconcileDueAt: null,
      } as const
      const saved = await transition(
        reply,
        settled,
        reply.status === 'publish_failed' ? null : event,
        now,
      )
      return saved === null ? null : { ...reply, ...settled }
    }),
    // Job/sweep-facing methods are not exercised by the reply ops tests.
    markPublicationSending: vi.fn(),
    markProviderOutcomePendingObservation: vi.fn(),
    deferPendingPublicationObservation: vi.fn(),
    deferUncertainSend: vi.fn(),
    rescheduleAmbiguousReconciliation: vi.fn(),
    markPublicationTerminal: vi.fn(),
    markPublicationAmbiguous: vi.fn(),
    markPublicationRetryQueued: vi.fn(),
    cancelPublications: vi.fn(),
    // Edit-and-republish mirrors the production write: guarded published-only
    // transition with the edit fields + the updated fact.
    editPublishedReply: async (reply, command) => {
      if (reply.status !== 'published') return null
      const saved = await transition(
        reply,
        {
          text: command.text,
          status: 'approved',
          publicationState: 'authorized',
          publicationCycle: command.publicationIntent.publicationCycle,
          publicationAttempts: 0,
          publicationLastErrorClass: null,
          reconcileDueAt: new Date(
            (command.now ?? NOW).getTime() + PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
          ),
        },
        command.lifecycleEvent,
        command.now,
      )
      if (saved) await outbox.record(command.publicationIntent)
      return saved
    },
  }
}

export type TestReplyDeps = Omit<ReplyDeps, 'replyRepo'> & {
  replyRepo: FakeReplyRepository
  outbox: RecordedOutbox
}

export function makeDeps(overrides: Partial<ReplyDeps> = {}): TestReplyDeps {
  const outbox = createRecordedOutbox()
  const deps = {
    replyRepo: {
      createDraft: vi.fn(async (r: Reply) => r),
      // The draft save as the repository decides it, on the first base it is
      // given (createDraftSaveDouble).
      saveDraft: createDraftSaveDouble().saveDraft,
      // Default conditionalUpdate applies the delta onto a base reply and returns it,
      // mirroring the real atomic guard's success path. TOCTOU tests override this to
      // return null (lost race).
      conditionalUpdate: vi.fn(
        async (
          id: string,
          _org: unknown,
          _statuses: unknown,
          updates: Record<string, unknown>,
        ) => ({
          ...makeReply(),
          id,
          ...updates,
        }),
      ) as unknown as FakeGuardedWrite,
      findById: vi.fn(async () => null),
      findInternalByReviewId: vi.fn(async () => null),
      findCurrentPublicationAttemptStartedAt: vi.fn(async () => ATTEMPT_STARTED_AT),
      deleteDraft: vi.fn(async () => true),
    } as unknown as FakeReplyRepository,
    reviewRepo: {
      findById: vi.fn(async () => makeReview()),
    } as unknown as ReviewRepository,
    queue: {
      addPublishJob: vi.fn(async () => {}),
    } as unknown as ReplyQueuePort,
    googleReplyObservationStore: {
      allocateReadGeneration: vi.fn(async () => 1),
      findCurrentHead: vi.fn(async () => null),
      record: vi.fn(async (input: { observedText: string | null }) => ({
        observationRevision: 1,
        change: input.observedText === null ? ('deleted' as const) : ('added' as const),
        resolution:
          input.observedText === null
            ? ('absent' as const)
            : ('confirmed_on_google' as const),
        matchedReplyId: input.observedText === null ? null : REPLY_ID,
        matchedPublicationCycle: input.observedText === null ? null : 1,
        duplicate: false,
      })),
    },
    commandStore: undefined as unknown as ReplyCommandStore,
    replyLibrary: { loadSnapshot: vi.fn(async () => null) },
    aiSuggestedDraftStore: {
      accept: vi.fn(async () => {
        throw new Error('accept is not configured for this test')
      }),
      assertCurrentBinding: vi.fn(async () => 'current' as const),
    },
    // Fail closed by default: only a test that names never_dispatched unlocks.
    dispatchEvidence: {
      findDispatchEvidence: vi.fn(
        async (): Promise<ReplyDispatchEvidence> => 'possibly_dispatched',
      ),
    },
    propertyPublicationScope: {
      getPublicationScope: vi.fn(async () => ({
        lifecycleState: 'active' as const,
        sourceEpoch: 0,
      })),
    },
    clock: () => NOW,
    idGen: () => REPLY_ID,
    staffPublicApi: makeStaffApi(null),
    ...overrides,
  }
  deps.commandStore = makeReplyCommandStoreFake(
    () => deps.replyRepo as FakeReplyRepository,
    outbox,
  )
  return { ...deps, replyRepo: deps.replyRepo as FakeReplyRepository, outbox }
}

export const MANAGER_CTX = {
  role: 'PropertyManager' as const,
  userId: USER_ID,
  organizationId: ORG_ID,
}
export const ADMIN_CTX = {
  role: 'AccountAdmin' as const,
  userId: ADMIN_ID,
  organizationId: ORG_ID,
}
export const MEMBER_CTX = {
  role: 'Member' as const,
  userId: USER_ID,
  organizationId: ORG_ID,
}
