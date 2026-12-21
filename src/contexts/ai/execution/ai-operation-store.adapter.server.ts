import {
  invalidReplyRewriteParent,
  replyV2InsertionValues,
} from './reply-rewrite-parent.server'
import { createHash } from 'node:crypto'
import {
  policyForExecution,
  type AiRuntimePolicySource,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { REPLY_DRAFTING_V3, replyStageProfile } from '#/shared/domain/reply-drafting-v3'
import {
  claimReplyStage,
  replyRequestActorScope,
  replyStageInsertionValues,
} from './reply-stage-claims.server'
import {
  and,
  eq,
  exists,
  gt,
  gte,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  aiOperations,
  aiReviewAnalyses,
  eventConsumerReceipts,
  outboxEvents,
} from '#/shared/db/schema'
import {
  AI_OPERATION_PROFILES,
  AI_ROUTING_POLICY,
} from '#/shared/ai-operation/ai-operation-profiles'
import { AI_REVIEW_ANALYSIS_CONSUMER } from '../analysis/outbox-consumers.server'
import type { AiOperationBinding, AiOperationIdentity } from '../domain/types'
import {
  failCorrupt,
  mapOperation,
  operationId,
  parseBinding,
  parseIdentity,
  recoveryCandidate,
  RetiredOperationCommandError,
  sameHints,
  sameLineage,
  sameNormalization,
} from './ai-operation-row.server'
import type {
  AiOperationRecoveryCandidate,
  AiOperationStorePort,
  AiOperationUnreadableRow,
  ReplyStageStorePort,
} from './ai-operation-store.port.server'

function assertAligned(identity: AiOperationIdentity, binding: AiOperationBinding): void {
  if (
    identity.sourceEpoch !== binding.sourceEpoch ||
    ('sourceRevision' in identity &&
      identity.sourceRevision !== binding.sourceRevision) ||
    ('reviewedAtEpochMillis' in identity &&
      identity.reviewedAtEpochMillis !== binding.reviewedAtEpochMillis) ||
    identity.capability !== binding.capabilityFence.capability
  ) {
    throw new Error('AI property identity and binding currentness differ')
  }
  if (
    identity.command === 'analysis' &&
    (identity.subjectHmacKeyVersion !== binding.aiSubjectHmacKeyVersion ||
      identity.analysisSequence < 1)
  ) {
    throw new Error('AI analysis identity and binding differ')
  }
  if (
    identity.command === 'reply' &&
    binding.capabilityFence.capability === 'reply_drafting' &&
    identity.baseReplyStateRevision !== binding.capabilityFence.baseReplyStateRevision
  ) {
    throw new Error('AI reply revision and binding differ')
  }
}

function assertSourceProvenance(
  source: Readonly<{ digest: string; byteCount: number }> | null,
): asserts source is Readonly<{ digest: string; byteCount: number }> {
  if (
    source === null ||
    !/^[0-9a-f]{64}$/.test(source.digest) ||
    !Number.isSafeInteger(source.byteCount) ||
    source.byteCount < 1 ||
    source.byteCount > 131_072
  ) {
    throw new Error('AI operation source provenance is invalid')
  }
}

function operationProfile(
  command: AiOperationIdentity['command'],
  profileVersion: string,
) {
  const profile = AI_OPERATION_PROFILES.find(
    (candidate) =>
      candidate.command === command && candidate.profileVersion === profileVersion,
  )
  if (!profile || profile.capability === null)
    failCorrupt('operation profile is unavailable')
  return profile
}

function scopeDigest(identity: AiOperationIdentity): string {
  return createHash('sha256')
    .update(
      [identity.organizationId, identity.propertyId, identity.command].join('\0'),
      'utf8',
    )
    .digest('hex')
}

type ClaimInput = Parameters<AiOperationStorePort['claim']>[0]

/**
 * What a v3 analysis operation records about the request it makes (the hint set,
 * the provider and the normalizer, migration 0078). Every other operation records
 * none of it.
 */
function lineageValues(input: ClaimInput) {
  return {
    vocabularyHintSetId: input.vocabularyHints?.setId ?? null,
    vocabularyHintSetVersion: input.vocabularyHints?.setVersion ?? null,
    vocabularyHintSetDigest: input.vocabularyHints?.digest ?? null,
    providerId: input.providerLineage?.providerId ?? null,
    providerModel: input.providerLineage?.model ?? null,
    providerRequestProfileVersion: input.providerLineage?.requestProfileVersion ?? null,
    providerRequestProfileDigest: input.providerLineage?.requestProfileDigest ?? null,
    normalizationProfileVersion: input.normalization?.version ?? null,
    normalizationProfileDigest: input.normalization?.digest ?? null,
  } as const
}

function insertionValues(input: ClaimInput, idGen: () => string) {
  assertAligned(input.identity, input.binding)
  assertSourceProvenance(input.sourceProvenance)
  const identity = input.identity
  const binding = input.binding
  const createdAt = new Date(input.nowEpochMillis)
  const isAnalysis = identity.command === 'analysis'
  const isReply = identity.command === 'reply'
  const profile = operationProfile(identity.command, binding.operationProfileVersion)
  return {
    id: idGen(),
    idempotencyScope: replyActorScope(input),
    idempotencyKey: input.idempotencyKey,
    requestFingerprint: input.requestFingerprint,
    sourceDigest: input.sourceProvenance.digest,
    sourceByteCount: input.sourceProvenance.byteCount,
    command: identity.command,
    capability: identity.capability,
    organizationId: identity.organizationId,
    propertyId: identity.propertyId,
    actorUserId: identity.actorId,
    systemPrincipal: identity.systemPrincipal,
    reviewId: isAnalysis || isReply ? identity.reviewId : null,
    originEventId: isAnalysis ? identity.originEventId : null,
    subjectHmac: isAnalysis ? identity.subjectHmac : null,
    subjectHmacKeyVersion: isAnalysis ? identity.subjectHmacKeyVersion : null,
    sourceEpoch: identity.sourceEpoch,
    sourceRevision: isAnalysis || isReply ? identity.sourceRevision : null,
    reviewedAtEpochMillis: isAnalysis || isReply ? identity.reviewedAtEpochMillis : null,
    analysisSequence: isAnalysis ? identity.analysisSequence : null,
    tone: isReply ? identity.tone : null,
    baseReplyStateRevision: isReply ? identity.baseReplyStateRevision : null,
    authorizationLineageId: binding.authorizationLineageId,
    noticeVersion: binding.noticeVersion,
    noticeDigest: binding.noticeDigest,
    evaluatedLanguage: binding.evaluatedLanguage,
    concreteReplyLanguageTag: binding.concreteReplyLanguage?.tag ?? null,
    concreteReplyTemplateGroup: binding.concreteReplyLanguage?.templateGroup ?? null,
    languageCatalogueDigest: binding.languageCatalogueDigest,
    replyLanguageVerifierDigest: binding.replyLanguageVerifierDigest,
    languageScriptConsistencyDigest: binding.languageScriptConsistencyDigest,
    zhOrthographyVerifierDigest: binding.zhOrthographyVerifierDigest,
    propertyProfileVersion: binding.propertyProfileVersion,
    replyBrandProfileVersion: binding.replyBrandProfileVersion,
    replyBrandDisplayNameDigest: binding.replyBrandDisplayNameDigest,
    routingPolicyVersion: AI_ROUTING_POLICY.version,
    providerDeploymentProfileVersion: profile.providerDeploymentProfileVersion,
    operationProfileVersion: profile.profileVersion,
    capabilityRuntimeProfileVersion: profile.capabilityRuntimeProfileVersion,
    sourcePolicyId: binding.sourcePolicyId,
    sourceCanonicalizerDigest: binding.sourceCanonicalizerDigest,
    redactionProfileVersion: binding.redactionProfileVersion,
    outputLeakageProfileVersion: binding.outputLeakageProfileVersion,
    outputLeakageProfileDigest: binding.outputLeakageProfileDigest,
    replyTemplateCatalogueVersion: binding.replyTemplateCatalogueVersion,
    replyTemplateCatalogueDigest: binding.replyTemplateCatalogueDigest,
    ...lineageValues(input),
    globalControlId: binding.stopFence.globalControlId,
    globalControlGeneration: binding.stopFence.globalGeneration,
    providerControlId: binding.stopFence.providerControlId,
    providerControlGeneration: binding.stopFence.providerGeneration,
    capabilityControlId: binding.stopFence.capabilityControlId,
    capabilityControlGeneration: binding.stopFence.capabilityGeneration,
    capabilityFences: binding.capabilityFence,
    ...replyV2InsertionValues(binding),
    ...replyStageInsertionValues(binding.replyDraftingV3),
    routeKey: profile.sourceRoute,
    state: 'pending',
    executionAttempt: 0,
    nextAttemptAt: createdAt,
    failureCode: null,
    createdAt,
    updatedAt: createdAt,
    expiresAt: new Date(input.expiresAtEpochMillis),
    deliveredAt: null,
  } as const
}

export const createAiOperationStoreAdapter = (
  db: Database,
  idGen: () => string,
  source?: AiRuntimePolicySource,
): AiOperationStorePort & ReplyStageStorePort => {
  return {
    async claim(input) {
      return db.transaction(async (tx) => {
        if (
          input.binding.replyDraftingV3 ||
          replyStageProfile(input.binding.operationProfileVersion) ||
          input.binding.capabilityRuntimeProfileVersion === REPLY_DRAFTING_V3.runtime
        ) {
          const policy = policyForExecution(source, input.identity)
          return claimReplyStage(tx, input, policy, async () => {
            const [row] = await tx
              .insert(aiOperations)
              .values(insertionValues(input, idGen))
              .onConflictDoNothing()
              .returning()
            return row
          })
        }
        const invalidParent = await invalidReplyRewriteParent(tx, input, {
          parseIdentity,
          parseBinding,
        })
        if (invalidParent)
          return { status: 'conflict', operation: mapOperation(invalidParent) }
        const values = insertionValues(input, idGen)
        const [inserted] = await tx
          .insert(aiOperations)
          .values(values)
          .onConflictDoNothing()
          .returning()
        if (inserted) return { status: 'created', operation: mapOperation(inserted) }

        const [existing] = await tx
          .select()
          .from(aiOperations)
          .where(
            and(
              eq(aiOperations.idempotencyScope, values.idempotencyScope),
              eq(aiOperations.idempotencyKey, input.idempotencyKey),
            ),
          )
          .limit(1)
          .for('update')
        if (!existing) failCorrupt('idempotency conflict row disappeared')
        const operation = mapOperation(existing)
        return existing.requestFingerprint === input.requestFingerprint &&
          sameHints(operation.vocabularyHints, input.vocabularyHints) &&
          sameLineage(operation.providerLineage, input.providerLineage) &&
          sameNormalization(operation.normalization, input.normalization)
          ? { status: 'replayed', operation }
          : { status: 'conflict', operation }
      })
    },

    async claimExecution(input) {
      return db.transaction(async (tx) => {
        const now = new Date(input.nowEpochMillis)
        if (input.replyStage && input.expectedAttempt !== 1) return null
        const permitId = idGen()
        const [claimed] = await tx
          .update(aiOperations)
          .set({
            state: 'executing',
            executionAttempt: input.expectedAttempt,
            nextAttemptAt: null,
            failureCode: null,
            executionPermitId: permitId,
            draftInteractive: input.replyStage?.interactive ?? null,
            updatedAt: now,
          })
          .where(
            and(
              eq(aiOperations.id, input.operationId),
              ne(aiOperations.command, 'trend'),
              input.replyStage
                ? and(
                    eq(aiOperations.draftDecisionId, input.replyStage.decisionId),
                    or(
                      and(
                        eq(aiOperations.draftStage, 'classify'),
                        gte(
                          aiOperations.draftDeadlineEpochMillis,
                          input.nowEpochMillis +
                            REPLY_DRAFTING_V3.classifier.requiredMillis,
                        ),
                      ),
                      and(
                        ne(aiOperations.draftStage, 'classify'),
                        gte(
                          aiOperations.draftDeadlineEpochMillis,
                          input.nowEpochMillis + REPLY_DRAFTING_V3.writer.requiredMillis,
                        ),
                      ),
                    ),
                  )
                : isNull(aiOperations.draftStage),
              input.organizationId === null
                ? isNull(aiOperations.organizationId)
                : eq(aiOperations.organizationId, input.organizationId),
              eq(aiOperations.state, 'pending'),
              eq(aiOperations.executionAttempt, input.expectedAttempt - 1),
              or(
                isNull(aiOperations.nextAttemptAt),
                lte(aiOperations.nextAttemptAt, now),
              ),
              gtExpiry(now),
            ),
          )
          .returning()
        if (!claimed) return null
        return mapOperation(claimed)
      })
    },

    async recordFailure(input) {
      return db.transaction(async (tx) => {
        const expectedState = input.expectedState ?? 'executing'
        const expectedFailureCode = input.expectedFailureCode ?? null
        const [operation] = await tx
          .select({ id: aiOperations.id })
          .from(aiOperations)
          .where(
            and(
              eq(aiOperations.id, input.operationId),
              input.organizationId === null
                ? isNull(aiOperations.organizationId)
                : eq(aiOperations.organizationId, input.organizationId),
              eq(aiOperations.state, expectedState),
              input.retryAtEpochMillis === null
                ? undefined
                : isNull(aiOperations.draftStage),
              eq(aiOperations.executionAttempt, input.expectedAttempt),
              expectedFailureCode === null
                ? isNull(aiOperations.failureCode)
                : eq(aiOperations.failureCode, expectedFailureCode),
            ),
          )
          .limit(1)
          .for('update')
        if (!operation) return false
        const failedAt = new Date(input.failedAtEpochMillis)
        await tx
          .update(aiOperations)
          .set({
            state: input.retryAtEpochMillis === null ? 'failed' : 'pending',
            failureCode: input.failureCode,
            nextAttemptAt:
              input.retryAtEpochMillis === null
                ? null
                : new Date(input.retryAtEpochMillis),
            updatedAt: failedAt,
          })
          .where(
            and(
              eq(aiOperations.id, input.operationId),
              input.organizationId === null
                ? isNull(aiOperations.organizationId)
                : eq(aiOperations.organizationId, input.organizationId),
            ),
          )
        return true
      })
    },

    async listExpiredExecutions(input) {
      // Selection is intentionally lock-free. The reaper terminalizes pending,
      // executing, and result-less completed rows through `recordFailure`'s
      // exact CAS. Persisted results use `markDelivered`'s exact CAS. Every
      // failed analysis row remains selectable while its origin event lacks a
      // receipt, making every terminal-failure-to-settlement crash window
      // recoverable without maintaining a failure-code whitelist. "No receipt"
      // only means "not yet settled" while the event is still in the outbox:
      // the retention sweep deletes a published event 30 days after
      // publication and its receipts with it, long after the operation was
      // settled, and a row whose event is gone has nothing left to receipt.
      const now = new Date(input.nowEpochMillis)
      const horizonDeadline = new Date(
        input.nowEpochMillis - input.executionHorizonMillis,
      )
      const rows = await db
        .select({
          operation: aiOperations,
          receiptEventId: eventConsumerReceipts.eventId,
          persistedAnalysisStatus: aiReviewAnalyses.status,
        })
        .from(aiOperations)
        .leftJoin(
          eventConsumerReceipts,
          and(
            eq(eventConsumerReceipts.eventId, aiOperations.originEventId),
            eq(eventConsumerReceipts.consumerName, AI_REVIEW_ANALYSIS_CONSUMER),
          ),
        )
        .leftJoin(aiReviewAnalyses, eq(aiReviewAnalyses.operationId, aiOperations.id))
        .where(
          or(
            and(
              eq(aiOperations.state, 'executing'),
              or(
                lte(aiOperations.expiresAt, now),
                lte(aiOperations.updatedAt, horizonDeadline),
                lte(aiOperations.draftDeadlineEpochMillis, input.nowEpochMillis),
              ),
            ),
            // A pending analysis waits for its next attempt. Its own
            // `expires_at` carries the event kind's horizon (a day for a
            // backfill), so a rate-limited tail is not abandoned at the
            // execution horizon meant for a stuck attempt.
            and(
              eq(aiOperations.command, 'analysis'),
              eq(aiOperations.state, 'pending'),
              lte(aiOperations.expiresAt, now),
            ),
            // A reply draft left `pending` by a busy or failed request has no
            // origin event to settle; once its own window closes it is
            // abandoned so rows cannot accumulate behind idle composers.
            and(
              eq(aiOperations.command, 'reply'),
              eq(aiOperations.state, 'pending'),
              or(
                lte(aiOperations.expiresAt, now),
                lte(aiOperations.draftDeadlineEpochMillis, input.nowEpochMillis),
              ),
            ),
            and(
              eq(aiOperations.command, 'analysis'),
              eq(aiOperations.state, 'succeeded_pending_delivery'),
              isNull(aiOperations.deliveredAt),
              lte(aiOperations.createdAt, horizonDeadline),
            ),
            and(
              eq(aiOperations.command, 'analysis'),
              eq(aiOperations.state, 'failed'),
              isNull(eventConsumerReceipts.eventId),
              exists(
                db
                  .select({ retained: sql`1` })
                  .from(outboxEvents)
                  .where(eq(outboxEvents.id, aiOperations.originEventId)),
              ),
            ),
          ),
        )
        .orderBy(
          aiOperations.organizationId,
          aiOperations.propertyId,
          aiOperations.sourceEpoch,
          aiOperations.analysisSequence,
          aiOperations.updatedAt,
          aiOperations.id,
        )
        .limit(input.limit)
      const candidates: AiOperationRecoveryCandidate[] = []
      const unreadable: AiOperationUnreadableRow[] = []
      for (const row of rows) {
        try {
          candidates.push(
            recoveryCandidate(mapOperation(row.operation), row.persistedAnalysisStatus),
          )
        } catch (error) {
          if (error instanceof RetiredOperationCommandError) continue
          // The reason stays out of the report: a parse failure can quote the
          // stored value. The row's own identifiers are enough to find it.
          unreadable.push({
            operationId: operationId(row.operation.id),
            organizationId: row.operation.organizationId,
          })
        }
      }
      return { candidates, unreadable }
    },

    async replyStageUnsent(input) {
      const [proof] = await db
        .select({ id: aiOperations.id })
        .from(aiOperations)
        .where(
          and(
            eq(aiOperations.id, input.operationId),
            eq(aiOperations.organizationId, input.organizationId),
            eq(aiOperations.executionPermitId, input.permitId),
            isNotNull(aiOperations.draftStage),
            eq(aiOperations.state, 'failed'),
            or(
              isNull(aiOperations.costWindowId),
              eq(aiOperations.draftSettlement, 'released'),
            ),
          ),
        )
        .limit(1)
      return !!proof
    },

    async finishReplyStage(input) {
      const now = new Date(input.nowEpochMillis)
      const rows = await db
        .update(aiOperations)
        .set({ state: 'succeeded', updatedAt: now })
        .where(
          and(
            eq(aiOperations.id, input.operationId),
            eq(aiOperations.organizationId, input.organizationId),
            eq(aiOperations.executionPermitId, input.permitId),
            eq(aiOperations.executionAttempt, 1),
            eq(aiOperations.state, 'executing'),
            eq(aiOperations.draftSettlement, 'known_success'),
            isNotNull(aiOperations.budgetSettledAt),
            gt(aiOperations.draftDeadlineEpochMillis, input.nowEpochMillis),
            gtExpiry(now),
          ),
        )
        .returning({ id: aiOperations.id })
      return rows.length === 1
    },

    async markDelivered(input) {
      const deliveredAt = new Date(input.deliveredAtEpochMillis)
      const rows = await db
        .update(aiOperations)
        .set({ state: 'succeeded', deliveredAt, updatedAt: deliveredAt })
        .where(
          and(
            eq(aiOperations.id, input.operationId),
            input.organizationId === null
              ? isNull(aiOperations.organizationId)
              : eq(aiOperations.organizationId, input.organizationId),
            eq(aiOperations.state, 'succeeded_pending_delivery'),
            isNull(aiOperations.draftStage),
            eq(aiOperations.executionAttempt, input.expectedAttempt),
          ),
        )
        .returning({ id: aiOperations.id })
      return rows.length === 1
    },
  }
}

function gtExpiry(now: Date) {
  return gt(aiOperations.expiresAt, now)
}

function replyActorScope(input: ClaimInput): string {
  if (input.binding.replyDraftingV3) return replyRequestActorScope(input.identity)
  const base = scopeDigest(input.identity)
  return input.binding.replyDraftingV2
    ? createHash('sha256')
        .update([base, input.identity.actorId].join('\0'), 'utf8')
        .digest('hex')
    : base
}
