import { resultFromRow } from './google-reply-observation-result.server'
import { carryDraftMeasurement } from '#/shared/db/ai/draft-measurement-lineage'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  googleReplyObservationHeads,
  googleReplyObservations,
  replies,
  replyPublicationAuthorizations,
  replyPublicationAttempts,
} from '#/shared/db/schema/review.schema'
import type { DomainEvent } from '#/shared/events/events'
import { insertOutboxRow, type Tx } from '#/shared/outbox/commit'
import { replyId } from '#/shared/domain/ids'
import { trace } from '#/shared/observability/trace'
import type {
  CurrentGoogleReplyObservation,
  GoogleReplyObservationHeadFence,
  GoogleReplyObservationLookup,
  GoogleReplyObservationStore,
  GoogleReplyPublicationTarget,
  RecordGoogleReplyObservation,
} from './google-reply-observation-store.port.server'
import {
  decideGoogleReplyObservation,
  googleReplyObservationInputDigest,
  type GoogleReplyPublicationCandidate,
  type RecordedGoogleReplyObservationDecision,
} from '../domain/google-reply-observation'
import { reviewError } from '../domain/review-errors'
import { rowReplyAuthor } from '../domain/reply-author'
import {
  reviewReplyObserved,
  reviewReplyPublicationCancelled,
  reviewReplyPublished,
} from '../domain/review-events'
import {
  cancelReplyAtProviderTruth,
  confirmPublicationAttempt,
  confirmReplyPublished,
  deleteGoogleSyncMirrors,
  supersedePublicationAttemptById,
} from '../replies/row-commands.server'
import {
  lockCurrentReplyTruthHead,
  lockReplyTruthReview,
  lockReplyTruthScope,
} from '../reviews/reply-truth-serialization.server'
import { assertObservationFence } from './google-reply-observation-fence.server'
import { renewHeadContentClock } from './google-reply-observation-clock.server'
import { resolveSupersededReplyRead } from './google-reply-superseded-read.server'
import {
  publicationHead,
  readPublicationCandidate,
} from './google-reply-publication-candidate.server'
import { deliveryForProperty } from '../replies/reply-access.server'
import type { ReplyChecks } from '../replies/reply-delivery-snapshot.server'
import {
  confirmLocalPublication,
  lockConfirmationParents,
} from './confirm-library-load.server'

type ObservationRow = typeof googleReplyObservations.$inferSelect
type InternalReplyRow = typeof replies.$inferSelect
type PublicationAttemptRow = typeof replyPublicationAttempts.$inferSelect

/** Publication states in which a RepKey write may already have reached Google
 * without its local outcome being settled. */
const UNCERTAIN_PUBLICATION_STATES = [
  'sending',
  'pending_observation',
  'ambiguous',
] as const

const CLAIMABLE_PUBLICATION_STATUSES = ['approved', 'publish_failed'] as const

/** Replay is bound to the exact evidence and tenant, even if a newer
 * source observation has advanced the Review. */
async function findReplayedObservation(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  inputDigest: string,
): Promise<ObservationRow | null> {
  const [replayed] = await tx
    .select()
    .from(googleReplyObservations)
    .where(
      and(
        eq(googleReplyObservations.organizationId, input.organizationId),
        eq(googleReplyObservations.reviewId, input.reviewId),
        eq(googleReplyObservations.observationKey, input.observationKey),
      ),
    )
    .limit(1)
  if (!replayed) return null
  if (replayed.propertyId !== input.propertyId || replayed.inputDigest !== inputDigest) {
    throw reviewError(
      'invalid_transition',
      'Observation idempotency key was reused for different provider evidence',
    )
  }
  return replayed
}

type ObservationHeadRow = Awaited<ReturnType<typeof lockCurrentReplyTruthHead>>[number]

function nextObservationRevision(head: ObservationHeadRow | undefined): number {
  const revision = (head?.observationRevision ?? 0) + 1
  if (!Number.isSafeInteger(revision))
    throw reviewError('invalid_transition', 'Observation revision exhausted')
  return revision
}

/** The attempt this observation may attribute: the exact attempt a targeted
 * read names, otherwise the newest attempt of the Reply's current cycle. */
async function readAttributableAttempt(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  internal: InternalReplyRow | undefined,
  publicationTarget: GoogleReplyPublicationTarget | null,
): Promise<PublicationAttemptRow | undefined> {
  if (!internal) return undefined
  if (publicationTarget) {
    const rows = await tx
      .select()
      .from(replyPublicationAttempts)
      .where(
        and(
          eq(replyPublicationAttempts.organizationId, input.organizationId),
          eq(replyPublicationAttempts.propertyId, input.propertyId),
          eq(replyPublicationAttempts.reviewId, input.reviewId),
          eq(replyPublicationAttempts.replyId, publicationTarget.replyId),
          eq(
            replyPublicationAttempts.publicationCycle,
            publicationTarget.publicationCycle,
          ),
          eq(replyPublicationAttempts.attemptNumber, publicationTarget.attemptNumber),
        ),
      )
      .limit(1)
    return rows[0]
  }
  const rows = await tx
    .select()
    .from(replyPublicationAttempts)
    .where(
      and(
        eq(replyPublicationAttempts.organizationId, input.organizationId),
        eq(replyPublicationAttempts.propertyId, input.propertyId),
        eq(replyPublicationAttempts.reviewId, input.reviewId),
        eq(replyPublicationAttempts.replyId, internal.id),
        eq(replyPublicationAttempts.publicationCycle, internal.publicationCycle),
      ),
    )
    .orderBy(desc(replyPublicationAttempts.attemptNumber))
    .limit(1)
  return rows[0]
}

/** A manager authorization that has not yet produced a provider call. */
async function readZeroAttemptAuthorization(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  internal: InternalReplyRow | undefined,
): Promise<Readonly<{ publicationCycle: number }> | undefined> {
  if (
    internal === undefined ||
    internal.status !== 'approved' ||
    internal.publicationState !== 'authorized' ||
    internal.publicationAttempts !== 0
  ) {
    return undefined
  }
  const rows = await tx
    .select({ publicationCycle: replyPublicationAuthorizations.publicationCycle })
    .from(replyPublicationAuthorizations)
    .where(
      and(
        eq(replyPublicationAuthorizations.organizationId, input.organizationId),
        eq(replyPublicationAuthorizations.propertyId, input.propertyId),
        eq(replyPublicationAuthorizations.reviewId, input.reviewId),
        eq(replyPublicationAuthorizations.replyId, internal.id),
        eq(replyPublicationAuthorizations.publicationCycle, internal.publicationCycle),
      ),
    )
    .limit(1)
  return rows[0]
}

type PublicationEvidence = Readonly<{
  internal: InternalReplyRow | undefined
  attempt: PublicationAttemptRow | undefined
  zeroAttemptAuthorization: Readonly<{ publicationCycle: number }> | undefined
  publicationTarget: GoogleReplyPublicationTarget | null
}>

/** Every local publication fact this observation may act on, read under the
 * same Review-scoped lock. A targeted read that no longer matches its own
 * publication attempt is refused rather than attributed to the wrong cycle. */
async function loadPublicationEvidence(
  tx: Tx,
  input: RecordGoogleReplyObservation,
): Promise<PublicationEvidence> {
  const [internal] = await tx
    .select()
    .from(replies)
    .where(
      and(
        eq(replies.reviewId, input.reviewId),
        eq(replies.organizationId, input.organizationId),
        eq(replies.source, 'internal'),
      ),
    )
    .for('update')
    .limit(1)
  const publicationTarget =
    input.source === 'targeted_reconciliation' ? input.publicationTarget : null
  if (
    publicationTarget &&
    (!internal ||
      internal.id !== publicationTarget.replyId ||
      internal.publicationCycle !== publicationTarget.publicationCycle ||
      internal.publicationAttempts !== publicationTarget.attemptNumber)
  ) {
    throw reviewError(
      'invalid_transition',
      'Targeted Google reply observation no longer matches its publication attempt',
    )
  }
  return {
    internal,
    attempt: await readAttributableAttempt(tx, input, internal, publicationTarget),
    zeroAttemptAuthorization: await readZeroAttemptAuthorization(tx, input, internal),
    publicationTarget,
  }
}

/** A different current-live provider reply closes the handling target with
 * external/unknown provenance, so the in-flight RepKey attempt for the same
 * source must be fenced at this same observation boundary. A `diverged` echo
 * (the attempt's text with only whitespace reformatted) is deliberately not
 * `external_current_live`, so it never reaches this fence. */
function supersedesCurrentAttempt(
  resolution: string,
  candidate: GoogleReplyPublicationCandidate | null,
  input: RecordGoogleReplyObservation,
): boolean {
  return (
    resolution === 'external_current_live' &&
    candidate !== null &&
    candidate.sourceEpoch === input.sourceEpoch &&
    candidate.materialReviewRevision === input.materialReviewRevision &&
    (candidate.outcome === 'sending' ||
      candidate.outcome === 'provider_outcome_pending' ||
      candidate.outcome === 'ambiguous')
  )
}

/** Expand migration deliberately creates no synthetic attempt or authorization
 * provenance for pre-RPL uncertain sends, so a targeted read can find an
 * in-flight Reply with no attempt row behind it. */
function settlesLegacyUnattributedAttempt(
  evidence: PublicationEvidence,
): evidence is PublicationEvidence &
  Readonly<{
    internal: InternalReplyRow
    publicationTarget: GoogleReplyPublicationTarget
  }> {
  const { internal, attempt, publicationTarget } = evidence
  return (
    publicationTarget !== null &&
    internal !== undefined &&
    attempt === undefined &&
    (internal.publicationState === 'sending' ||
      internal.publicationState === 'pending_observation' ||
      internal.publicationState === 'ambiguous')
  )
}

function providerTruthCancellationFact(
  input: RecordGoogleReplyObservation,
  internal: InternalReplyRow,
): DomainEvent {
  return reviewReplyPublicationCancelled({
    replyId: replyId(internal.id),
    reviewId: input.reviewId,
    propertyId: input.propertyId,
    organizationId: input.organizationId,
    authorId: rowReplyAuthor(internal),
    cause: 'provider_truth',
    occurredAt: input.observedAt,
  })
}

/**
 * Fence the in-flight RepKey publication at this observation boundary so it can
 * neither be retried nor retroactively confirmed if Google later changes again,
 * and mark its attempt superseded.
 */
async function supersedeExternalCurrentAttempt(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  internal: InternalReplyRow,
  attempt: PublicationAttemptRow,
): Promise<DomainEvent> {
  // Terminal ambiguity stops automatic checks but leaves the attempt uncertain.
  const cancelled = await cancelReplyAtProviderTruth(tx, {
    kind: 'in_flight',
    id: internal.id,
    organizationId: input.organizationId,
    observedAt: input.observedAt,
    publicationCycle: attempt.publicationCycle,
    publicationAttempts: attempt.attemptNumber,
    statuses: CLAIMABLE_PUBLICATION_STATUSES,
    uncertainStates: UNCERTAIN_PUBLICATION_STATES,
    includeTerminalAmbiguity: true,
  })
  if (!cancelled) {
    throw reviewError(
      'invalid_transition',
      'Reply changed while recording an external current Google reply',
    )
  }
  const superseded = await supersedePublicationAttemptById(
    tx,
    attempt,
    ['sending', 'provider_outcome_pending', 'ambiguous'],
    input.observedAt,
  )
  if (!superseded) {
    throw reviewError(
      'invalid_transition',
      'Publication attempt changed while recording external provider truth',
    )
  }
  return providerTruthCancellationFact(input, internal)
}

/** Any fresh provider head supersedes a zero-attempt authorization. Cancel
 * it under the same lock so a delayed intent cannot publish against new truth. */
async function cancelZeroAttemptAuthorization(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  internal: InternalReplyRow,
  authorization: Readonly<{ publicationCycle: number }>,
): Promise<DomainEvent> {
  const cancelled = await cancelReplyAtProviderTruth(tx, {
    kind: 'zero_attempt_authorization',
    id: internal.id,
    organizationId: input.organizationId,
    observedAt: input.observedAt,
    publicationCycle: authorization.publicationCycle,
    stateRevision: internal.stateRevision,
  })
  if (!cancelled) {
    throw reviewError(
      'invalid_transition',
      'Reply changed while superseding its zero-attempt authorization',
    )
  }
  return providerTruthCancellationFact(input, internal)
}

/**
 * One exact targeted GET can settle a quarantined pre-RPL workflow: live truth
 * is external/unknown, absence proves a fresh manager authorization is
 * required. In both cases, never send the legacy Reply automatically.
 */
async function settleLegacyUnattributedAttempt(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  internal: InternalReplyRow,
  publicationTarget: GoogleReplyPublicationTarget,
): Promise<DomainEvent> {
  const settled = await cancelReplyAtProviderTruth(tx, {
    kind: 'in_flight',
    id: internal.id,
    organizationId: input.organizationId,
    observedAt: input.observedAt,
    publicationCycle: publicationTarget.publicationCycle,
    publicationAttempts: publicationTarget.attemptNumber,
    statuses: CLAIMABLE_PUBLICATION_STATUSES,
    uncertainStates: UNCERTAIN_PUBLICATION_STATES,
    includeTerminalAmbiguity: false,
  })
  if (!settled) {
    throw reviewError(
      'invalid_transition',
      'Legacy publication changed while recording provider truth',
    )
  }
  return providerTruthCancellationFact(input, internal)
}

/** The only path that may publish a local Reply: an exact, current provider
 * observation of the text this attempt wrote. */
async function confirmReplyOnGoogle(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  internal: InternalReplyRow,
  attempt: PublicationAttemptRow,
  observationRevision: number,
  checks?: ReplyChecks,
): Promise<DomainEvent> {
  const confirmed = await confirmReplyPublished(tx, {
    id: internal.id,
    organizationId: input.organizationId,
    observedAt: input.observedAt,
    publicationCycle: attempt.publicationCycle,
    statuses: CLAIMABLE_PUBLICATION_STATUSES,
    publicationStates: [...UNCERTAIN_PUBLICATION_STATES, 'terminal'],
  })
  if (!confirmed) {
    throw reviewError(
      'invalid_transition',
      'Reply changed while confirming the Google observation',
    )
  }
  await carryDraftMeasurement(tx, internal, confirmed)
  await confirmPublicationAttempt(tx, attempt, observationRevision, input.observedAt)
  await confirmLocalPublication(tx, checks, input, {
    entering: internal,
    confirmed,
    publicationCycle: attempt.publicationCycle,
  })
  return reviewReplyPublished({
    replyId: replyId(internal.id),
    reviewId: input.reviewId,
    propertyId: input.propertyId,
    organizationId: input.organizationId,
    userId: null,
    authorId: rowReplyAuthor(internal),
    occurredAt: input.observedAt,
  })
}

type ObservationDecision = RecordedGoogleReplyObservationDecision

/** A repeated whitespace-only divergence also leaves the attempt untouched. */
function isRestatingResolution(decision: ObservationDecision): boolean {
  return (
    decision.resolution === 'unchanged' ||
    (decision.resolution === 'diverged' && decision.change === 'unchanged')
  )
}

/** A returning Review can keep its revision. Even another absence
 * needs fresh evidence, leaving the erased observation untouched. */
function replacesErasedHead(head: ObservationHeadRow | undefined, reviewState: string) {
  return reviewState === 'active' && head !== undefined && head.contentState !== 'active'
}

/** A targeted read remains separate evidence unless another read already
 * confirmed this exact attempt at the current head. */
function restatesCurrentHead(
  args: Readonly<{
    input: RecordGoogleReplyObservation
    decision: ObservationDecision
    head: ObservationHeadRow | undefined
    replacesErased: boolean
    supersedes: boolean
    evidence: PublicationEvidence
  }>,
): boolean {
  const { input, decision, head, supersedes, evidence } = args
  if (head === undefined || args.replacesErased) return false
  if (
    input.source === 'targeted_reconciliation' &&
    evidence.attempt?.confirmedObservationRevision !== head.observationRevision
  )
    return false
  if (!isRestatingResolution(decision)) return false
  if (supersedes || settlesLegacyUnattributedAttempt(evidence)) return false
  return (
    head.state === decision.state &&
    head.normalizedDigest === decision.normalizedDigest &&
    head.sourceEpoch === input.sourceEpoch &&
    head.materialReviewRevision === input.materialReviewRevision
  )
}

async function persistObservationAndHead(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  inputDigest: string,
  decision: ObservationDecision,
  head: ObservationHeadRow | undefined,
  observationRevision: number,
): Promise<ObservationRow> {
  const inserted = await tx
    .insert(googleReplyObservations)
    .values({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      reviewId: input.reviewId,
      observationRevision,
      observationKey: input.observationKey,
      inputDigest,
      sourceEpoch: input.sourceEpoch,
      materialReviewRevision: input.materialReviewRevision,
      readGeneration: input.readGeneration,
      state: decision.state,
      change: decision.change,
      resolution: decision.resolution,
      source: input.source,
      provenance: decision.provenance,
      normalizedText: decision.normalizedText,
      normalizationVersion: 'google-reply-v1',
      normalizedDigest: decision.normalizedDigest,
      matchedReplyId: decision.matchedReplyId,
      matchedPublicationCycle: decision.matchedPublicationCycle,
      matchedAttemptNumber: decision.matchedAttemptNumber,
      providerUpdatedAt: input.providerUpdatedAt,
      observedAt: input.observedAt,
      contentExpiresAt: input.contentExpiresAt,
      createdAt: input.observedAt,
      updatedAt: input.observedAt,
    })
    .returning()
  const observation = inserted[0]
  if (!observation) {
    throw reviewError('repo_upsert_failed', 'Google reply observation failed')
  }

  await tx
    .insert(googleReplyObservationHeads)
    .values({
      reviewId: input.reviewId,
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      observationId: observation.id,
      observationRevision,
      sourceEpoch: input.sourceEpoch,
      materialReviewRevision: input.materialReviewRevision,
      state: decision.state,
      provenance: decision.provenance,
      ...(head ? {} : { createdAt: input.observedAt }),
      updatedAt: input.observedAt,
    })
    .onConflictDoUpdate({
      target: googleReplyObservationHeads.reviewId,
      set: {
        observationId: observation.id,
        observationRevision,
        sourceEpoch: input.sourceEpoch,
        materialReviewRevision: input.materialReviewRevision,
        state: decision.state,
        provenance: decision.provenance,
        updatedAt: input.observedAt,
      },
    })
  return observation
}

/** At most one supersession rule can apply to a Reply. */
async function settleSupersededPublication(
  tx: Tx,
  input: RecordGoogleReplyObservation,
  evidence: PublicationEvidence,
  supersedes: boolean,
): Promise<DomainEvent | null> {
  const { internal, attempt, zeroAttemptAuthorization } = evidence
  let fact: DomainEvent | null = null
  if (supersedes && internal && attempt) {
    fact = await supersedeExternalCurrentAttempt(tx, input, internal, attempt)
  }
  if (zeroAttemptAuthorization && internal) {
    fact = await cancelZeroAttemptAuthorization(
      tx,
      input,
      internal,
      zeroAttemptAuthorization,
    )
  }
  if (settlesLegacyUnattributedAttempt(evidence)) {
    fact = await settleLegacyUnattributedAttempt(
      tx,
      input,
      evidence.internal,
      evidence.publicationTarget,
    )
  }
  return fact
}

/** One Review lock serializes history, head, confirmation and both durable facts. */
export const createGoogleReplyObservationStore = (
  db: Database,
  delivery?: ReplyChecks,
): GoogleReplyObservationStore & GoogleReplyObservationLookup => {
  const heads = googleReplyObservationHeads
  const currentObservation = eq(googleReplyObservations.id, heads.observationId)
  return {
    findCurrentByReviewId: (reviewId, organizationId) =>
      trace('review.googleReplyObservation.findCurrentByReviewId', async () => {
        const rows = await db
          .select({ observation: googleReplyObservations })
          .from(heads)
          .innerJoin(googleReplyObservations, currentObservation)
          .where(
            and(eq(heads.organizationId, organizationId), eq(heads.reviewId, reviewId)),
          )
          .limit(1)
        const row = rows[0]?.observation
        if (!row) return null
        const head: GoogleReplyObservationHeadFence | null = await publicationHead(
          db,
          row,
          row,
        )
        return {
          id: row.id,
          organizationId,
          reviewId,
          observationRevision: row.observationRevision,
          state: row.state as CurrentGoogleReplyObservation['state'],
          provenance: row.provenance as CurrentGoogleReplyObservation['provenance'],
          normalizedText: row.normalizedText,
          matchedReplyId: row.matchedReplyId ? replyId(row.matchedReplyId) : null,
          carriedReplyId: head?.carriedReplyId ? replyId(head.carriedReplyId) : null,
          providerUpdatedAt: row.providerUpdatedAt,
          observedAt: row.observedAt,
          contentExpiresAt: row.contentExpiresAt,
          contentState: row.contentState as CurrentGoogleReplyObservation['contentState'],
        }
      }),
    allocateReadGeneration: () =>
      trace('review.googleReplyObservation.allocateReadGeneration', async () => {
        const result = await db.execute(
          sql`SELECT nextval('google_reply_observation_read_generation_seq')::text AS generation`,
        )
        const generation = Number(result.rows[0]?.generation)
        if (!Number.isSafeInteger(generation) || generation < 1) {
          throw reviewError(
            'repo_upsert_failed',
            'Google reply read generation allocation failed',
          )
        }
        return generation
      }),
    findCurrentHead: (input) =>
      trace('review.googleReplyObservation.findCurrentHead', async () => {
        const [head] = await db
          .select({
            observationRevision: heads.observationRevision,
            sourceEpoch: heads.sourceEpoch,
            materialReviewRevision: heads.materialReviewRevision,
            state: heads.state,
            matchedReplyId: googleReplyObservations.matchedReplyId,
            normalizedDigest: googleReplyObservations.normalizedDigest,
          })
          .from(heads)
          .innerJoin(googleReplyObservations, currentObservation)
          .where(
            and(
              eq(heads.organizationId, input.organizationId),
              eq(heads.propertyId, input.propertyId),
              eq(heads.reviewId, input.reviewId),
            ),
          )
          .limit(1)
        return publicationHead(db, input, head)
      }),
    record: (input) =>
      trace('review.googleReplyObservation.record', async () => {
        assertObservationFence(input)
        const inputDigest = googleReplyObservationInputDigest(input)
        const checks = deliveryForProperty(delivery, input)

        return db.transaction(async (tx) => {
          // Delivery's parents precede the truth scope, so confirmation can read them.
          if (checks) await lockConfirmationParents(tx, input)
          await lockReplyTruthScope(tx, input.organizationId, input.reviewId)

          const review = await lockReplyTruthReview(tx, input)
          if (!review) throw reviewError('review_not_found', 'Review not found')
          const replayed = await findReplayedObservation(tx, input, inputDigest)
          if (replayed) {
            return resultFromRow(replayed, true)
          }

          // New evidence still has to satisfy the current source fences.
          if (
            review.sourceEpoch !== input.sourceEpoch ||
            review.materialReviewRevision !== input.materialReviewRevision
          ) {
            throw reviewError(
              'invalid_transition',
              'Google reply observation is stale for the current Review source',
            )
          }

          const [head] = await lockCurrentReplyTruthHead(tx, input)
          if (head && input.readGeneration <= head.readGeneration) {
            return resolveSupersededReplyRead(input, head)
          }

          const evidence = await loadPublicationEvidence(tx, input)
          const { internal, attempt } = evidence
          const candidate = await readPublicationCandidate(tx, internal, attempt)
          const replacesErased = replacesErasedHead(head, review.sourceContentState)
          const decision = decideGoogleReplyObservation({
            sourceEpoch: input.sourceEpoch,
            materialReviewRevision: input.materialReviewRevision,
            observedText: input.observedText,
            previous: head
              ? {
                  state: head.state as 'live' | 'absent',
                  erasedDeletion: replacesErased && head.change === 'deleted',
                  normalizedDigest: head.normalizedDigest,
                  sourceEpoch: head.sourceEpoch,
                  materialReviewRevision: head.materialReviewRevision,
                }
              : null,
            candidate,
          })
          // Google still shows the answer this edit would replace. Renew
          // its content clock without deciding the in-flight attempt.
          if (decision.resolution === 'earlier_publication_live') {
            await renewHeadContentClock(tx, input)
            return {
              observationRevision: head?.observationRevision ?? 0,
              change: decision.change,
              resolution: decision.resolution,
              matchedReplyId: null,
              matchedPublicationCycle: null,
              duplicate: true,
            }
          }
          const supersedes = supersedesCurrentAttempt(
            decision.resolution,
            candidate,
            input,
          )

          if (
            restatesCurrentHead({
              input,
              decision,
              head,
              replacesErased,
              supersedes,
              evidence,
            })
          ) {
            const current = await renewHeadContentClock(tx, input)
            if (current) return resultFromRow(current, true)
          }

          const observationRevision = nextObservationRevision(head)

          const observation = await persistObservationAndHead(
            tx,
            input,
            inputDigest,
            decision,
            head,
            observationRevision,
          )

          // Contract-phase cleanup happens later, but provider-controlled
          // reply text now has one lifecycle owner. Remove any legacy mirror
          // after the governed observation is durable so it cannot become a
          // stale second source of provider truth.
          await deleteGoogleSyncMirrors(tx, {
            organizationId: input.organizationId,
            reviewId: input.reviewId,
          })

          const cancellationFact = await settleSupersededPublication(
            tx,
            input,
            evidence,
            supersedes,
          )

          const facts: DomainEvent[] = []
          if (cancellationFact) facts.push(cancellationFact)
          if (decision.resolution === 'confirmed_on_google' && internal && attempt) {
            facts.push(
              await confirmReplyOnGoogle(
                tx,
                input,
                internal,
                attempt,
                observationRevision,
                checks,
              ),
            )
          }

          if (decision.resolution !== 'unchanged') {
            facts.push(
              reviewReplyObserved({
                reviewId: input.reviewId,
                propertyId: input.propertyId,
                organizationId: input.organizationId,
                observationRevision,
                sourceEpoch: input.sourceEpoch,
                materialReviewRevision: input.materialReviewRevision,
                change: decision.change,
                resolution: decision.resolution,
                provenance: decision.provenance,
                matchedReplyId: decision.matchedReplyId,
                matchedPublicationCycle: decision.matchedPublicationCycle,
                occurredAt: input.observedAt,
              }),
            )
          }
          for (const fact of facts) await insertOutboxRow(tx, fact)
          return resultFromRow(observation, false)
        })
      }),
  }
}
