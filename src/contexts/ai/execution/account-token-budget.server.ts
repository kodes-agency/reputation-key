import { REPLY_DRAFTING_V3 as draft } from '#/shared/domain/reply-drafting-v3'
import { REPLY_STREAM_DEPLOYMENT } from '#/shared/ai-provider-profile/ai-openai-stream-profile'
import type { BindPreparedCapacity } from '#/shared/ai-provider-control/contracts'
import { replyDynamicDeveloperBytes } from '#/shared/reply/request'
import {
  AI_OPERATION_PROFILES,
  type AiOperationProfile,
} from '#/shared/ai-operation/ai-operation-profiles'
import {
  AI_ADMISSION_RATE_PER_MINUTE,
  AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE,
  AI_LEGACY_ADMISSION_PROFILE_VERSIONS,
  aiAdmissionTrialPolicyProblems,
  type AiAdmissionTrialOperation,
  type AiAdmissionTrialPolicy,
} from '../domain/admission-lanes'

// Account token capacity: what one admitted provider call may count against the
// provider account's per-minute token limit, resolved on the server from the
// registered operation profile. A browser estimate is never an input, and cached
// tokens are never deducted: the weight is a ceiling, as the spend reservation is.

type TokenWeightLimits = Pick<
  AiOperationProfile,
  | 'profileVersion'
  | 'staticTokenBearingBytes'
  | 'providerPayloadByteLimit'
  | 'maxOutputTokens'
>

/** Looks up a registered operation profile under one provider deployment. */
export type AiOperationProfileLookup = (
  operationProfileVersion: string,
  providerDeploymentProfileVersion: string,
) => AiOperationProfile | undefined

/**
 * The upper weight of one call: every static request byte and every payload
 * byte the profile allows, each read as an uncached input token (the same
 * ceiling `maximumCostMicrosWith` prices), plus the whole output budget. An
 * approved weight replaces it only when higher, for a provider whose accounting
 * is more conservative than this bound.
 */
export function aiOperationTokenWeight(
  limits: TokenWeightLimits,
  approvedWeightTokens?: number,
): number {
  const parts = [
    limits.staticTokenBearingBytes,
    replyDynamicDeveloperBytes(limits.profileVersion),
    limits.providerPayloadByteLimit,
    limits.maxOutputTokens,
  ]
  if (parts.some((part) => !Number.isSafeInteger(part) || part < 0)) {
    throw new RangeError('AI token weight limits must be nonnegative safe integers')
  }
  if (
    approvedWeightTokens !== undefined &&
    (!Number.isSafeInteger(approvedWeightTokens) || approvedWeightTokens < 0)
  ) {
    throw new RangeError('An approved AI token weight must be a nonnegative safe integer')
  }
  const derived = parts.reduce((sum, part) => sum + part, 0)
  if (!Number.isSafeInteger(derived)) {
    throw new RangeError('AI token weight exceeds the safe integer range')
  }
  return Math.max(derived, approvedWeightTokens ?? 0)
}

/** Only a profile registered for this deployment can supply a token ceiling. */
export const registeredAiOperationProfile: AiOperationProfileLookup = (
  operationProfileVersion,
  providerDeploymentProfileVersion,
) =>
  AI_OPERATION_PROFILES.find(
    (profile) =>
      profile.profileVersion === operationProfileVersion &&
      profile.providerDeploymentProfileVersion === providerDeploymentProfileVersion,
  )

type PreparedTokenEvidence = Pick<
  Parameters<BindPreparedCapacity>[0],
  | 'operationProfileVersion'
  | 'providerDeploymentProfileVersion'
  | 'providerId'
  | 'providerPayloadByteCount'
>

/** Reprice only the measured payload of the operation already admitted.
 * The caller separately verifies issuance, lease and execution identity. */
export function preparedAiOperationTokenWeight(
  operation: AiAdmissionTrialOperation,
  evidence: PreparedTokenEvidence,
): number | undefined {
  const {
    operationProfileVersion,
    providerDeploymentProfileVersion,
    approvedWeightTokens,
  } = operation
  if (
    evidence.operationProfileVersion !== operationProfileVersion ||
    evidence.providerDeploymentProfileVersion !== providerDeploymentProfileVersion ||
    evidence.providerId !== 'openai'
  )
    return undefined
  const profile = registeredAiOperationProfile(
    operationProfileVersion,
    providerDeploymentProfileVersion,
  )
  const bytes = evidence.providerPayloadByteCount
  if (
    !profile ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    bytes > profile.providerPayloadByteLimit ||
    aiOperationTokenWeight(profile, approvedWeightTokens) !== operation.weightTokens
  )
    return undefined
  return aiOperationTokenWeight(
    { ...profile, providerPayloadByteLimit: bytes },
    approvedWeightTokens,
  )
}

export type AiTrialOperationApproval = Omit<AiAdmissionTrialOperation, 'weightTokens'>

/** What the owner approves; weights are resolved from the registry, not supplied. */
export type AiTrialPolicyApproval = Readonly<
  Omit<AiAdmissionTrialPolicy, 'operations' | 'unprofiledWeightTokens'> & {
    operations: ReadonlyArray<AiTrialOperationApproval>
  }
>

/** One property on the existing six-call limit. All senders use the same
 * account ledger. The two-pair reserve is a subset of the usable share. */
export function privateReplyCapacity(): AiTrialPolicyApproval {
  const [analysis, legacy] = AI_LEGACY_ADMISSION_PROFILE_VERSIONS
  const deployment = draft.deployment
  const operations: readonly AiTrialOperationApproval[] = [
    {
      operationProfileVersion: draft.classifier.operation,
      providerDeploymentProfileVersion: deployment,
      role: 'classifier',
      firstWriterOperationProfileVersion: draft.writer.operation,
    },
    {
      operationProfileVersion: draft.writer.operation,
      providerDeploymentProfileVersion: deployment,
      role: 'writer',
    },
    {
      operationProfileVersion: analysis,
      providerDeploymentProfileVersion: deployment,
      role: 'legacy',
    },
    {
      operationProfileVersion: legacy,
      providerDeploymentProfileVersion: REPLY_STREAM_DEPLOYMENT.profileVersion,
      role: 'legacy',
    },
  ]
  const pair = operations
    .filter((op) => op.role !== 'legacy')
    .reduce(
      (total, op) =>
        total + resolvedOperation(op, registeredAiOperationProfile).weightTokens,
      0,
    )
  const outside = 800_000
  return Object.freeze({
    policyVersion: 'reply-one-property-v1',
    propertyInteractiveCallsPerMinute: AI_ADMISSION_RATE_PER_MINUTE.property.interactive,
    propertyInteractiveActionsPerMinute:
      AI_ADMISSION_RATE_PER_MINUTE.property.interactive,
    account: Object.freeze({
      quotaKey: 'openai-main',
      usableTokensPerMinute: AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE.tokens - outside,
      reservedOutsideTokensPerMinute: outside,
      interactiveReserveTokens: pair * 2,
    }),
    operations: Object.freeze(operations),
    untrackedDispatchAllowanceMillis: 150_000,
    maxDispatchAllowanceMillis: 70_000,
    cleanupLimit: 512,
  })
}

function resolvedOperation(
  approval: AiTrialOperationApproval,
  lookup: AiOperationProfileLookup,
): AiAdmissionTrialOperation {
  const profile = lookup(
    approval.operationProfileVersion,
    approval.providerDeploymentProfileVersion,
  )
  if (profile === undefined) {
    throw new Error(
      `AI trial operation ${approval.operationProfileVersion} is not registered under ${approval.providerDeploymentProfileVersion}`,
    )
  }
  return Object.freeze({
    operationProfileVersion: approval.operationProfileVersion,
    providerDeploymentProfileVersion: approval.providerDeploymentProfileVersion,
    role: approval.role,
    weightTokens: aiOperationTokenWeight(profile, approval.approvedWeightTokens),
    ...(approval.approvedWeightTokens === undefined
      ? {}
      : { approvedWeightTokens: approval.approvedWeightTokens }),
    ...(approval.firstWriterOperationProfileVersion === undefined
      ? {}
      : {
          firstWriterOperationProfileVersion: approval.firstWriterOperationProfileVersion,
        }),
  })
}

/**
 * Resolve an approved trial policy into the one the admission adapter accepts:
 * every operation's weight from its registered profile, and the weight of a
 * caller that names no operation as the heaviest legacy weight. Throws on an
 * unregistered operation or an incoherent policy, so a bad approval can never
 * reach Redis.
 */
export function buildAiAdmissionTrialPolicy(
  approval: AiTrialPolicyApproval,
  lookup: AiOperationProfileLookup = registeredAiOperationProfile,
): AiAdmissionTrialPolicy {
  const operations = Object.freeze(
    approval.operations.map((operation) => resolvedOperation(operation, lookup)),
  )
  const legacyWeights = operations
    .filter((operation) =>
      (AI_LEGACY_ADMISSION_PROFILE_VERSIONS as readonly string[]).includes(
        operation.operationProfileVersion,
      ),
    )
    .map((operation) => operation.weightTokens)
  const policy: AiAdmissionTrialPolicy = Object.freeze({
    policyVersion: approval.policyVersion,
    propertyInteractiveCallsPerMinute: approval.propertyInteractiveCallsPerMinute,
    propertyInteractiveActionsPerMinute: approval.propertyInteractiveActionsPerMinute,
    account: Object.freeze({ ...approval.account }),
    operations,
    unprofiledWeightTokens: Math.max(1, ...legacyWeights),
    untrackedDispatchAllowanceMillis: approval.untrackedDispatchAllowanceMillis,
    maxDispatchAllowanceMillis: approval.maxDispatchAllowanceMillis,
    cleanupLimit: approval.cleanupLimit,
  })
  const problems = aiAdmissionTrialPolicyProblems(policy)
  if (problems.length > 0) {
    throw new Error(`AI admission trial policy is incoherent: ${problems.join('; ')}`)
  }
  return policy
}
