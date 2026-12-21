import { isDeepStrictEqual } from 'node:util'
import { and, eq, inArray, isNull, isNotNull, notExists, type SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { carryDraftMeasurement } from '#/shared/db/ai/draft-measurement-lineage'
import { endDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import { replyLocalSelections } from '#/shared/db/schema/reply-local-selections.schema'
import {
  replies,
  replyPublicationAttempts,
  replyPublicationAuthorizations as cycles,
  reviews,
} from '#/shared/db/schema/review.schema'
import type { Tx } from '#/shared/outbox/commit'
import { trace } from '#/shared/observability/trace'
import { aiTextRuleOf } from '../domain/reply-ai-text'
import { googleReplyTextDigest } from '../domain/google-reply-observation'
import {
  hasPublicationRecord,
  replyCommandMayStart,
  type ReplyCommand,
} from '../domain/reply-command-preconditions'
import type { PersistedPublicationState } from '../domain/reply-publication-workflow'
import { reviewError } from '../domain/review-errors'
import type { Reply } from '../domain/review-types'
import type {
  ConditionalReplyUpdate,
  ReplyRepository,
  DraftWriteGuard,
} from './reply-repository.port.server'
import {
  UNCERTAIN_ATTEMPT_OUTCOMES,
  type UncertainSendSnapshot,
} from './reply-writer.port.server'
import {
  aiDraftInputsAreCurrent,
  assertCurrentAiDraftBinding,
} from './ai-draft-binding.server'
import { replyFromRow, replyToRow } from './reply-mapper.server'
import { buildReplySetClause } from './reply-set-clause.server'
import { lockReplyTruthScope } from '../reviews/reply-truth-serialization.server'

/**
 * The commands whose write puts the reply's text forward: submit hands it to
 * an approver, and an approval, a retry and an edit authorize sending it to
 * Google. Each acts on whatever text the row holds at that moment (the
 * authorization digests it), so these writes also name the state revision the
 * caller read. A reply that was rejected, rewritten and submitted again is in
 * the same status and the same cycle as before, and it is a different reply.
 * So is a draft the AI draft purge emptied since: without the revision, a
 * submit that read the AI text would hand an approver a reply with no text.
 * Its revision moved, because the database advances it on every change of
 * text, status or authorship.
 */
const PUTS_TEXT_FORWARD: ReadonlySet<ReplyCommand> = new Set([
  'submit',
  'approve',
  'retry_publication',
  'edit_published',
])

/** What Delete reply leaves of a failed reply: the shape the AI draft purge
 * leaves a withdrawn one. The row stays for its publication record, with no
 * text, no authorship claim and no template, and the manager writes a new reply
 * into it. */
const RESTARTED_AFTER_FAILURE: ConditionalReplyUpdate = {
  status: 'draft',
  text: '',
  replyLanguageTag: null,
  templateLayer: null,
  templateRef: null,
  templateRevision: null,
  templateWordingKey: null,
  voiceDigest: null,
  voiceChoices: null,
  aiGenerated: false,
  rejectedBy: null,
  rejectionReason: null,
  publicationState: 'cancelled',
  publicationLastErrorClass: null,
  reconcileDueAt: null,
}

/** A retry's precondition reads how the last cycle failed: a failure of
 * unknown outcome is never sent again, and never deleted. The row must still say what the caller
 * read, so a snapshot that calls an uncertain reply settled matches no row. */
function sameFailureWhere(reply: Reply): SQL {
  return reply.publicationLastErrorClass === null
    ? isNull(replies.publicationLastErrorClass)
    : eq(replies.publicationLastErrorClass, reply.publicationLastErrorClass)
}

/** The row is still the reply the caller read: same status, same publication
 * state (NULL included), same cycle; for a command that puts its text
 * forward or saves a draft, the same state revision too; for a retry, the same failure. */
function replySnapshotWhere(
  reply: Reply,
  command: ReplyCommand,
  fenceStateRevision = false,
): SQL | undefined {
  return and(
    eq(replies.id, reply.id),
    eq(replies.organizationId, reply.organizationId),
    eq(replies.status, reply.status),
    reply.publicationState === null
      ? isNull(replies.publicationState)
      : eq(replies.publicationState, reply.publicationState),
    eq(replies.publicationCycle, reply.publicationCycle),
    PUTS_TEXT_FORWARD.has(command) || fenceStateRevision
      ? eq(replies.stateRevision, reply.stateRevision)
      : undefined,
    command === 'retry_publication' ||
      (command === 'delete' && reply.status === 'publish_failed')
      ? sameFailureWhere(reply)
      : undefined,
  )
}

/**
 * D3/D4 compare-and-set for the current attempt: the row must still have the
 * snapshot's status, publication state, cycle, attempt number and state
 * revision (and, for terminal ambiguity, its last error class). A later
 * attempt, a new cycle, a heal, a cancellation or another settlement all miss.
 */
function uncertainAttemptWhere(reply: Reply, snapshot: UncertainSendSnapshot) {
  return and(
    eq(replies.id, reply.id),
    eq(replies.organizationId, reply.organizationId),
    eq(replies.status, snapshot.status),
    eq(replies.publicationState, snapshot.publicationState),
    eq(replies.publicationCycle, reply.publicationCycle),
    eq(replies.publicationAttempts, reply.publicationAttempts),
    eq(replies.stateRevision, reply.stateRevision),
    snapshot.lastErrorClass
      ? eq(replies.publicationLastErrorClass, snapshot.lastErrorClass)
      : undefined,
  )
}

/** Withdrawal cannot downgrade a reviewed submission or retry. A draft
 * written before enrolment may still have no origin after cancellation.
 * Require new wording before it can enter the ordinary approval path. */
function legacyWordingAllowed(tx: Tx, reply: Reply, command: ReplyCommand) {
  const resubmitting = command === 'submit' && reply.publicationCycle > 0
  return and(
    isNull(replies.originKind),
    isNull(replies.submittedInputVersion),
    resubmitting ? eq(replies.text, reply.text) : undefined,
    command === 'retry_publication' || resubmitting
      ? notExists(
          tx
            .select({ id: cycles.replyId })
            .from(cycles)
            .where(
              and(
                eq(cycles.organizationId, reply.organizationId),
                eq(cycles.replyId, reply.id),
                eq(cycles.publicationCycle, reply.publicationCycle),
                isNotNull(cycles.reviewedInputVersion),
                resubmitting
                  ? eq(cycles.expectedReplyDigest, googleReplyTextDigest(reply.text))
                  : undefined,
              ),
            ),
        )
      : undefined,
  )
}

/** Draining clients may save only pre-cutover rows. Decide on the locked
 * predecessor, including the language the manager saw on a rejection. */
async function compareDraft(
  tx: Tx,
  reply: Reply,
  updates: ConditionalReplyUpdate,
  selection: boolean,
) {
  const [current] = await tx
    .select()
    .from(replies)
    .where(replySnapshotWhere(reply, 'save_draft', true))
    .for('update')
  if (
    !current ||
    current.source !== 'internal' ||
    current.originKind !== null ||
    updates.text === undefined
  )
    return null
  if (selection || current.text.trim() !== updates.text.trim())
    return { updates: { ...updates, aiGenerated: false } }
  const metadata = [
    'replyLanguageTag',
    'templateLayer',
    'templateRef',
    'templateRevision',
    'templateWordingKey',
    'voiceDigest',
    'voiceChoices',
  ] as const
  if (
    metadata.some(
      (k) => updates[k] !== undefined && !isDeepStrictEqual(updates[k], current[k]),
    )
  )
    return null
  if (current.status === 'draft') return { unchanged: replyFromRow(current) }
  return {
    updates: { status: 'draft', rejectedBy: null, rejectionReason: null } as const,
  }
}

export async function deleteUnpublishedDraft(tx: Tx, reply: Reply) {
  // A reply that was ever authorized keeps its authorization and attempt
  // rows (ON DELETE RESTRICT), so it is refused here, not left to fail on
  // the foreign key.
  if (!replyCommandMayStart('delete', reply)) return false
  const deleted = await tx
    .delete(replies)
    .where(
      and(
        eq(replies.id, reply.id),
        eq(replies.organizationId, reply.organizationId),
        // Still the reply that was read, and still without a publication.
        eq(replies.status, reply.status),
        eq(replies.stateRevision, reply.stateRevision),
        isNull(replies.publicationState),
        eq(replies.publicationCycle, 0),
      ),
    )
    .returning({ id: replies.id })
  return deleted.length > 0
}

/** Builds the writer of Reply rows. */
export function createReplyWriter(
  db: Database,
  clock: () => Date,
  reviewsInputs = false,
) {
  /**
   * Whether unedited AI text may move toward Google now: true for a reply a
   * human authored, and for an AI-assisted one whose binding is current. Locks
   * the reply row, so the answer holds for the write that follows it in `tx`.
   */
  async function aiTextMayAdvance(tx: Tx, reply: Reply): Promise<boolean> {
    if (!reply.aiGenerated) return true
    const binding = await assertCurrentAiDraftBinding(tx, {
      organizationId: reply.organizationId,
      replyId: reply.id,
    })
    return binding !== 'stale'
  }

  /**
   * Whether a worker may claim the reply's text for sending now. The claim is
   * the last gate for unedited AI text: it needs a current binding until the
   * text has been claimed once. An attempt row is written only by a claim that
   * passed this gate, and it carries the digest of the text it was for. So an
   * attempt for the text the reply holds now is the evidence that these words
   * went through while they were current, and a later attempt for them, in the
   * same cycle or in the cycle of a retry, does not wait on a window that has
   * closed since. An attempt for other text proves nothing about this one.
   *
   * The evidence excuses the window and nothing else. When something the text
   * was generated from has changed since (AI switched off, a consent or profile
   * change, a guest edit), the AI draft purge withdraws every such reply it can
   * still reach, and it leaves a failed one alone only because its cycle ran to
   * its end. A retry of that reply must not send what the purge would have
   * withdrawn, so the claim refuses it, claimed before or not.
   */
  async function aiTextMayBeClaimed(tx: Tx, reply: Reply): Promise<boolean> {
    if (await aiTextMayAdvance(tx, reply)) return true
    const onlyItsWindowPassed = await aiDraftInputsAreCurrent(tx, {
      organizationId: reply.organizationId,
      replyId: reply.id,
    })
    if (!onlyItsWindowPassed) return false
    const claimedBefore = await tx
      .select({ id: replyPublicationAttempts.id })
      .from(replyPublicationAttempts)
      .where(
        and(
          eq(replyPublicationAttempts.organizationId, reply.organizationId),
          eq(replyPublicationAttempts.replyId, reply.id),
          eq(
            replyPublicationAttempts.expectedReplyDigest,
            googleReplyTextDigest(reply.text),
          ),
        ),
      )
      .limit(1)
    return claimedBefore[0] !== undefined
  }

  /**
   * Guarded write for one reply command. Null when `command` may not start from
   * the snapshot, when it moves stale AI text toward Google, or when the row is
   * no longer that snapshot.
   */
  async function guardedReplyUpdate(
    tx: Tx,
    reply: Reply,
    command: ReplyCommand,
    updates: ConditionalReplyUpdate,
    occurredAt: Date,
    options: {
      fenceStateRevision?: boolean
      selection?: boolean
      expectedPropertyId?: string
    } = {},
  ): Promise<Reply | null> {
    let { fenceStateRevision = false } = options
    const { selection = false, expectedPropertyId } = options
    if (!replyCommandMayStart(command, reply)) return null
    const parent = await lockReplyReview(tx, reply.organizationId, reply.reviewId)
    if (expectedPropertyId !== undefined && parent?.propertyId !== expectedPropertyId)
      return null
    const aiText = aiTextRuleOf(command)
    if (aiText === 'compare_draft') {
      const decision = await compareDraft(tx, reply, updates, selection)
      if (!decision) return null
      if (decision.unchanged) return decision.unchanged
      updates = decision.updates
      fenceStateRevision = true
    }
    if (
      !reviewsInputs &&
      aiText === 'needs_current_binding' &&
      !(await aiTextMayAdvance(tx, reply))
    ) {
      return null
    }
    const fields = buildReplySetClause(
      aiText === 'ends_adoption' ? { ...updates, aiGenerated: false } : updates,
      occurredAt,
    )
    // A settled failure starts over in its own row. Relinquish the provider
    // identity in the same write as the adoption it protects.
    if (command === 'delete')
      Object.assign(fields, {
        originKind: null,
        originInputVersion: null,
        originSelectionId: null,
        adoptionId: null,
        originWriter: null,
        detailBlocks: null,
      })
    const result = await tx
      .update(replies)
      .set(fields)
      .where(
        and(
          replySnapshotWhere(reply, command, fenceStateRevision),
          !reviewsInputs && PUTS_TEXT_FORWARD.has(command)
            ? legacyWordingAllowed(tx, reply, command)
            : undefined,
        ),
      )
      .returning()
    const row = result[0]
    if (!row) return null
    if (command === 'delete') {
      await tx
        .delete(replyLocalSelections)
        .where(
          and(
            eq(replyLocalSelections.organizationId, row.organizationId),
            eq(replyLocalSelections.reviewId, row.reviewId),
            eq(replyLocalSelections.replyId, row.id),
          ),
        )
      await endDraftMeasurementAssignment(tx, { before: reply, after: row })
    } else await carryDraftMeasurement(tx, reply, row, updates.measurementGenerationId)
    return replyFromRow(row)
  }

  /**
   * BQC-3.8: guarded publication write. The snapshot must be in one of
   * `allowedStates`, and the row must still be in that exact state, at that
   * attempt count: a claim moves `authorized` to `sending` and adds an attempt
   * without changing status, cycle or state revision, so a list of states would
   * let a writer that read `authorized` settle a row a worker has since claimed
   * and may be sending. Every publication writer therefore loses to any move it
   * did not see: a claim, an acknowledgement, a cancellation, a new cycle.
   */
  async function guardedPublicationUpdate(
    run: Tx,
    reply: Reply,
    expectedStatus: Reply['status'],
    allowedStates: ReadonlyArray<PersistedPublicationState>,
    set: Record<string, unknown>,
  ): Promise<Reply | null> {
    const state = reply.publicationState
    if (state === null || !allowedStates.includes(state)) return null
    await lockReplyReview(run, reply.organizationId, reply.reviewId)
    const result = await run
      .update(replies)
      .set(set)
      .where(
        and(
          eq(replies.id, reply.id),
          eq(replies.organizationId, reply.organizationId),
          eq(replies.status, expectedStatus),
          eq(replies.stateRevision, reply.stateRevision),
          eq(replies.publicationCycle, reply.publicationCycle),
          eq(replies.publicationState, state),
          eq(replies.publicationAttempts, reply.publicationAttempts),
        ),
      )
      .returning()
    return result[0] ? replyFromRow(result[0]) : null
  }

  /** Update the attempt row the Reply currently points at. Its absence means the
   * append-only publication evidence and the Reply have diverged. `fromOutcomes`
   * additionally refuses to rewrite an attempt that already reached any other
   * outcome (the transaction then rolls back with the Reply write). */
  async function updateCurrentAttempt(
    tx: Tx,
    reply: Reply,
    set: Record<string, unknown>,
    fromOutcomes?: ReadonlyArray<string>,
  ): Promise<void> {
    const rows = await tx
      .update(replyPublicationAttempts)
      .set(set)
      .where(
        and(
          eq(replyPublicationAttempts.replyId, reply.id),
          eq(replyPublicationAttempts.organizationId, reply.organizationId),
          eq(replyPublicationAttempts.publicationCycle, reply.publicationCycle),
          eq(replyPublicationAttempts.attemptNumber, reply.publicationAttempts),
          fromOutcomes
            ? inArray(replyPublicationAttempts.outcome, [...fromOutcomes])
            : undefined,
        ),
      )
      .returning({ id: replyPublicationAttempts.id })
    if (!rows[0]) {
      throw reviewError(
        'invalid_transition',
        'Reply publication attempt evidence is missing',
      )
    }
  }

  /** The Review trigger advances its reply revision on writes, so take that row
   * before a Reply row. Use the observation advisory fence before either row. */
  async function withReplyReviewLock<T>(
    organizationId: Reply['organizationId'],
    reviewId: Reply['reviewId'],
    write: (tx: Tx) => Promise<T>,
    guard?: DraftWriteGuard,
  ): Promise<T> {
    return db.transaction(async (tx) => {
      const verifySource = await guard?.(tx)
      await lockReplyReview(tx, organizationId, reviewId)
      await verifySource?.()
      return write(tx)
    })
  }

  const drafts: Pick<ReplyRepository, 'createDraft' | 'saveDraft' | 'deleteDraft'> = {
    createDraft: async (reply, guard) => {
      return trace('reply.createDraft', () =>
        withReplyReviewLock(
          reply.organizationId,
          reply.reviewId,
          async (tx) => {
            if (reply.status !== 'draft' || hasPublicationRecord(reply)) {
              throw reviewError(
                'invalid_input',
                'A new reply starts as a draft with no publication',
              )
            }
            // Never ON CONFLICT DO UPDATE: a reply created since the caller looked
            // may already be submitted or confirmed, and an insert must not rewrite it.
            const result = await tx
              .insert(replies)
              .values(replyToRow(reply))
              .onConflictDoNothing({
                target: [replies.reviewId, replies.source, replies.organizationId],
              })
              .returning()
            return result[0] ? replyFromRow(result[0]) : null
          },
          guard,
        ),
      )
    },

    saveDraft: async (reply, content, now, guard) => {
      return trace('reply.saveDraft', () =>
        withReplyReviewLock(
          reply.organizationId,
          reply.reviewId,
          async (tx) => {
            const updatedAt = now ?? clock()
            const { fenceStateRevision, ...fields } = content
            return guardedReplyUpdate(
              tx,
              reply,
              'save_draft',
              { ...fields, status: 'draft', rejectedBy: null, rejectionReason: null },
              updatedAt,
              {
                fenceStateRevision,
                selection: !!guard && fields.templateLayer != null,
              },
            )
          },
          guard,
        ),
      )
    },

    deleteDraft: async (reply) => {
      return trace('reply.deleteDraft', () =>
        withReplyReviewLock(reply.organizationId, reply.reviewId, async (tx) => {
          // A failed reply starts over in its row: the attempt rows stay, and the
          // write is fenced on the state revision the manager saw.
          if (reply.status === 'publish_failed') {
            const restarted = await guardedReplyUpdate(
              tx,
              reply,
              'delete',
              RESTARTED_AFTER_FAILURE,
              clock(),
              { fenceStateRevision: true },
            )
            return restarted
              ? { id: restarted.id, stateRevision: restarted.stateRevision }
              : false
          }
          return deleteUnpublishedDraft(tx, reply)
        }),
      )
    },
  }

  /** Publication and draft commands share the observation fence and row order. */
  async function lockReplyReview(
    tx: Tx,
    organizationId: Reply['organizationId'],
    reviewId: Reply['reviewId'],
  ) {
    await lockReplyTruthScope(tx, organizationId, reviewId)
    const [review] = await tx
      .select({ propertyId: reviews.propertyId })
      .from(reviews)
      .where(and(eq(reviews.id, reviewId), eq(reviews.organizationId, organizationId)))
      .for('update')
    return review
  }

  async function casUncertainAttempt(
    run: Tx,
    reply: Reply,
    snapshot: UncertainSendSnapshot,
    set: Record<string, unknown>,
  ): Promise<Reply | null> {
    await lockReplyReview(run, reply.organizationId, reply.reviewId)
    const result = await run
      .update(replies)
      .set(set)
      .where(uncertainAttemptWhere(reply, snapshot))
      .returning()
    return result[0] ? replyFromRow(result[0]) : null
  }

  /**
   * D4 under lock: the Reply row (same order as every other publication write,
   * Reply before attempt), then the attempt row. The permit issuer holds FOR SHARE
   * on that attempt row until its permit commits, so once this returns no permit
   * can be admitted for the attempt without this transaction seeing it.
   * Null when the snapshot lost the compare-and-set.
   */
  async function lockUncertainAttempt(
    tx: Tx,
    reply: Reply,
    snapshot: UncertainSendSnapshot,
  ): Promise<Readonly<{ startedAt: Date }> | null> {
    await lockReplyReview(tx, reply.organizationId, reply.reviewId)
    const locked = await tx
      .select({ id: replies.id })
      .from(replies)
      .where(uncertainAttemptWhere(reply, snapshot))
      .for('update')
      .limit(1)
    if (!locked[0]) return null
    const attempts = await tx
      .select({ createdAt: replyPublicationAttempts.createdAt })
      .from(replyPublicationAttempts)
      .where(
        and(
          eq(replyPublicationAttempts.replyId, reply.id),
          eq(replyPublicationAttempts.organizationId, reply.organizationId),
          eq(replyPublicationAttempts.publicationCycle, reply.publicationCycle),
          eq(replyPublicationAttempts.attemptNumber, reply.publicationAttempts),
          inArray(replyPublicationAttempts.outcome, [...UNCERTAIN_ATTEMPT_OUTCOMES]),
        ),
      )
      .for('update')
      .limit(1)
    if (!attempts[0]) {
      throw reviewError(
        'invalid_transition',
        'Reply publication attempt evidence is missing',
      )
    }
    return { startedAt: attempts[0].createdAt }
  }

  return {
    drafts,
    lockReplyReview,
    aiTextMayBeClaimed,
    guardedReplyUpdate,
    guardedPublicationUpdate,
    updateCurrentAttempt,
    casUncertainAttempt,
    lockUncertainAttempt,
  }
}
