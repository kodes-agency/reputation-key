import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import type { AiProviderId } from '#/shared/ai-provider-profile/ai-provider-ids'
import type { VocabularyHintIdentity } from '#/shared/analysis/review-vocabulary-hints'
import type { AiError } from '../domain/errors'
import type {
  AiOperationBinding,
  AiOperationId,
  AiOperationIdentity,
} from '../domain/types'

export type AiOperationState =
  | 'pending'
  | 'executing'
  | 'succeeded_pending_delivery'
  | 'succeeded'
  | 'failed'
  | 'cancelled'

/**
 * The provider an operation was claimed under and the request profile it was
 * shaped by (contract sections 3.1 and 7.1). A v3 operation records it before any
 * call, from the same adapter and attestation the gateway will use; an operation
 * claimed under one provider is never executed under another, so switching the
 * operator's choice reaches only operations claimed afterwards.
 */
export type AiOperationProviderLineage = Readonly<{
  providerId: AiProviderId
  model: string
  requestProfileVersion: string
  requestProfileDigest: string
}>

/** The normalizer an operation's answer is accepted through: version and rule digest. */
export type AiOperationNormalizationLineage = Readonly<{
  version: string
  digest: string
}>

export type AiOperationRecord = Readonly<{
  id: AiOperationId
  identity: AiOperationIdentity
  binding: AiOperationBinding
  idempotencyKey: string
  requestFingerprint: string
  sourceProvenance: Readonly<{ digest: string; byteCount: number }> | null
  /**
   * The vocabulary hint set the request carried (Review Analysis v3): its id,
   * version and digest. Null on every operation without hints. Hints are request
   * context, so this is a record of what was sent, not a fence a profile change
   * moves.
   */
  vocabularyHints?: VocabularyHintIdentity | null
  /** Null on every operation claimed before review-analysis v3: those ran on OpenAI. */
  providerLineage?: AiOperationProviderLineage | null
  normalization?: AiOperationNormalizationLineage | null
  state: AiOperationState
  executionAttempt: number
  executionPermitId: string | null
  nextAttemptAtEpochMillis: number | null
  failureCode: AiError['code'] | null
  createdAtEpochMillis: number
  updatedAtEpochMillis: number
  expiresAtEpochMillis: number
}>

export type AiOperationClaim =
  | Readonly<{ status: 'created'; operation: AiOperationRecord }>
  | Readonly<{ status: 'replayed'; operation: AiOperationRecord }>
  /**
   * The idempotency key already holds a request with another fingerprint.
   * `operation` is that earlier request's, so the caller can tell its own
   * request under AI execution controls that have since moved from a foreign
   * one (`isSameAiRequestUnderOtherControls`).
   */
  | Readonly<{ status: 'conflict'; operation: AiOperationRecord }>

type AiReviewAnalysisRecovery = Readonly<{
  eventEnvelopeId: string
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
  sourceEpoch: number
  sourceRevision: number
  analysisSequence: number
  reviewAnalysisEpoch: number
  propertyProfileVersion: number
}>

type AiOperationRecoveryIdentity = Readonly<{
  operationId: AiOperationId
  attempt: number
  createdAtEpochMillis: number
  updatedAtEpochMillis: number
}>

export type AiOperationRecoveryCandidate =
  | Readonly<
      AiOperationRecoveryIdentity & {
        organizationId: string | null
        state: 'pending' | 'executing' | 'failed'
        failureCode: AiError['code'] | null
        analysis: AiReviewAnalysisRecovery | null
      }
    >
  | Readonly<
      AiOperationRecoveryIdentity & {
        organizationId: OrganizationId
        state: 'succeeded_pending_delivery'
        failureCode: null
        analysis: AiReviewAnalysisRecovery &
          Readonly<{
            resultStatus: 'ready' | 'unavailable' | 'missing'
          }>
      }
    >

/**
 * A row the recovery listing selected but could not turn into a candidate: a
 * stored binding or identity that a later release no longer accepts, or a
 * corrupt column. Only identifiers the row's own columns hold are reported,
 * never a parsed value.
 */
export type AiOperationUnreadableRow = Readonly<{
  operationId: AiOperationId
  organizationId: string | null
}>

export type AiOperationRecoveryScan = Readonly<{
  candidates: ReadonlyArray<AiOperationRecoveryCandidate>
  unreadable: ReadonlyArray<AiOperationUnreadableRow>
}>

export type AiOperationFailureInput = Readonly<{
  operationId: AiOperationId
  organizationId: string | null
  expectedAttempt: number
  failureCode: AiError['code']
  retryAtEpochMillis: number | null
  failedAtEpochMillis: number
}> &
  (
    | Readonly<{
        /** Existing provider-attempt path; `claimExecution` cleared the code. */
        expectedState?: 'executing'
        expectedFailureCode?: null
      }>
    | Readonly<{
        /** Recovery path for a retry whose dispatch owner disappeared. */
        expectedState: 'pending'
        expectedFailureCode: AiError['code'] | null
      }>
    | Readonly<{
        /** Recovery path for a completed analysis whose result cannot be delivered. */
        expectedState: 'succeeded_pending_delivery'
        expectedFailureCode?: null
      }>
  )

export type ReplyStageStorePort = Pick<
  AiOperationStorePort,
  'claim' | 'claimExecution' | 'recordFailure'
> &
  Readonly<{
    /** A failed attempt can release its account weight only on durable proof. */
    replyStageUnsent(
      input: Readonly<{
        operationId: AiOperationId
        organizationId: OrganizationId
        permitId: string
      }>,
    ): Promise<boolean>
    /** A known, settled provider result. No delivery or reply adoption. */
    finishReplyStage(
      input: Readonly<{
        operationId: AiOperationId
        organizationId: OrganizationId
        permitId: string
        nowEpochMillis: number
      }>,
    ): Promise<boolean>
  }>

export type AiOperationStorePort = Readonly<{
  claim(
    input: Readonly<{
      identity: AiOperationIdentity
      binding: AiOperationBinding
      idempotencyKey: string
      requestFingerprint: string
      sourceProvenance: Readonly<{ digest: string; byteCount: number }> | null
      /**
       * The hints the request carries. A claim under the same key whose stored
       * hints differ is a conflict, even when the caller left them out of the
       * fingerprint: one operation cannot have sent two sets of hints.
       */
      vocabularyHints?: VocabularyHintIdentity | null
      /**
       * The provider and request profile the request will be sent under, and the
       * normalizer its answer will pass through. A claim under the same key whose
       * stored lineage differs is a conflict, as with the hints: an operation
       * claimed under one provider is not adopted by a claim under another.
       */
      providerLineage?: AiOperationProviderLineage | null
      normalization?: AiOperationNormalizationLineage | null
      nowEpochMillis: number
      expiresAtEpochMillis: number
    }>,
  ): Promise<AiOperationClaim>

  claimExecution(
    input: Readonly<{
      operationId: AiOperationId
      organizationId: OrganizationId | null
      expectedAttempt: number
      nowEpochMillis: number
      replyStage?: Readonly<{ decisionId: string; interactive: boolean }>
    }>,
  ): Promise<AiOperationRecord | null>

  recordFailure(input: AiOperationFailureInput): Promise<boolean>

  /**
   * Recoverable work, ordered deterministically, at most `limit` rows.
   *
   * Executing operations are candidates once their open attempt has outlived
   * `executionHorizonMillis`, or once the operation expires. Review Analysis
   * operations still `pending` after their operation horizon are candidates
   * too: their finite outbox dispatch may already be gone, so no request owner
   * remains to claim the scheduled retry.
   *
   * A completed Review Analysis whose result is still pending delivery after
   * the same horizon is a candidate until it reaches a terminal operation
   * state. Its result status distinguishes recoverable persisted output from a
   * corrupt/missing output that must advance the sequence without a result.
   *
   * A reaper-failed Review Analysis operation remains a candidate until its
   * originating event has a consumer receipt. That makes the operation row the
   * durable recovery fact if the process dies after fencing the provider call
   * but before advancing the strict aggregate sequence and writing the receipt.
   * Once the outbox retention has deleted the event, and its receipts with it,
   * there is nothing left to receipt and the operation is no longer a
   * candidate.
   *
   * Candidate selection is lock-free and may be stale. Terminal writes perform
   * exact state and attempt CAS checks; failure recovery also checks the prior
   * failure code.
   *
   * One row that cannot be read never fails the listing, for it would stop
   * recovery of every tenant behind it: it is reported in `unreadable` and the
   * rest are returned. It still takes a slot of `limit`.
   */
  listExpiredExecutions(
    input: Readonly<{
      nowEpochMillis: number
      executionHorizonMillis: number
      limit: number
    }>,
  ): Promise<AiOperationRecoveryScan>

  markDelivered(
    input: Readonly<{
      operationId: AiOperationId
      organizationId: OrganizationId | null
      expectedAttempt: number
      deliveredAtEpochMillis: number
    }>,
  ): Promise<boolean>
}>
