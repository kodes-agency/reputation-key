import { REPLY_PREVIEW_TIMING } from './reply-preview-timing'

/** One use, two ordered provider bindings. A repair reuses the writer. */
export const REPLY_DRAFTING_V3 = Object.freeze({
  runtime: 'reply-drafting-runtime-v3',
  deployment: 'private-beta-global-v2',
  gateway: 'reply-suggestion-gateway-v3',
  requestMillis: REPLY_PREVIEW_TIMING.requestMillis,
  settlementMillis: 5_000,
  waitMillis: REPLY_PREVIEW_TIMING.waitMillis,
  sourceBytes: 16_384,
  payloadBytes: 57_344,
  preparedBytes: 131_072,
  responseBytes: 131_072,
  dynamicDeveloperBytes: 2_048,
  classifier: Object.freeze({
    operation: 'reply-scenario-v1',
    prompt: 'reply-scenario-prompt-v1.4',
    indexBytes: 1_536,
    schema: 'reply_scenario_v1',
    timeoutMillis: 10_000,
    requiredMillis: 40_000,
    outputTokens: 2_048,
  }),
  writer: Object.freeze({
    operation: 'reply-suggestion-v3',
    prompt: 'reply-suggestion-prompt-v3.16',
    schema: 'reply_body_v3',
    timeoutMillis: 18_000,
    requiredMillis: 23_000,
    outputTokens: 4_096,
  }),
} as const)

export type ReplyStageSettlement =
  | 'released'
  | 'ambiguous'
  | 'known_success'
  | 'known_output_invalid'
  | 'known_other'
export type ReplyStage = 'classify' | 'write' | 'repair'
export type ReplyStageProfile = (typeof REPLY_DRAFTING_V3)['classifier' | 'writer']
export type ReplyStageOperation = ReplyStageProfile['operation']

/** Each clock is an absolute end. The network timeout is a separate, smaller allowance. */
export function replyStageFits(
  operation: string,
  now: number,
  deadline: number,
  sourceEnd: number,
  permitEnd: number,
): boolean {
  const profile = replyStageProfile(operation)
  return (
    profile !== null &&
    [now, deadline, sourceEnd, permitEnd].every(Number.isSafeInteger) &&
    now >= 0 &&
    deadline - now <= REPLY_DRAFTING_V3.requestMillis &&
    Math.min(deadline, sourceEnd, permitEnd) - now >= profile.requiredMillis
  )
}

export function replyStageProfile(operation: string): ReplyStageProfile | null {
  if (operation === REPLY_DRAFTING_V3.classifier.operation)
    return REPLY_DRAFTING_V3.classifier
  if (operation === REPLY_DRAFTING_V3.writer.operation) return REPLY_DRAFTING_V3.writer
  return null
}

export const REPLY_REPAIR_FAULTS = [
  'max_words',
  'min_words',
  'greeting',
  'sign_off',
  'singular_voice',
  'misdirected_thanks',
  'claim_as_fact',
] as const
export type ReplyRepairFault = (typeof REPLY_REPAIR_FAULTS)[number]

/** The only accepted order is the same one used by lint and the database. */
export function orderedReplyRepairFaults(faults: readonly ReplyRepairFault[]): boolean {
  const expected = REPLY_REPAIR_FAULTS.filter((code) => faults.includes(code))
  return (
    expected.length > 0 &&
    expected.length === faults.length &&
    expected.every((code, i) => faults[i] === code)
  )
}

/** The live decision and all guest text deliberately have no durable representation. */
export type ReplyDraftingV3Binding = Readonly<{
  requestKey: string
  intentDigest: string
  replyInputVersion: string
  decisionId: string
  deadlineEpochMillis: number
  stage: ReplyStage
  classifierOperationId: string | null
  repairParentOperationId: string | null
  styleDigest: string | null
  repairFaults: readonly ReplyRepairFault[]
}>

const STAGE_FIELDS = [
  'requestKey',
  'intentDigest',
  'replyInputVersion',
  'decisionId',
  'deadlineEpochMillis',
  'stage',
  'classifierOperationId',
  'repairParentOperationId',
  'styleDigest',
  'repairFaults',
] as const satisfies readonly (keyof ReplyDraftingV3Binding)[]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const DIGEST = /^[0-9a-f]{64}$/

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value)
const digest = (value: unknown): value is string =>
  typeof value === 'string' && DIGEST.test(value)

function validStageIds(value: Record<string, unknown>): boolean {
  return (
    uuid(value.requestKey) &&
    digest(value.intentDigest) &&
    uuid(value.replyInputVersion) &&
    uuid(value.decisionId)
  )
}

export function isReplyDraftingV3Binding(raw: unknown): raw is ReplyDraftingV3Binding {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false
  const value = raw as Record<string, unknown>
  if (
    Object.keys(value).length !== STAGE_FIELDS.length ||
    !STAGE_FIELDS.every((key) => Object.hasOwn(value, key)) ||
    !validStageIds(value) ||
    typeof value.deadlineEpochMillis !== 'number' ||
    !Number.isSafeInteger(value.deadlineEpochMillis) ||
    value.deadlineEpochMillis < 1 ||
    !Array.isArray(value.repairFaults)
  )
    return false
  const {
    stage,
    classifierOperationId,
    repairParentOperationId,
    styleDigest,
    repairFaults,
  } = value
  if (stage === 'classify')
    return (
      classifierOperationId === null &&
      repairParentOperationId === null &&
      styleDigest === null &&
      repairFaults.length === 0
    )
  if (!uuid(classifierOperationId) || !digest(styleDigest)) return false
  if (stage === 'write')
    return repairParentOperationId === null && repairFaults.length === 0
  return (
    stage === 'repair' &&
    uuid(repairParentOperationId) &&
    repairParentOperationId !== classifierOperationId &&
    orderedReplyRepairFaults(repairFaults)
  )
}

export function boundReplyStage(
  value: Readonly<{
    replyDraftingV3?: unknown
    replyDraftingV2?: unknown
    operationProfileVersion?: unknown
    capabilityRuntimeProfileVersion?: unknown
    providerDeploymentProfileVersion?: unknown
  }>,
): value is typeof value & { replyDraftingV3: ReplyDraftingV3Binding } {
  return (
    value.replyDraftingV2 === undefined &&
    isReplyDraftingV3Binding(value.replyDraftingV3) &&
    value.capabilityRuntimeProfileVersion === REPLY_DRAFTING_V3.runtime &&
    value.providerDeploymentProfileVersion === REPLY_DRAFTING_V3.deployment &&
    value.operationProfileVersion ===
      (value.replyDraftingV3.stage === 'classify'
        ? REPLY_DRAFTING_V3.classifier.operation
        : REPLY_DRAFTING_V3.writer.operation)
  )
}
