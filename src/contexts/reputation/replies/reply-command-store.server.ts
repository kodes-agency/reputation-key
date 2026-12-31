// Atomic reply command store.
//
// One PostgreSQL transaction commits each reply/review state mutation with its
// outbox row. A crash anywhere inside the transaction rolls back both, while a
// guarded transition that matches no row records no fact and returns null.
//
// Every write carries its command's precondition as a compare-and-set
// (reputation/replies/store.server.ts): the snapshot must be a reply the command may start
// from, and the row must still be that snapshot. The store does not trust the
// use case to have checked, so a second entry point cannot skip the rule. The
// same guard carries what the command means for AI-assisted text
// (reputation/domain/reply-ai-text.ts): submit and approval need a current AI draft
// binding, reject and retry never read it, and only changed wording ends
// adoption. The claim is the last gate for AI text, and a claim it
// refuses withdraws the Reply as the AI draft purge would
// (unclaimable-publication.server.ts).
//
// The publication state machine is persisted here. Publication
// transitions guard on BOTH status and publication_state; the target state
// comes from nextPublicationState (the domain authority), never from a
// caller-supplied literal.

import { deliveryForProperty } from './reply-access.server'
import { managerTransaction } from './reply-delivery-snapshot.server'
import type { Database } from '#/shared/db'
import type { DomainEvent } from '#/shared/events/events'
import { insertOutboxRow, type Tx } from '#/shared/outbox/commit'
import {
  carryDraftMeasurement,
  submitDraftMeasurement,
  submittedMeasurementIdentity,
} from '#/shared/db/ai/draft-measurement-lineage'
import { submitDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import type { PublicationChecks } from './publication-proof.server'
import { reviewedSubmit } from './reviewed-write.server'
import { trace } from '#/shared/observability/trace'
import type { Reply } from '../domain/review-types'
import { reviewError } from '../domain/review-errors'
import {
  AMBIGUOUS_RECONCILE_DELAY_MS,
  PROVIDER_OBSERVATION_RECONCILE_DELAY_MS,
  PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
  nextPublicationState,
  type PersistedPublicationState,
  type PublicationStateEvent,
} from '../domain/reply-publication-workflow'
import {
  UNCERTAIN_ATTEMPT_OUTCOMES,
  type UncertainSendSnapshot,
} from './reply-writer.port.server'
import { createReplyWriter } from './store.server'
import type { ReplyScopeEffects } from '#/shared/db/reply-scope-effects'
import {
  cancelledPublication,
  replyCommandMayStart,
  type ReplyCommand,
} from '../domain/reply-command-preconditions'
import type { ConditionalReplyUpdate } from './reply-repository.port.server'
import type { ReplyCommandStore } from './reply-command-store.port.server'
import { claimReplyPublication } from './claim-publication.server'
import { attemptMayHaveDispatched } from '../publication/reply-publication-dispatch-evidence.server'
import {
  assertPublicationIntentMatchesCycle,
  authorizePublicationCycle,
  type PublicationCycleAuthorizer,
  type ReplyPublicationActorAuthority,
} from './authorize-publication-cycle.server'

export type { ReplyPublicationActorAuthority } from './authorize-publication-cycle.server'

const missingPublicationActorAuthority: ReplyPublicationActorAuthority = async () => {
  throw reviewError('build_config_error', 'Reply publication actor authority is required')
}

/**
 * Domain-authority pre-check on the read state. The SQL guard is
 * the real TOCTOU protection; this catches an impossible transition before
 * the write is even attempted. Returns the target state or null.
 */
function nextStateOrNull(
  reply: Reply,
  event: PublicationStateEvent,
): PersistedPublicationState | null {
  return nextPublicationState(reply.publicationState, event)
}

/** D3: only a send still in flight waits out the propagation grace. */
const DEFERRABLE_SEND: ReadonlyArray<UncertainSendSnapshot> = [
  { status: 'approved', publicationState: 'sending' },
]

/** D3: only automatic-check ambiguity moves along the read ladder. */
const LADDER_AMBIGUITY: ReadonlyArray<UncertainSendSnapshot> = [
  { status: 'publish_failed', publicationState: 'ambiguous' },
]

/** D4: every state whose attempt may or may not have reached Google. A
 * terminal row qualifies only when it is terminal ambiguity; a rejection or
 * an exhausted retry already says what happened. */
export const NEVER_DISPATCHED_SETTLEABLE: ReadonlyArray<UncertainSendSnapshot> = [
  { status: 'approved', publicationState: 'sending' },
  { status: 'publish_failed', publicationState: 'ambiguous' },
  { status: 'publish_failed', publicationState: 'terminal', lastErrorClass: 'ambiguous' },
]

function uncertainSnapshotFor(
  reply: Reply,
  allowed: ReadonlyArray<UncertainSendSnapshot>,
): UncertainSendSnapshot | null {
  return (
    allowed.find(
      (snapshot) =>
        snapshot.status === reply.status &&
        snapshot.publicationState === reply.publicationState &&
        (snapshot.lastErrorClass === undefined ||
          snapshot.lastErrorClass === reply.publicationLastErrorClass),
    ) ?? null
  )
}

/** A due time in the past would put the row back into the sweep run that is
 * reading it, which is a second provider read with nothing learned. */
function assertDueAfter(dueAt: Date, now: Date): void {
  if (
    !Number.isFinite(dueAt.getTime()) ||
    !Number.isFinite(now.getTime()) ||
    dueAt.getTime() <= now.getTime()
  ) {
    throw reviewError('invalid_input', 'Reply reconciliation must be due after now')
  }
}

export const createAtomicReplyCommandStore = (
  db: Database,
  clock: () => Date,
  publicationActorAuthority: ReplyPublicationActorAuthority = missingPublicationActorAuthority,
  replyEffects: ReplyScopeEffects,
  delivery?: PublicationChecks,
): ReplyCommandStore => {
  const writer = createReplyWriter(db, clock)
  const reviewedWriter = delivery && createReplyWriter(db, clock, true)
  const {
    casUncertainAttempt,
    lockUncertainAttempt,
    guardedPublicationUpdate,
    guardedReplyUpdate,
    updateCurrentAttempt,
  } = writer
  const managerScope = (scope: {
    organizationId: string
    propertyId: string
  }): PublicationCycleAuthorizer => {
    const checks = deliveryForProperty(delivery, scope)
    return {
      guardedReplyUpdate:
        checks && reviewedWriter ? reviewedWriter.guardedReplyUpdate : guardedReplyUpdate,
      publicationActorAuthority,
      checks,
    }
  }
  const managerWrite = <T>(
    scope: PublicationCycleAuthorizer,
    fn: (tx: Tx) => Promise<T>,
  ) => (scope.checks ? managerTransaction(db, fn) : db.transaction(fn))
  /** Submit and its scalar measurement share the same guarded transaction. */
  const submitReply: ReplyCommandStore['submitReply'] = (
    reply,
    updates,
    event,
    now,
    measurement,
    reviewed,
  ) =>
    trace('reply.commandStore.submitReply', () => {
      const scope = managerScope(event)
      const { checks } = scope
      return managerWrite(scope, async (tx) => {
        if (
          event.reviewId !== reply.reviewId ||
          event.replyId !== reply.id ||
          event.organizationId !== reply.organizationId ||
          (checks
            ? !(await reviewedSubmit(tx, checks, reply, event, reviewed))
            : !!reviewed)
        )
          return null
        const fields = checks
          ? {
              status: 'pending_approval' as const,
              submittedBy: event.userId,
              submittedAt: event.occurredAt,
              submittedInputVersion: reviewed!.expectedInputVersion,
            }
          : updates
        const row = await scope.guardedReplyUpdate(
          tx,
          reply,
          'submit',
          fields,
          now ?? clock(),
          { expectedPropertyId: event.propertyId },
        )
        if (!row) return null
        if (checks) {
          await submitDraftMeasurementAssignment(
            tx,
            { before: reply, after: row },
            measurement,
          )
        } else {
          const identity = submittedMeasurementIdentity(reply, measurement)
          await carryDraftMeasurement(tx, reply, row, identity)
          await submitDraftMeasurement(tx, reply, row, measurement)
        }
        await insertOutboxRow(tx, event)
        return row
      })
    })

  /** Shared runner for the guarded-transition commands. */
  const transition = async (
    span: string,
    reply: Reply,
    command: ReplyCommand,
    updates: ConditionalReplyUpdate,
    event: DomainEvent | null,
    now?: Date,
  ): Promise<Reply | null> => {
    return trace(span, async () => {
      const occurredAt = now ?? clock()
      const saved = await db.transaction(async (tx) => {
        const row = await guardedReplyUpdate(tx, reply, command, updates, occurredAt)
        if (!row) return null
        if (event) await insertOutboxRow(tx, event)
        return row
      })
      return saved
    })
  }

  /** Guarded publication transition + optional fact, one tx. */
  const publicationTransition = async (
    span: string,
    reply: Reply,
    event: PublicationStateEvent,
    allowedStates: ReadonlyArray<PersistedPublicationState>,
    set: (target: PersistedPublicationState, now: Date) => Record<string, unknown>,
    fact: DomainEvent | null,
    now?: Date,
    afterWrite?: (tx: Tx, saved: Reply, at: Date) => Promise<void>,
  ): Promise<Reply | null> => {
    return trace(span, async () => {
      const target = nextStateOrNull(reply, event)
      if (!target) return null
      const at = now ?? clock()
      const saved = await db.transaction(async (tx) => {
        const row = await guardedPublicationUpdate(
          tx,
          reply,
          reply.status,
          allowedStates,
          set(target, at),
        )
        if (!row) return null
        if (afterWrite) await afterWrite(tx, row, at)
        if (fact) await insertOutboxRow(tx, fact)
        return row
      })
      return saved
    })
  }

  return {
    submitReply,
    rejectReply: (reply, updates, event, now) =>
      transition('reply.commandStore.rejectReply', reply, 'reject', updates, event, now),

    // Authorize = approve/retry re-authorization (new publication
    // cycle): guarded status update + authorized state + cycle reset + the
    // approved fact when one is supplied — one transaction. The write also
    // names the state revision of `reply`: a Reply rejected, rewritten and
    // submitted again since it was read is in the same status and cycle and
    // matches no row, so the text authorized is the text the caller read.
    //
    // One write, two commands, told apart by the approved fact. An approval
    // carries it, starts from `pending_approval`, and records the manager the
    // intent names as approver. A retry carries none, starts from a settled
    // failure, and keeps the approval the reply already has. A retry-shaped
    // call can therefore not approve a pending reply, and neither shape can
    // re-authorize a reply whose last attempt is of unknown outcome.
    markPublicationAuthorized: (reply, updates, facts, now, reviewed) => {
      const command = facts.lifecycleEvent ? 'approve' : 'retry_publication'
      if (!replyCommandMayStart(command, reply) || !nextStateOrNull(reply, 'authorize')) {
        return Promise.resolve(null)
      }
      const publicationCycle = assertPublicationIntentMatchesCycle(reply, facts)
      const occurredAt = now ?? clock()
      return trace('reply.commandStore.markPublicationAuthorized', async () => {
        const authorizer = managerScope(facts.publicationIntent)
        const saved = await managerWrite(authorizer, async (tx) => {
          const row = await authorizePublicationCycle(tx, authorizer, {
            reply,
            command,
            intent: facts.publicationIntent,
            reviewed,
            publicationCycle,
            updates:
              command === 'approve'
                ? {
                    ...updates,
                    status: 'approved',
                    approvedBy: facts.publicationIntent.userId,
                    approvedAt: updates.approvedAt ?? occurredAt,
                  }
                : { status: 'approved' },
            occurredAt,
          })
          if (!row) return null
          if (facts.lifecycleEvent) await insertOutboxRow(tx, facts.lifecycleEvent)
          await insertOutboxRow(tx, facts.publicationIntent)
          return row
        })
        return saved
      })
    },

    // Claim. The normal claim records no fact. If the named
    // manager has lost current authority, or the Property is no longer active
    // at the cycle's source epoch (an Archive or Restore since approval), the
    // same transaction instead moves the cycle to draft/cancelled and records
    // publication_cancelled(policy), so a consumed job never strands an
    // authorized Reply and nothing reaches the provider authorizer to refuse.
    // AI text the last gate refuses ends its cycle the same way, as a
    // withdrawal (unclaimable-publication.server.ts).
    markPublicationSending: claimReplyPublication(
      db,
      clock,
      writer,
      publicationActorAuthority,
      replyEffects,
      delivery,
    ),
    markProviderOutcomePendingObservation: (reply, outcome, now) =>
      publicationTransition(
        'reply.commandStore.markProviderOutcomePendingObservation',
        reply,
        'provider_accepted',
        ['sending'],
        (target, at) => ({
          publicationState: target,
          reconcileDueAt: new Date(
            at.getTime() + PROVIDER_OBSERVATION_RECONCILE_DELAY_MS,
          ),
          updatedAt: at,
        }),
        null,
        now,
        (tx, saved, at) =>
          updateCurrentAttempt(tx, saved, {
            outcome: 'provider_outcome_pending',
            providerCorrelationId: outcome.providerCorrelationId,
            providerRespondedAt: outcome.providerRespondedAt,
            updatedAt: at,
          }),
      ),

    deferPendingPublicationObservation: async (reply, now) => {
      if (reply.publicationState !== 'pending_observation') return null
      return trace('reply.commandStore.deferPendingPublicationObservation', async () => {
        const at = now ?? clock()
        return db.transaction((tx) =>
          guardedPublicationUpdate(tx, reply, 'approved', ['pending_observation'], {
            reconcileDueAt: new Date(
              at.getTime() + PROVIDER_OBSERVATION_RECONCILE_DELAY_MS,
            ),
            updatedAt: at,
          }),
        )
      })
    },

    markPublicationTerminal: (reply, errorClass, event, now) =>
      publicationTransition(
        'reply.commandStore.markPublicationTerminal',
        reply,
        'fail_terminal',
        ['requested', 'authorized', 'sending', 'ambiguous'],
        (target, at) => ({
          status: 'publish_failed',
          publicationState: target,
          publicationLastErrorClass: errorClass,
          reconcileDueAt: null,
          updatedAt: at,
        }),
        event,
        now,
        async (tx, saved, at) => {
          if (saved.publicationAttempts < 1) return
          await updateCurrentAttempt(tx, saved, {
            outcome:
              errorClass === 'terminal_rejection'
                ? 'terminal_rejection'
                : errorClass === 'retryable'
                  ? 'retryable_failure'
                  : 'ambiguous',
            updatedAt: at,
          })
        },
      ),

    markPublicationAmbiguous: (reply, event, now, dueAt) =>
      publicationTransition(
        'reply.commandStore.markPublicationAmbiguous',
        reply,
        'fail_ambiguous',
        ['sending', 'pending_observation'],
        (target, at) => {
          if (dueAt) assertDueAfter(dueAt, at)
          return {
            status: 'publish_failed',
            publicationState: target,
            publicationLastErrorClass: 'ambiguous',
            reconcileDueAt:
              dueAt ?? new Date(at.getTime() + AMBIGUOUS_RECONCILE_DELAY_MS),
            updatedAt: at,
          }
        },
        event,
        now,
        (tx, saved, at) =>
          updateCurrentAttempt(tx, saved, {
            outcome: 'ambiguous',
            updatedAt: at,
          }),
      ),

    // D3: an uncertain send waits inside its propagation grace. Only the due
    // time moves: no fact, no attempt change, and `sending` stays unclaimable.
    deferUncertainSend: async (reply, dueAt, now) => {
      const snapshot = uncertainSnapshotFor(reply, DEFERRABLE_SEND)
      if (!snapshot) return null
      assertDueAfter(dueAt, now)
      return trace('reply.commandStore.deferUncertainSend', () =>
        db.transaction((tx) =>
          casUncertainAttempt(tx, reply, snapshot, {
            reconcileDueAt: dueAt,
            updatedAt: now,
          }),
        ),
      )
    },

    // D3: ambiguity moves to its next ladder read. A failed or unreadable read
    // lands here too, so it can never end automatic checks on its own.
    rescheduleAmbiguousReconciliation: async (reply, dueAt, now) => {
      const snapshot = uncertainSnapshotFor(reply, LADDER_AMBIGUITY)
      if (!snapshot) return null
      assertDueAfter(dueAt, now)
      return trace('reply.commandStore.rescheduleAmbiguousReconciliation', () =>
        db.transaction((tx) =>
          casUncertainAttempt(tx, reply, snapshot, {
            reconcileDueAt: dueAt,
            updatedAt: now,
          }),
        ),
      )
    },

    // D4: positive evidence that this attempt never reached Google makes it an
    // ordinary not-published failure a manager may retry (a new cycle through
    // the normal authorization). The fact records a failure the manager has
    // not been told about yet; an ambiguous row already carried one.
    //
    // The caller's evidence was read before this transaction, so a permit
    // admitted since then would be invisible to it. The evidence is asked
    // again here, after the attempt row is locked; a permit or a restore found
    // then leaves the attempt untouched and returns null like a lost CAS.
    settleNeverDispatchedAttempt: async (reply, event, now) => {
      const snapshot = uncertainSnapshotFor(reply, NEVER_DISPATCHED_SETTLEABLE)
      if (!snapshot) return null
      if (reply.publicationCycle < 1 || reply.publicationAttempts < 1) {
        throw reviewError(
          'invalid_transition',
          'Reply publication attempt evidence is missing',
        )
      }
      return trace('reply.commandStore.settleNeverDispatchedAttempt', () =>
        db.transaction(async (tx) => {
          const attempt = await lockUncertainAttempt(tx, reply, snapshot)
          if (!attempt) return null
          const mayHaveDispatched = await attemptMayHaveDispatched(tx, {
            organizationId: reply.organizationId,
            replyId: reply.id,
            publicationCycle: reply.publicationCycle,
            attemptNumber: reply.publicationAttempts,
            attemptStartedAt: attempt.startedAt,
          })
          if (mayHaveDispatched) return null
          const saved = await casUncertainAttempt(tx, reply, snapshot, {
            status: 'publish_failed',
            publicationState: 'terminal',
            publicationLastErrorClass: 'retryable',
            reconcileDueAt: null,
            updatedAt: now,
          })
          if (!saved) return null
          await updateCurrentAttempt(
            tx,
            saved,
            { outcome: 'retryable_failure', updatedAt: now },
            UNCERTAIN_ATTEMPT_OUTCOMES,
          )
          if (event && snapshot.status !== 'publish_failed') {
            await insertOutboxRow(tx, event)
          }
          return saved
        }),
      )
    },

    // Retryable failure — back to 'authorized' (next attempt or
    // quarantine redrive re-claims); last_error_class/attempts preserved.
    markPublicationRetryQueued: async (reply, now) => {
      return trace('reply.commandStore.markPublicationRetryQueued', async () => {
        const target = nextStateOrNull(reply, 'requeue')
        if (!target) return null
        const occurredAt = now ?? clock()
        return db.transaction(async (tx) => {
          const saved = await guardedPublicationUpdate(
            tx,
            reply,
            'approved',
            ['sending'],
            {
              publicationState: target,
              reconcileDueAt: new Date(
                occurredAt.getTime() + PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
              ),
              updatedAt: occurredAt,
            },
          )
          if (!saved) return null
          await updateCurrentAttempt(tx, saved, {
            outcome: 'retryable_failure',
            updatedAt: occurredAt,
          })
          return saved
        })
      })
    },

    // Edit-and-republish: guarded status='published' → 'approved' with the new
    // text + a fresh publication cycle + the review.reply.updated fact — one
    // transaction. The guard: the row must still be published (a purge,
    // cancellation, or concurrent edit since the user opened the editor loses
    // the race — no fact, no mutation, the caller surfaces invalid_transition).
    editPublishedReply: (reply, command) => {
      if (!replyCommandMayStart('edit_published', reply)) return Promise.resolve(null)
      const publicationCycle = assertPublicationIntentMatchesCycle(reply, command)
      const occurredAt = command.now ?? clock()
      return trace('reply.commandStore.editPublishedReply', async () => {
        const authorizer = managerScope(command.publicationIntent)
        const saved = await managerWrite(authorizer, async (tx) => {
          const row = await authorizePublicationCycle(tx, authorizer, {
            reply,
            command: 'edit_published',
            intent: command.publicationIntent,
            reviewed: command.reviewed,
            expectedRemovalRevision: (command.reviewed ?? command)
              .expectedRemovalRevision,
            publicationCycle,
            updates: { text: command.text, status: 'approved' },
            occurredAt,
          })
          if (!row || row.publicationCycle === reply.publicationCycle) return row
          await insertOutboxRow(tx, command.lifecycleEvent)
          await insertOutboxRow(tx, command.publicationIntent)
          return row
        })
        return saved
      })
    },

    cancelPublications: async (commands) => {
      return trace('reply.commandStore.cancelPublications', async () => {
        if (commands.length === 0) return 0
        const cancelled = await db.transaction(async (tx) => {
          let count = 0
          const ordered = [...commands].sort((a, b) =>
            `${a.reply.organizationId}:${a.reply.reviewId}`.localeCompare(
              `${b.reply.organizationId}:${b.reply.reviewId}`,
            ),
          )
          for (const { reply, event, now } of ordered) {
            // Rows whose state moved on (published/failed/cancelled/purged)
            // are skipped without a fact — the batch still commits. So is a
            // row a worker claimed after the caller read it as undispatched:
            // the guard compares the exact state and attempt count.
            const cancellation = cancelledPublication(reply)
            if (!cancellation) continue
            const occurredAt = now ?? clock()
            const row = await guardedPublicationUpdate(
              tx,
              reply,
              reply.status,
              ['requested', 'authorized', 'sending', 'pending_observation'],
              { ...cancellation, updatedAt: occurredAt },
            )
            if (!row) continue
            if (row.publicationAttempts > 0) {
              await updateCurrentAttempt(tx, row, {
                outcome: 'superseded',
                confirmedObservationRevision: null,
                updatedAt: occurredAt,
              })
            }
            await insertOutboxRow(tx, event)
            count++
          }
          return count
        })
        return cancelled
      })
    },
  }
}
