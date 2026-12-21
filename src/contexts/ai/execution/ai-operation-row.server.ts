import { aiOperations } from '#/shared/db/schema'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { AI_ROUTING_POLICY } from '#/shared/ai-operation/ai-operation-profiles'
import { AI_RUNTIME_CAPABILITIES_V1 } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import {
  AI_PROVIDER_IDS,
  type AiProviderId,
} from '#/shared/ai-provider-profile/ai-provider-ids'
import {
  REVIEW_VOCABULARY_HINTS_VERSION,
  type VocabularyHintIdentity,
} from '#/shared/analysis/review-vocabulary-hints'
import type { AiErrorCode } from '../domain/errors'
import { createAiOperationIdentity, parseAiExecutionBinding } from '../domain/rules'
import type {
  AiOperationBinding,
  AiOperationId,
  AiOperationIdentity,
} from '../domain/types'
import type {
  AiOperationNormalizationLineage,
  AiOperationProviderLineage,
  AiOperationRecord,
  AiOperationRecoveryCandidate,
  AiOperationState,
} from './ai-operation-store.port.server'

/**
 * Reads a stored ai_operations row back into the durable operation record, and
 * shapes a recovery candidate from it. A row that does not parse is corrupt.
 */

type OperationRow = typeof aiOperations.$inferSelect

const AI_ERROR_CODES: ReadonlySet<string> = new Set([
  'forbidden',
  'not_found',
  'source_too_large',
  'invalid_request',
  'text_unavailable',
  'language_not_supported',
  'idempotency_conflict',
  'operation_in_progress',
  'operation_ambiguous',
  'operation_abandoned',
  'completed_without_delivery',
  'merchant_opt_in_required',
  'capability_not_opted_in',
  'execution_suspended',
  'source_expired',
  'source_epoch_changed',
  'source_revision_changed',
  'analysis_sequence_changed',
  'reply_state_changed',
  'draft_invalidated',
  'property_profile_changed',
  'routing_policy_changed',
  'provider_profile_changed',
  'capability_epoch_changed',
  'redaction_blocked',
  'quota_exhausted',
  'provider_rate_limited',
  'provider_unavailable',
  'provider_refused',
  'output_invalid',
  'output_truncated',
  'policy_unavailable',
] satisfies readonly AiErrorCode[])

/**
 * A stored row of a command the product no longer runs (the database still admits
 * it). It is known history, not corruption: no claim or recovery adopts it.
 */
export class RetiredOperationCommandError extends Error {
  constructor() {
    super('AI operation command is retired')
  }
}

export function failCorrupt(message: string): never {
  throw new Error(`Invalid durable AI operation: ${message}`)
}

function requireValue<T>(value: T | null, field: string): T {
  if (value === null) failCorrupt(`${field} is missing`)
  return value
}

export function operationId(value: string): AiOperationId {
  return value as AiOperationId
}

function parseFailureCode(value: string | null): AiErrorCode | null {
  if (value === null) return null
  if (!AI_ERROR_CODES.has(value)) failCorrupt('failure code is unknown')
  return value as AiErrorCode
}

function parseState(value: string): AiOperationState {
  if (
    value !== 'pending' &&
    value !== 'executing' &&
    value !== 'succeeded_pending_delivery' &&
    value !== 'succeeded' &&
    value !== 'failed' &&
    value !== 'cancelled'
  ) {
    failCorrupt('state is unknown')
  }
  return value
}

export function parseIdentity(row: OperationRow): AiOperationIdentity {
  let source: unknown
  if (row.command === 'analysis') {
    source = {
      command: 'analysis',
      organizationId: requireValue(row.organizationId, 'organizationId'),
      propertyId: requireValue(row.propertyId, 'propertyId'),
      actorId: null,
      systemPrincipal: row.systemPrincipal,
      reviewId: requireValue(row.reviewId, 'reviewId'),
      originEventId: requireValue(row.originEventId, 'originEventId'),
      subjectHmac: requireValue(row.subjectHmac, 'subjectHmac'),
      subjectHmacKeyVersion: requireValue(
        row.subjectHmacKeyVersion,
        'subjectHmacKeyVersion',
      ),
      sourceEpoch: requireValue(row.sourceEpoch, 'sourceEpoch'),
      sourceRevision: requireValue(row.sourceRevision, 'sourceRevision'),
      reviewedAtEpochMillis: requireValue(
        row.reviewedAtEpochMillis,
        'reviewedAtEpochMillis',
      ),
      analysisSequence: requireValue(row.analysisSequence, 'analysisSequence'),
    }
  } else if (row.command === 'reply') {
    source = {
      command: 'reply',
      organizationId: requireValue(row.organizationId, 'organizationId'),
      propertyId: requireValue(row.propertyId, 'propertyId'),
      actorId: requireValue(row.actorUserId, 'actorUserId'),
      systemPrincipal: null,
      reviewId: requireValue(row.reviewId, 'reviewId'),
      sourceEpoch: requireValue(row.sourceEpoch, 'sourceEpoch'),
      sourceRevision: requireValue(row.sourceRevision, 'sourceRevision'),
      reviewedAtEpochMillis: requireValue(
        row.reviewedAtEpochMillis,
        'reviewedAtEpochMillis',
      ),
      tone: requireValue(row.tone, 'tone'),
      baseReplyStateRevision: requireValue(
        row.baseReplyStateRevision,
        'baseReplyStateRevision',
      ),
    }
  } else if (row.command === 'trend') {
    throw new RetiredOperationCommandError()
  } else {
    failCorrupt('command is unknown')
  }
  const parsed = createAiOperationIdentity(source)
  if (parsed.isErr()) failCorrupt(parsed.error.message)
  return parsed.value
}

export function parseBinding(
  row: OperationRow,
  identity: AiOperationIdentity,
): AiOperationBinding {
  const concreteReplyLanguage =
    row.concreteReplyLanguageTag === null && row.concreteReplyTemplateGroup === null
      ? null
      : {
          tag: requireValue(row.concreteReplyLanguageTag, 'concreteReplyLanguageTag'),
          templateGroup: requireValue(
            row.concreteReplyTemplateGroup,
            'concreteReplyTemplateGroup',
          ),
        }
  const parsed = parseAiExecutionBinding({
    authorizationLineageId: requireValue(
      row.authorizationLineageId,
      'authorizationLineageId',
    ),
    noticeVersion: requireValue(row.noticeVersion, 'noticeVersion'),
    noticeDigest: requireValue(row.noticeDigest, 'noticeDigest'),
    capabilityFence: row.capabilityFences,
    ...(row.replyDraftingV2 === null ? {} : { replyDraftingV2: row.replyDraftingV2 }),
    ...(row.draftStage == null
      ? {}
      : {
          replyDraftingV3: {
            requestKey: row.draftRequestKey,
            stage: row.draftStage,
            decisionId: row.draftDecisionId,
            intentDigest: row.draftIntentDigest,
            replyInputVersion: row.replyInputVersion,
            deadlineEpochMillis: row.draftDeadlineEpochMillis,
            classifierOperationId: row.draftClassifierOperationId,
            repairParentOperationId: row.repairParentOperationId,
            styleDigest: row.draftStyleDigest,
            repairFaults: row.draftRepairFaults ?? [],
          },
        }),
    sourceEpoch: requireValue(row.sourceEpoch, 'sourceEpoch'),
    evaluatedLanguage: row.evaluatedLanguage,
    concreteReplyLanguage,
    languageCatalogueDigest: row.languageCatalogueDigest,
    replyLanguageVerifierDigest: row.replyLanguageVerifierDigest,
    languageScriptConsistencyDigest: row.languageScriptConsistencyDigest,
    zhOrthographyVerifierDigest: row.zhOrthographyVerifierDigest,
    sourceRevision: row.sourceRevision,
    reviewedAtEpochMillis: row.reviewedAtEpochMillis,
    propertyProfileVersion: requireValue(
      row.propertyProfileVersion,
      'propertyProfileVersion',
    ),
    replyBrandProfileVersion: row.replyBrandProfileVersion,
    replyBrandDisplayNameDigest: row.replyBrandDisplayNameDigest,
    routingPolicyVersion: AI_ROUTING_POLICY.version,
    sourcePolicyId: requireValue(row.sourcePolicyId, 'sourcePolicyId'),
    sourceCanonicalizerDigest: requireValue(
      row.sourceCanonicalizerDigest,
      'sourceCanonicalizerDigest',
    ),
    redactionProfileVersion: requireValue(
      row.redactionProfileVersion,
      'redactionProfileVersion',
    ),
    outputLeakageProfileVersion: row.outputLeakageProfileVersion,
    outputLeakageProfileDigest: row.outputLeakageProfileDigest,
    replyTemplateCatalogueVersion: row.replyTemplateCatalogueVersion,
    replyTemplateCatalogueDigest: row.replyTemplateCatalogueDigest,
    // What the operation recorded, not what is in force now: an operation
    // claimed under another profile reads back as the profile it was claimed under.
    providerDeploymentProfileVersion: row.providerDeploymentProfileVersion,
    operationProfileVersion: row.operationProfileVersion,
    capabilityRuntimeProfileVersion:
      row.capabilityRuntimeProfileVersion ??
      // Pre-selection rows used the original single-operation mapping. Never
      // substitute the live deployment's selection during replay or settlement.
      AI_RUNTIME_CAPABILITIES_V1.find(
        (entry) =>
          entry.capability === identity.capability &&
          entry.operationProfileVersion === row.operationProfileVersion,
      )?.runtimeProfileVersion ??
      failCorrupt('operation has no recorded runtime'),
    aiSubjectHmacKeyVersion: row.subjectHmacKeyVersion,
    stopFence: {
      globalControlId: row.globalControlId,
      globalGeneration: row.globalControlGeneration,
      providerControlId: row.providerControlId,
      providerGeneration: row.providerControlGeneration,
      capabilityControlId: requireValue(row.capabilityControlId, 'capabilityControlId'),
      capabilityGeneration: requireValue(
        row.capabilityControlGeneration,
        'capabilityControlGeneration',
      ),
    },
  })
  if (parsed.isErr()) failCorrupt(parsed.error.message)
  return parsed.value
}

/** The hint identity an operation row holds: all three columns, or none. */
function parseVocabularyHints(row: OperationRow): VocabularyHintIdentity | null {
  const { vocabularyHintSetId: setId, vocabularyHintSetVersion: setVersion } = row
  const digest = row.vocabularyHintSetDigest
  if (setId === null && setVersion === null && digest === null) return null
  if (setId === null || setVersion === null || digest === null) {
    failCorrupt('vocabulary hint identity is partial')
  }
  if (setVersion !== REVIEW_VOCABULARY_HINTS_VERSION) {
    failCorrupt('vocabulary hint version is unknown')
  }
  return { setId, setVersion, digest }
}

export function sameHints(
  first: VocabularyHintIdentity | null | undefined,
  second: VocabularyHintIdentity | null | undefined,
): boolean {
  return (
    (first?.setId ?? null) === (second?.setId ?? null) &&
    (first?.setVersion ?? null) === (second?.setVersion ?? null) &&
    (first?.digest ?? null) === (second?.digest ?? null)
  )
}

/** The provider lineage an operation row holds: all four columns, or none. */
function parseProviderLineage(row: OperationRow): AiOperationProviderLineage | null {
  const {
    providerId,
    providerModel: model,
    providerRequestProfileVersion: requestProfileVersion,
    providerRequestProfileDigest: requestProfileDigest,
  } = row
  if (
    providerId === null &&
    model === null &&
    requestProfileVersion === null &&
    requestProfileDigest === null
  ) {
    return null
  }
  if (
    providerId === null ||
    model === null ||
    requestProfileVersion === null ||
    requestProfileDigest === null
  ) {
    failCorrupt('provider lineage is partial')
  }
  if (!(AI_PROVIDER_IDS as readonly string[]).includes(providerId)) {
    failCorrupt('provider is unknown')
  }
  return {
    providerId: providerId as AiProviderId,
    model,
    requestProfileVersion,
    requestProfileDigest,
  }
}

/** The normalizer an operation row holds: both columns, or none. */
function parseNormalization(row: OperationRow): AiOperationNormalizationLineage | null {
  const { normalizationProfileVersion: version, normalizationProfileDigest: digest } = row
  if (version === null && digest === null) return null
  if (version === null || digest === null) failCorrupt('normalization lineage is partial')
  return { version, digest }
}

export function sameLineage(
  first: AiOperationProviderLineage | null | undefined,
  second: AiOperationProviderLineage | null | undefined,
): boolean {
  return (
    (first?.providerId ?? null) === (second?.providerId ?? null) &&
    (first?.model ?? null) === (second?.model ?? null) &&
    (first?.requestProfileVersion ?? null) === (second?.requestProfileVersion ?? null) &&
    (first?.requestProfileDigest ?? null) === (second?.requestProfileDigest ?? null)
  )
}

export function sameNormalization(
  first: AiOperationNormalizationLineage | null | undefined,
  second: AiOperationNormalizationLineage | null | undefined,
): boolean {
  return (
    (first?.version ?? null) === (second?.version ?? null) &&
    (first?.digest ?? null) === (second?.digest ?? null)
  )
}

export function mapOperation(row: OperationRow): AiOperationRecord {
  const identity = parseIdentity(row)
  return {
    id: operationId(row.id),
    identity,
    binding: parseBinding(row, identity),
    vocabularyHints: parseVocabularyHints(row),
    providerLineage: parseProviderLineage(row),
    normalization: parseNormalization(row),
    idempotencyKey: row.idempotencyKey,
    requestFingerprint: row.requestFingerprint,
    sourceProvenance:
      row.sourceDigest === null && row.sourceByteCount === null
        ? null
        : {
            digest: requireValue(row.sourceDigest, 'sourceDigest'),
            byteCount: requireValue(row.sourceByteCount, 'sourceByteCount'),
          },
    state: parseState(row.state),
    executionAttempt: row.executionAttempt,
    executionPermitId: row.executionPermitId,
    nextAttemptAtEpochMillis: row.nextAttemptAt?.getTime() ?? null,
    failureCode: parseFailureCode(row.failureCode),
    createdAtEpochMillis: row.createdAt.getTime(),
    updatedAtEpochMillis: row.updatedAt.getTime(),
    expiresAtEpochMillis: row.expiresAt.getTime(),
  }
}

export function recoveryCandidate(
  operation: AiOperationRecord,
  persistedAnalysisStatus: string | null,
): AiOperationRecoveryCandidate {
  if (
    operation.state !== 'pending' &&
    operation.state !== 'executing' &&
    operation.state !== 'failed' &&
    operation.state !== 'succeeded_pending_delivery'
  ) {
    failCorrupt('recovery candidate has a settled state')
  }
  const analysis =
    operation.identity.command === 'analysis'
      ? operation.binding.capabilityFence.capability === 'review_analysis'
        ? {
            eventEnvelopeId: operation.identity.originEventId,
            organizationId: organizationId(operation.identity.organizationId),
            propertyId: propertyId(operation.identity.propertyId),
            reviewId: reviewId(operation.identity.reviewId),
            sourceEpoch: operation.identity.sourceEpoch,
            sourceRevision: operation.identity.sourceRevision,
            analysisSequence: operation.identity.analysisSequence,
            reviewAnalysisEpoch: operation.binding.capabilityFence.reviewAnalysisEpoch,
            propertyProfileVersion: operation.binding.propertyProfileVersion,
          }
        : failCorrupt('analysis recovery candidate has the wrong capability')
      : null
  const identity = {
    operationId: operation.id,
    attempt: operation.executionAttempt,
    createdAtEpochMillis: operation.createdAtEpochMillis,
    updatedAtEpochMillis: operation.updatedAtEpochMillis,
  }
  if (operation.state === 'succeeded_pending_delivery') {
    if (operation.failureCode !== null) {
      failCorrupt('completed analysis recovery candidate has a failure code')
    }
    if (analysis === null) {
      failCorrupt('completed delivery recovery candidate is not an analysis')
    }
    const resultStatus =
      persistedAnalysisStatus === null
        ? ('missing' as const)
        : persistedAnalysisStatus === 'ready' || persistedAnalysisStatus === 'unavailable'
          ? persistedAnalysisStatus
          : failCorrupt('completed analysis recovery candidate has an invalid result')
    return {
      organizationId: analysis.organizationId,
      ...identity,
      state: operation.state,
      failureCode: null,
      analysis: { ...analysis, resultStatus },
    }
  }
  return {
    organizationId: operation.identity.organizationId,
    ...identity,
    state: operation.state,
    failureCode: operation.failureCode,
    analysis,
  }
}
