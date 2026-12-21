import { materiallyChangedMerchantAiCapabilities } from './merchant-ai-notice-change'
import { digestOf } from '../ai-operation/ai-digest'
import { z } from 'zod/v4'
import { REPLY_DRAFTING_V3, type ReplyStage } from '../domain/reply-drafting-v3'
import {
  MERCHANT_AI_NOTICES_IN_FORCE,
  canonicalizeRfc8785,
  isMerchantAiNoticeInForce,
  type MerchantAiNoticeReference,
} from '../merchant-ai-notice-contract'
import { REVIEW_ANALYSIS_V3_VERSIONS } from '../analysis/review-analysis-v3'
import {
  CURRENT_MERCHANT_AI_CAPABILITIES,
  type CapabilityRuntimeProfileVersions,
  type MerchantAiCapability,
} from '../domain/merchant-ai-capability'

// Execution selection, independent of the deployment recorded as consent evidence.
const SERVED_PROVIDER_DEPLOYMENT_PROFILE = REVIEW_ANALYSIS_V3_VERSIONS.providerDeployment

const noticeInForceSchema = z
  .object({
    noticeVersion: z.string().min(1).max(100),
    noticeDigest: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict()

const runtimeEntrySchema = z
  .object({
    capability: z.enum(CURRENT_MERCHANT_AI_CAPABILITIES),
    runtimeProfileVersion: z.enum([
      'review-analysis-runtime-v2',
      'reply-drafting-runtime-v1',
      'reply-drafting-runtime-v2',
    ]),
    purpose: z.enum(['ai.analyze', 'ai.generate_reply']),
    sourceRoute: z.enum(['review-analysis', 'reply-suggestion']),
    gatewayPath: z.enum(['/v1/review-analysis', '/v1/reply-suggestion']),
    gatewayProfileVersion: z.enum([
      'review-analysis-gateway-v2',
      'reply-suggestion-gateway-v1',
      'reply-suggestion-gateway-v2',
    ]),
    caller: z.enum(['web', 'worker']),
    operationProfileVersion: z.enum([
      'review-analysis-v3',
      'reply-suggestion-v1',
      'reply-suggestion-v2',
    ]),
    providerDeploymentProfileVersion: z.enum([
      SERVED_PROVIDER_DEPLOYMENT_PROFILE,
      'private-beta-global-v3',
    ]),
    // The notices whose consent admits this capability: the served one first,
    // then each earlier one it keeps in force (merchant-ai-notice-contract.ts).
    noticesInForce: z.array(noticeInForceSchema).min(1),
  })
  .strict()

export type AiRuntimeCapabilityV1 = Readonly<
  Omit<z.infer<typeof runtimeEntrySchema>, 'noticesInForce'> & {
    noticesInForce: ReadonlyArray<MerchantAiNoticeReference>
  }
>

/** Registered profiles; only an explicit serving selection authorizes execution. */
export const AI_RUNTIME_CAPABILITY_CATALOGUE = Object.freeze([
  Object.freeze({
    capability: 'review_analysis',
    runtimeProfileVersion: REVIEW_ANALYSIS_V3_VERSIONS.capabilityRuntime,
    purpose: 'ai.analyze',
    sourceRoute: 'review-analysis',
    gatewayPath: '/v1/review-analysis',
    gatewayProfileVersion: REVIEW_ANALYSIS_V3_VERSIONS.gatewayProfile,
    caller: 'worker',
    operationProfileVersion: REVIEW_ANALYSIS_V3_VERSIONS.analysisOperation,
    providerDeploymentProfileVersion: SERVED_PROVIDER_DEPLOYMENT_PROFILE,
    noticesInForce: MERCHANT_AI_NOTICES_IN_FORCE.review_analysis,
    served: true,
  }),
  Object.freeze({
    capability: 'reply_drafting',
    runtimeProfileVersion: 'reply-drafting-runtime-v1',
    purpose: 'ai.generate_reply',
    sourceRoute: 'reply-suggestion',
    gatewayPath: '/v1/reply-suggestion',
    gatewayProfileVersion: 'reply-suggestion-gateway-v1',
    caller: 'web',
    operationProfileVersion: 'reply-suggestion-v1',
    providerDeploymentProfileVersion: SERVED_PROVIDER_DEPLOYMENT_PROFILE,
    noticesInForce: MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting,
    served: false,
  }),
  Object.freeze({
    capability: 'reply_drafting',
    runtimeProfileVersion: 'reply-drafting-runtime-v2',
    purpose: 'ai.generate_reply',
    sourceRoute: 'reply-suggestion',
    gatewayPath: '/v1/reply-suggestion',
    gatewayProfileVersion: 'reply-suggestion-gateway-v2',
    caller: 'web',
    operationProfileVersion: 'reply-suggestion-v2',
    providerDeploymentProfileVersion: 'private-beta-global-v3',
    noticesInForce: MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting,
    served: true,
  }),
] as const)

// The v1 snapshot keeps its two operations even after their serving flags retire.
const EXPECTED_RUNTIME_CAPABILITIES = AI_RUNTIME_CAPABILITY_CATALOGUE.filter(
  (entry) =>
    entry.operationProfileVersion === 'review-analysis-v3' ||
    entry.operationProfileVersion === 'reply-suggestion-v2',
).map(({ served: _served, ...entry }) => entry)

function failContract(message: string): never {
  throw new TypeError(`Invalid AI runtime capability catalogue: ${message}`)
}

export function parseAiRuntimeCapabilitiesV1(
  value: unknown,
): ReadonlyArray<AiRuntimeCapabilityV1> {
  const parsed = z
    .array(runtimeEntrySchema)
    .length(EXPECTED_RUNTIME_CAPABILITIES.length)
    .parse(value)
  const seen = new Set<string>()
  for (let index = 0; index < EXPECTED_RUNTIME_CAPABILITIES.length; index += 1) {
    const actual = parsed[index]
    const expected = EXPECTED_RUNTIME_CAPABILITIES[index]
    if (seen.has(actual.capability)) failContract(`duplicate ${actual.capability}`)
    seen.add(actual.capability)
    if (canonicalizeRfc8785(actual) !== canonicalizeRfc8785(expected)) {
      failContract(`entry ${index} is missing, reordered, or cross-wired`)
    }
  }
  return Object.freeze(
    parsed.map((entry) =>
      Object.freeze({
        ...entry,
        noticesInForce: Object.freeze(
          entry.noticesInForce.map((notice) => Object.freeze(notice)),
        ),
      }),
    ),
  )
}

export const AI_RUNTIME_CAPABILITIES_V1 = parseAiRuntimeCapabilitiesV1(
  EXPECTED_RUNTIME_CAPABILITIES,
)

export const AI_RUNTIME_CAPABILITIES_V1_DIGEST = digestOf(
  'ai-runtime-capabilities-v1\0',
  AI_RUNTIME_CAPABILITIES_V1,
)

/** Registration records the operation contract. It confers no notice coverage. */
const registeredReply = {
  capability: 'reply_drafting',
  runtimeProfileVersion: REPLY_DRAFTING_V3.runtime,
  caller: 'web',
  purpose: 'ai.generate_reply',
  sourceRoute: 'reply-suggestion',
  gatewayPath: '/v1/reply-suggestion',
  gatewayProfileVersion: REPLY_DRAFTING_V3.gateway,
  providerDeploymentProfileVersion: REPLY_DRAFTING_V3.deployment,
  noticesInForce: Object.freeze([]),
} as const

export const AI_REGISTERED_REPLY_RUNTIME = Object.freeze({
  capability: registeredReply.capability,
  runtimeProfileVersion: registeredReply.runtimeProfileVersion,
  purpose: registeredReply.purpose,
  bindings: Object.freeze(
    [REPLY_DRAFTING_V3.classifier, REPLY_DRAFTING_V3.writer].map(({ operation }) =>
      Object.freeze({ ...registeredReply, operationProfileVersion: operation }),
    ),
  ),
})

export type AiRuntimeBinding =
  | AiRuntimeCapabilityV1
  | (typeof AI_REGISTERED_REPLY_RUNTIME.bindings)[number]
export type AiRuntimeSelection = readonly Readonly<{
  capability: AiRuntimeBinding['capability']
  purpose: AiRuntimeBinding['purpose']
  runtimeProfileVersion: AiRuntimeBinding['runtimeProfileVersion']
  bindings: readonly AiRuntimeBinding[]
}>[]

const current = AI_RUNTIME_CAPABILITY_CATALOGUE.filter((entry) => entry.served).map(
  ({ served: _served, ...entry }) =>
    Object.freeze({
      capability: entry.capability,
      purpose: entry.purpose,
      runtimeProfileVersion: entry.runtimeProfileVersion,
      bindings: Object.freeze([Object.freeze(entry)]),
    }),
)

const selections = [
  Object.freeze(current),
  Object.freeze([
    ...current.filter((entry) => entry.capability !== 'reply_drafting'),
    AI_REGISTERED_REPLY_RUNTIME,
  ]),
] as const

/** Match the entire ordered declaration, then return only our own immutable records. */
export function parseAiRuntimeSelection(value: unknown): AiRuntimeSelection {
  const actual = canonicalizeRfc8785(value)
  for (const candidate of selections) {
    if (canonicalizeRfc8785(candidate) === actual) return candidate
  }
  return failContract('missing, duplicate, retired or cross-wired runtime binding')
}

export const AI_ACTIVE_RUNTIMES = parseAiRuntimeSelection(current)
export const AI_ACTIVE_RUNTIMES_DIGEST = digestOf(
  'ai-runtime-capabilities-v2\0',
  AI_ACTIVE_RUNTIMES,
)

export function runtimeBindingFor(
  capability: MerchantAiCapability,
  stage?: ReplyStage,
  runtimes: AiRuntimeSelection = AI_ACTIVE_RUNTIMES,
): AiRuntimeBinding | null {
  if (!selections.some((selection) => selection === runtimes)) return null
  const [runtime, ...duplicates] = runtimes.filter(
    (item) => item.capability === capability,
  )
  if (!runtime || duplicates.length) return null
  if (runtime.runtimeProfileVersion !== REPLY_DRAFTING_V3.runtime)
    return stage === undefined && runtime.bindings.length === 1
      ? runtime.bindings[0]!
      : null
  if (stage !== 'classify' && stage !== 'write' && stage !== 'repair') return null
  const expected =
    stage === 'classify' ? REPLY_DRAFTING_V3.classifier : REPLY_DRAFTING_V3.writer
  return (
    runtime.bindings.find(
      (binding) => binding.operationProfileVersion === expected.operation,
    ) ?? null
  )
}

const CAPABILITY_SET = new Set<string>(CURRENT_MERCHANT_AI_CAPABILITIES)

export function resolveAiRuntimeCapabilitySet(
  requestedCapabilities: ReadonlyArray<MerchantAiCapability>,
): CapabilityRuntimeProfileVersions {
  if (requestedCapabilities.length === 0) {
    failContract('at least one capability is required')
  }
  const requested = new Set<string>()
  for (const capability of requestedCapabilities) {
    if (
      !CAPABILITY_SET.has(capability) ||
      !AI_ACTIVE_RUNTIMES.some((entry) => entry.capability === capability)
    )
      failContract(`unavailable capability ${capability}`)
    if (requested.has(capability)) failContract(`duplicate capability ${capability}`)
    requested.add(capability)
  }

  const mapping: Partial<Record<MerchantAiCapability, string>> = {}
  for (const entry of AI_ACTIVE_RUNTIMES) {
    if (requested.has(entry.capability)) {
      mapping[entry.capability] = entry.runtimeProfileVersion
    }
  }
  return Object.freeze(mapping)
}

export function getAiRuntimeCapability(
  capability: MerchantAiCapability,
): AiRuntimeCapabilityV1 {
  const entry = runtimeBindingFor(capability)
  if (!entry || entry.runtimeProfileVersion === REPLY_DRAFTING_V3.runtime)
    failContract(`unknown capability ${capability}`)
  return entry
}

/**
 * Whether consent recorded under `notice` admits `entry`'s capability: the
 * notice, by version and its own digest, is one the catalogue holds in force.
 * The use cases ask it before claiming work and the gateway's request check
 * asks it again, so the two cannot disagree.
 */
export function isAiRuntimeNoticeInForce(
  entry: Pick<AiRuntimeCapabilityV1, 'capability' | 'noticesInForce'>,
  notice: MerchantAiNoticeReference,
): boolean {
  return isMerchantAiNoticeInForce(notice, entry.capability, entry.noticesInForce)
}

export type AiConsentExecution = Readonly<{
  runtimeProfileVersion: string
  operationProfileVersion: string
  providerDeploymentProfileVersion: string
}>

export type AiConsentCompatibility = AiConsentExecution &
  Readonly<{
    capability: MerchantAiCapability
    noticesInForce: ReadonlyArray<MerchantAiNoticeReference>
  }>

/** Compatibility is registered independently of serving; gateway serving remains exact. */
const AI_CONSENT_COMPATIBILITY: ReadonlyArray<AiConsentCompatibility> = Object.freeze([
  ...AI_RUNTIME_CAPABILITY_CATALOGUE.filter((entry) => !entry.served),
  ...AI_ACTIVE_RUNTIMES.flatMap((runtime) => runtime.bindings),
])

/** A server dependency shared by the request reader, gateway and admission authority. */
export type AiRuntimePolicy = Readonly<{
  runtimes: AiRuntimeSelection
  compatibility: readonly AiConsentCompatibility[]
}>
export const ACTIVE_AI_RUNTIME_POLICY: AiRuntimePolicy = Object.freeze({
  runtimes: AI_ACTIVE_RUNTIMES,
  compatibility: AI_CONSENT_COMPATIBILITY,
})

export type AiRuntimePolicySource =
  | AiRuntimePolicy
  | ((scope: Readonly<{ organizationId: string; propertyId: string }>) => AiRuntimePolicy)

/** Resolve again for each operation. A gateway serves more than one tenant. */
export function policyForExecution(
  source: AiRuntimePolicySource | undefined,
  scope: Readonly<{ organizationId: string; propertyId: string }>,
): AiRuntimePolicy {
  return typeof source === 'function'
    ? source(scope)
    : (source ?? ACTIVE_AI_RUNTIME_POLICY)
}

export function isServedAiExecution(
  binding: MerchantAiNoticeReference &
    Readonly<{
      capabilityFence: Readonly<{ capability: MerchantAiCapability }>
      capabilityRuntimeProfileVersion: string
      providerDeploymentProfileVersion: string
      operationProfileVersion: string
      replyDraftingV3?: Readonly<{ stage: ReplyStage }>
    }>,
  policy: AiRuntimePolicy = ACTIVE_AI_RUNTIME_POLICY,
): boolean {
  const capability = binding.capabilityFence.capability
  const served = runtimeBindingFor(
    capability,
    binding.replyDraftingV3?.stage,
    policy.runtimes,
  )
  return (
    !!served &&
    binding.capabilityRuntimeProfileVersion === served.runtimeProfileVersion &&
    binding.providerDeploymentProfileVersion ===
      served.providerDeploymentProfileVersion &&
    binding.operationProfileVersion === served.operationProfileVersion &&
    runtimeCoversNotice(capability, binding, policy.runtimes, policy.compatibility)
  )
}

/** Both bindings must be covered by the same acknowledged notice before either may run. */
export function runtimeCoversNotice(
  capability: MerchantAiCapability,
  acknowledgedNotice: MerchantAiNoticeReference,
  runtimes: AiRuntimeSelection = AI_ACTIVE_RUNTIMES,
  catalogue: readonly AiConsentCompatibility[] = AI_CONSENT_COMPATIBILITY,
): boolean {
  if (!selections.some((selection) => selection === runtimes)) return false
  const [runtime, ...duplicates] = runtimes.filter(
    (entry) => entry.capability === capability,
  )
  if (!runtime || duplicates.length || !runtime.bindings.length) return false
  return runtime.bindings.every((servedExecution) =>
    isExecutionCompatibleWithConsent(
      { capability, acknowledgedNotice, servedExecution },
      catalogue,
    ),
  )
}

/**
 * Consent follows the notice. Recorded runtime/deployment evidence is deliberately
 * absent: only an in-force version/digest and an explicitly listed execution pair
 * authorize work. The optional catalogue is a pure seam for contract regressions.
 */
export function isExecutionCompatibleWithConsent(
  input: Readonly<{
    capability: MerchantAiCapability
    acknowledgedNotice: MerchantAiNoticeReference
    servedExecution: AiConsentExecution
    /** Original operation notice, when settling provider work. */
    recordedNotice?: MerchantAiNoticeReference
  }>,
  catalogue: ReadonlyArray<AiConsentCompatibility> = AI_CONSENT_COMPATIBILITY,
): boolean {
  const { capability, acknowledgedNotice, servedExecution } = input
  const [match, ...duplicates] = catalogue.filter(
    (entry) =>
      entry.capability === capability &&
      entry.runtimeProfileVersion === servedExecution.runtimeProfileVersion &&
      entry.operationProfileVersion === servedExecution.operationProfileVersion &&
      entry.providerDeploymentProfileVersion ===
        servedExecution.providerDeploymentProfileVersion,
  )
  return (
    isMerchantAiNoticeInForce(acknowledgedNotice, capability) &&
    (!input.recordedNotice ||
      !materiallyChangedMerchantAiCapabilities(
        input.recordedNotice,
        acknowledgedNotice,
      ).includes(capability)) &&
    match !== undefined &&
    duplicates.length === 0 &&
    isAiRuntimeNoticeInForce(match, acknowledgedNotice)
  )
}
