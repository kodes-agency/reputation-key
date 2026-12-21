import { and, eq, inArray } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  aiExecutionControlHeads,
  aiOperations,
  aiPropertyProcessingProfiles,
  merchantAiEnablement,
} from '#/shared/db/schema'
import type { MerchantAiCapability } from '#/shared/domain/merchant-ai-capability'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import { AI_REDACTION_PROFILE_VERSION } from '#/shared/ai-redaction/ai-deterministic-redactor'
import { REPLY_INPUT_REDACTION_VERSION } from '#/shared/ai-redaction/reply-input-redaction'
import { AI_ROUTING_POLICY } from '#/shared/ai-operation/ai-operation-profiles'
import {
  isExecutionCompatibleWithConsent,
  runtimeCoversNotice,
  ACTIVE_AI_RUNTIME_POLICY,
  type AiRuntimePolicy,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * The operation columns `isCurrentAuthorizedEffect` reads, with the claim state
 * and command every caller checks beside it.
 */
export const authorizedEffectOperationColumns = {
  state: aiOperations.state,
  executionAttempt: aiOperations.executionAttempt,
  command: aiOperations.command,
  capability: aiOperations.capability,
  organizationId: aiOperations.organizationId,
  propertyId: aiOperations.propertyId,
  sourceEpoch: aiOperations.sourceEpoch,
  authorizationLineageId: aiOperations.authorizationLineageId,
  noticeVersion: aiOperations.noticeVersion,
  noticeDigest: aiOperations.noticeDigest,
  propertyProfileVersion: aiOperations.propertyProfileVersion,
  sourcePolicyId: aiOperations.sourcePolicyId,
  redactionProfileVersion: aiOperations.redactionProfileVersion,
  operationProfileVersion: aiOperations.operationProfileVersion,
  capabilityRuntimeProfileVersion: aiOperations.capabilityRuntimeProfileVersion,
  providerDeploymentProfileVersion: aiOperations.providerDeploymentProfileVersion,
  capabilityFences: aiOperations.capabilityFences,
  globalControlId: aiOperations.globalControlId,
  globalControlGeneration: aiOperations.globalControlGeneration,
  providerControlId: aiOperations.providerControlId,
  providerControlGeneration: aiOperations.providerControlGeneration,
  capabilityControlId: aiOperations.capabilityControlId,
  capabilityControlGeneration: aiOperations.capabilityControlGeneration,
} as const

type AuthorizedEffectOperation = Readonly<{
  organizationId: string
  propertyId: string
  sourceEpoch: number | null
  authorizationLineageId: string | null
  noticeVersion: string | null
  noticeDigest: string | null
  propertyProfileVersion: number | null
  sourcePolicyId: string | null
  redactionProfileVersion: string | null
  capabilityRuntimeProfileVersion: string | null
  operationProfileVersion: string
  providerDeploymentProfileVersion: string
  globalControlId: string
  globalControlGeneration: number
  providerControlId: string
  providerControlGeneration: number
  capabilityControlId: string
  capabilityControlGeneration: number
}>

type CompleteAuthorizedEffectOperation = AuthorizedEffectOperation &
  Readonly<{
    sourceEpoch: number
    authorizationLineageId: string
    noticeVersion: string
    noticeDigest: string
    propertyProfileVersion: number
    sourcePolicyId: string
    redactionProfileVersion: string
  }>

type Authorization = Pick<
  typeof merchantAiEnablement.$inferSelect,
  | 'state'
  | 'authorizationLineageId'
  | 'capabilities'
  | 'reviewAnalysisEpoch'
  | 'replyDraftingEpoch'
  | 'authorizedSourceEpoch'
  | 'noticeVersion'
  | 'noticeDigest'
  | 'sourcePolicyId'
  | 'redactionProfileFamily'
>

function hasCompleteAuthorizationBinding(
  operation: AuthorizedEffectOperation,
): operation is CompleteAuthorizedEffectOperation {
  return (
    operation.sourceEpoch !== null &&
    operation.authorizationLineageId !== null &&
    operation.noticeVersion !== null &&
    operation.noticeDigest !== null &&
    operation.propertyProfileVersion !== null &&
    operation.sourcePolicyId !== null &&
    operation.redactionProfileVersion !== null
  )
}

function matchesCapabilityEpochs(
  authorization: Authorization,
  capability: MerchantAiCapability,
  fence: Readonly<Record<string, unknown>>,
): boolean {
  if (capability === 'reply_drafting')
    return authorization.replyDraftingEpoch === fence.replyDraftingEpoch
  return authorization.reviewAnalysisEpoch === fence.reviewAnalysisEpoch
}

function authorizationCoversEffect(
  authorization: Authorization,
  operation: CompleteAuthorizedEffectOperation,
  capability: MerchantAiCapability,
  fence: Readonly<Record<string, unknown>>,
  policy: AiRuntimePolicy,
): boolean {
  const stage = operation.capabilityRuntimeProfileVersion === REPLY_DRAFTING_V3.runtime
  // The staged input pass adds local masks on top of the consented base family.
  // Both provider operations must be covered before either may run.
  if (
    stage &&
    (capability !== 'reply_drafting' ||
      operation.redactionProfileVersion !== REPLY_INPUT_REDACTION_VERSION ||
      !runtimeCoversNotice(
        capability,
        authorization,
        policy.runtimes,
        policy.compatibility,
      ))
  )
    return false
  return (
    authorization.state === 'enabled' &&
    authorization.authorizationLineageId === operation.authorizationLineageId &&
    authorization.capabilities.includes(capability) &&
    isExecutionCompatibleWithConsent(
      {
        capability,
        acknowledgedNotice: authorization,
        recordedNotice: operation,
        servedExecution: {
          runtimeProfileVersion: operation.capabilityRuntimeProfileVersion ?? '',
          operationProfileVersion: operation.operationProfileVersion,
          providerDeploymentProfileVersion: operation.providerDeploymentProfileVersion,
        },
      },
      policy.compatibility,
    ) &&
    authorization.authorizedSourceEpoch === operation.sourceEpoch &&
    authorization.sourcePolicyId === operation.sourcePolicyId &&
    authorization.redactionProfileFamily ===
      (stage ? AI_REDACTION_PROFILE_VERSION : operation.redactionProfileVersion) &&
    matchesCapabilityEpochs(authorization, capability, fence)
  )
}

export async function isCurrentAuthorizedEffect(
  tx: Transaction,
  input: Readonly<{
    capability: MerchantAiCapability
    operation: AuthorizedEffectOperation
    capabilityFence: Readonly<Record<string, unknown>>
    runtimePolicy?: AiRuntimePolicy
    stageCountry?: string
  }>,
): Promise<boolean> {
  const operation = input.operation
  if (!hasCompleteAuthorizationBinding(operation)) return false
  const [authorization] = await tx
    .select({
      state: merchantAiEnablement.state,
      authorizationLineageId: merchantAiEnablement.authorizationLineageId,
      capabilities: merchantAiEnablement.capabilities,
      reviewAnalysisEpoch: merchantAiEnablement.reviewAnalysisEpoch,
      replyDraftingEpoch: merchantAiEnablement.replyDraftingEpoch,
      authorizedSourceEpoch: merchantAiEnablement.authorizedSourceEpoch,
      noticeVersion: merchantAiEnablement.noticeVersion,
      noticeDigest: merchantAiEnablement.noticeDigest,
      sourcePolicyId: merchantAiEnablement.sourcePolicyId,
      redactionProfileFamily: merchantAiEnablement.redactionProfileFamily,
    })
    .from(merchantAiEnablement)
    .where(
      and(
        eq(merchantAiEnablement.organizationId, operation.organizationId),
        eq(merchantAiEnablement.propertyId, operation.propertyId),
      ),
    )
    .limit(1)
    .for('share')
  if (
    !authorization ||
    !authorizationCoversEffect(
      authorization,
      operation,
      input.capability,
      input.capabilityFence,
      input.runtimePolicy ?? ACTIVE_AI_RUNTIME_POLICY,
    )
  )
    return false

  const [profile] = await tx
    .select({
      lifecycleState: aiPropertyProcessingProfiles.lifecycleState,
      processingRegion: aiPropertyProcessingProfiles.processingRegion,
      deployment: aiPropertyProcessingProfiles.providerDeploymentProfileVersion,
      routingPolicyVersion: aiPropertyProcessingProfiles.routingPolicyVersion,
      countryCode: aiPropertyProcessingProfiles.countryCode,
      sourceEpoch: aiPropertyProcessingProfiles.sourceEpoch,
      profileVersion: aiPropertyProcessingProfiles.profileVersion,
    })
    .from(aiPropertyProcessingProfiles)
    .where(
      and(
        eq(aiPropertyProcessingProfiles.organizationId, operation.organizationId),
        eq(aiPropertyProcessingProfiles.propertyId, operation.propertyId),
      ),
    )
    .limit(1)
    .for('share')
  if (
    !profile ||
    profile.lifecycleState !== 'active' ||
    (operation.capabilityRuntimeProfileVersion === REPLY_DRAFTING_V3.runtime &&
      (profile.processingRegion !== 'global' ||
        profile.deployment !== operation.providerDeploymentProfileVersion ||
        profile.countryCode !== input.stageCountry ||
        profile.routingPolicyVersion !== AI_ROUTING_POLICY.version)) ||
    profile.sourceEpoch !== operation.sourceEpoch ||
    profile.profileVersion !== operation.propertyProfileVersion
  ) {
    return false
  }

  const providerScope = `provider:${operation.providerDeploymentProfileVersion}`
  const controls = await tx
    .select({
      scopeKey: aiExecutionControlHeads.scopeKey,
      controlId: aiExecutionControlHeads.controlId,
      generation: aiExecutionControlHeads.generation,
      executionState: aiExecutionControlHeads.executionState,
      admissionState: aiExecutionControlHeads.admissionState,
    })
    .from(aiExecutionControlHeads)
    .where(
      inArray(aiExecutionControlHeads.scopeKey, [
        'global',
        providerScope,
        `capability:${input.capability}`,
      ]),
    )
    // A v3 acceptance, Shorter request or publication check already owns
    // the Review. A stop owns the controls first and can still need that
    // Review to drain its drafts. Roll back instead of waiting or treating
    // unresolved contention as a verified loss of authority.
    .for(
      'share',
      operation.capabilityRuntimeProfileVersion === REPLY_DRAFTING_V3.runtime
        ? { noWait: true }
        : {},
    )
  if (controls.length !== 3) return false
  const byScope = new Map(controls.map((control) => [control.scopeKey, control]))
  const matches = (scopeKey: string, controlId: string, generation: number): boolean => {
    const control = byScope.get(scopeKey)
    return (
      control?.controlId === controlId &&
      control.generation === generation &&
      control.executionState === 'enabled' &&
      control.admissionState === 'accepting'
    )
  }
  return (
    matches('global', operation.globalControlId, operation.globalControlGeneration) &&
    matches(
      providerScope,
      operation.providerControlId,
      operation.providerControlGeneration,
    ) &&
    matches(
      `capability:${input.capability}`,
      operation.capabilityControlId,
      operation.capabilityControlGeneration,
    )
  )
}
