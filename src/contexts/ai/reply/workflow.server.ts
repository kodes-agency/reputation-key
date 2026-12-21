import type {
  GenerateReplySuggestionDependencies,
  GenerateReplySuggestionInput,
} from './reply-suggestion-contract.server'
import { resolveReplyDraftingV2Options } from '#/shared/reply/request'
import type { AiExecutionBinding } from '../domain/types'
import { aiRequestFingerprint } from '../application/ai-workflow-support'
import { createHash, randomUUID } from 'node:crypto'
import type {
  AiAdmissionDispatchOutcome,
  AiAdmissionPort,
} from '../execution/ai-lane-admission.port.server'
import { AI_ADMISSION_LEASE_MILLIS } from '../domain/admission-lanes'
import type { ReplyBodyIssueCode } from '#/shared/domain/reply-body-lint-policy'
import { REPLY_DRAFTING_V2_OPERATION_PROFILE } from '#/shared/reply/profile'

export type ReplyDraftingV2Attempt = Readonly<{
  parentOperationId: string | null
  rewriteOrdinal: 0 | 1
  rewriteIssues: readonly ReplyBodyIssueCode[]
  logicalDeadlineEpochMillis?: number
  /** The root request's admission action, carried to its one rewrite. Never fingerprinted. */
  actionKey?: string
}>

/**
 * Legacy v2 drafting as account token capacity counts it: its exact registered
 * profile, and a latest dispatch at the end of the admission lease. The caller
 * sends nothing whose provider deadline falls after it (see
 * `replyDraftingV2DispatchFits`), and the gateway sends nothing at or after
 * that deadline, so the bound covers every possible send of the permit.
 */
export function replyDraftingV2AdmissionStage(nowEpochMillis: number) {
  return {
    operationProfileVersion: REPLY_DRAFTING_V2_OPERATION_PROFILE.profileVersion,
    providerDeploymentProfileVersion:
      REPLY_DRAFTING_V2_OPERATION_PROFILE.providerDeploymentProfileVersion,
    latestDispatchEpochMillis: nowEpochMillis + AI_ADMISSION_LEASE_MILLIS,
  } as const
}

/**
 * Check the successful trial grant, even if a previous attempt was busy.
 * The ordinary lane does not put a new deadline on a legacy operation.
 */
export function replyDraftingV2DispatchFits(
  latestDispatchEpochMillis: number | undefined,
  requestDeadlineEpochMillis: number,
): boolean {
  return (
    latestDispatchEpochMillis === undefined ||
    requestDeadlineEpochMillis <= latestDispatchEpochMillis
  )
}

export type ReplyDraftingAction = Readonly<{
  actionKey: string
  actionAlreadyAdmitted: boolean
}>

/**
 * The user action an admission belongs to: an opaque, server-generated
 * SHA-256 for each new request, so a client-chosen key can never merge
 * actions, and the parent's own key, already admitted, for its rewrite.
 */
export function replyDraftingAction(
  attempt: ReplyDraftingV2Attempt,
): ReplyDraftingAction {
  if (attempt.rewriteOrdinal === 1 && attempt.actionKey !== undefined) {
    return { actionKey: attempt.actionKey, actionAlreadyAdmitted: true }
  }
  return {
    actionKey: createHash('sha256')
      .update(`repkey:ai-admission-action:reply-drafting-v2:${randomUUID()}`, 'utf8')
      .digest('hex'),
    actionAlreadyAdmitted: false,
  }
}

export function replyDraftingV2GenerationSeed(
  input: Readonly<{
    organizationId: string
    propertyId: string
    reviewId: string
    actorUserId: string
    idempotencyKey: string
  }>,
): string {
  return aiRequestFingerprint({
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    reviewId: input.reviewId,
    actorId: input.actorUserId,
    idempotencyKey: input.idempotencyKey,
  })
}

/**
 * Release the admission once. Without an outcome the account weight is held to
 * its full bound (dispatch unknown); `not_sent` is only for proof that the
 * provider was never called under this admission.
 */
export function releaseReplyAdmissionOnce(
  admission: AiAdmissionPort,
  admissionId: string,
) {
  let released: Promise<void> | null = null
  return (dispatch?: AiAdmissionDispatchOutcome) =>
    (released ??= admission.release(
      dispatch === undefined ? { admissionId } : { admissionId, dispatch },
    ))
}

export async function rewriteReplyDraftingV2<Result>(
  input: Readonly<{
    attempt: ReplyDraftingV2Attempt
    operationId: string
    issues: readonly ReplyBodyIssueCode[] | undefined
    nowEpochMillis: number
    recheck: () => Promise<boolean>
    release: () => Promise<void>
    execute: (attempt: ReplyDraftingV2Attempt, idempotencyKey: string) => Promise<Result>
    refused: Result
    isBusy: (result: Result) => boolean
  }>,
): Promise<Result> {
  const { attempt, issues } = input
  if (attempt.rewriteOrdinal !== 0 || !issues?.length) return input.refused
  const deadline = attempt.logicalDeadlineEpochMillis ?? input.nowEpochMillis + 150_000
  if (input.nowEpochMillis >= deadline || !(await input.recheck())) return input.refused
  await input.release()
  const rewritten = await input.execute(
    {
      parentOperationId: input.operationId,
      rewriteOrdinal: 1,
      rewriteIssues: [...new Set(issues)].sort(),
      logicalDeadlineEpochMillis: deadline,
      ...(attempt.actionKey === undefined ? {} : { actionKey: attempt.actionKey }),
    },
    aiRequestFingerprint({ parentOperationId: input.operationId, rewriteOrdinal: 1 }),
  )
  // The manager's draft has already failed. A lane too full for its one rewrite
  // leaves that the answer, and a new press is a new draft, not a busy retry.
  return input.isBusy(rewritten) ? input.refused : rewritten
}

export function bindReplyDraftingV2(
  base: AiExecutionBinding,
  facts: Readonly<{
    attempt: ReplyDraftingV2Attempt
    languageCode: string
    generationSeed: string
    voiceDigest: string | null
    input: Readonly<{
      variation?: number
      length?: 'standard' | 'short'
      maxWords?: number
    }>
  }>,
): AiExecutionBinding {
  const { attempt, input } = facts
  if (!facts.voiceDigest) throw new TypeError('V2 reply requires a bound voice')
  return {
    ...base,
    providerDeploymentProfileVersion: 'private-beta-global-v3',
    replyDraftingV2: {
      options: resolveReplyDraftingV2Options({
        languageCode: facts.languageCode,
        variation:
          input.variation ?? Number.parseInt(facts.generationSeed.slice(0, 8), 16),
        ...(input.length === undefined ? {} : { length: input.length }),
        ...(input.maxWords === undefined ? {} : { maxWords: input.maxWords }),
      }),
      voiceDigest: facts.voiceDigest,
      generationSeed: facts.generationSeed,
      parentOperationId: attempt.parentOperationId,
      rewriteOrdinal: attempt.rewriteOrdinal,
      rewriteIssues: [...attempt.rewriteIssues],
    },
  }
}

/**
 * How long a draft request may wait for an interactive slot before answering
 * busy. Short enough that the manager is never left staring at a spinner, long
 * enough to absorb a slot that frees within the same request.
 */
const REPLY_ADMISSION_WAIT_MILLIS = 4_000

const defaultSleep = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

/**
 * Take an interactive slot, waiting up to REPLY_ADMISSION_WAIT_MILLIS when the
 * lane says one frees in time. A busy answer consumes nothing, so asking again
 * is free; a slot that frees later than the wait allows is reported as busy
 * with its retry time rather than waited for.
 */
export async function admitInteractiveDraft(
  dependencies: Pick<
    GenerateReplySuggestionDependencies,
    'admission' | 'nowEpochMillis' | 'sleep'
  >,
  input: Pick<GenerateReplySuggestionInput, 'organizationId' | 'propertyId'>,
  startedAtEpochMillis: number,
  action: ReplyDraftingAction,
) {
  const sleep = dependencies.sleep ?? defaultSleep
  const deadline = startedAtEpochMillis + REPLY_ADMISSION_WAIT_MILLIS
  let nowEpochMillis = startedAtEpochMillis
  for (;;) {
    const claim = await dependencies.admission.acquire({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      lane: 'interactive',
      nowEpochMillis,
      ...replyDraftingV2AdmissionStage(nowEpochMillis),
      actionKey: action.actionKey,
      actionAlreadyAdmitted: action.actionAlreadyAdmitted,
    })
    if (claim.ok || claim.code !== 'admission_busy') return claim
    if (claim.retryAfterEpochMillis > deadline) return claim
    await sleep(Math.max(50, claim.retryAfterEpochMillis - nowEpochMillis))
    nowEpochMillis = Math.max(nowEpochMillis + 1, dependencies.nowEpochMillis())
  }
}
