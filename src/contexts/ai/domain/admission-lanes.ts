// AI admission lanes — the one budget table for provider-bound AI work.
//
// Every provider call is admitted exactly once, before its execution attempt is
// claimed, against three scopes (global, organization, property) in one of two
// lanes. Interactive work (a manager waiting on a reply draft, or an analysis
// requested for the review on screen) and background work (review analysis
// backlogs) have independent buckets in every scope, so a property's backlog can
// never consume the capacity a manager's draft needs. ADR 0058 records these
// numbers; change them here and in the ADR together.

import { REPLY_DRAFTING_V3 as draft } from '#/shared/domain/reply-drafting-v3'

export const AI_ADMISSION_LANES = ['interactive', 'background'] as const
export type AiAdmissionLane = (typeof AI_ADMISSION_LANES)[number]

export const AI_ADMISSION_SCOPES = ['global', 'organization', 'property'] as const
export type AiAdmissionScope = (typeof AI_ADMISSION_SCOPES)[number]

type LaneBudget = Readonly<Record<AiAdmissionLane, number>>
type ScopeBudget = Readonly<Record<AiAdmissionScope, LaneBudget>>

/** Sliding window over which admissions per scope and lane are counted. */
export const AI_ADMISSION_RATE_WINDOW_MILLIS = 60_000

/** Background drafts share analysis capacity, so their own sliding-minute caps are lower. */
export const AI_BACKGROUND_DRAFT_RATE_PER_MINUTE = Object.freeze({
  actor: 6,
  organization: 30,
})

/**
 * How long an admission holds its in-flight slot when its owner never releases
 * it. It outlives the provider request deadline of every admitted profile
 * (70 s for analysis and reply drafting) plus the result writes that follow, so
 * a slow call is not counted as free capacity while it is still running.
 */
export const AI_ADMISSION_LEASE_MILLIS = 90_000

/**
 * The provider account's per-minute limits for the pinned model (`gpt-6-luna`).
 * The account moved to the Launch tier on 2026-12-04; these are the figures on
 * the owner's OpenAI limits page that day (they were 5,000 requests and
 * 2,000,000 tokens before). The provider counts a request's output ceiling
 * against the token limit before it answers.
 */
export const AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE = Object.freeze({
  requests: 10_000,
  tokens: 10_000_000,
})

/**
 * Review analyses per minute the background lane may admit across the whole
 * account. This is the one number a rate step changes: the rates and the
 * in-flight caps below are derived from it. The first deployed step is 350; the
 * target is 700, which the provider limits above already carry (a v3 analysis
 * counts about 7,900 tokens, so 700 a minute is about 5.5 million of the 10
 * million, and both lanes together stay under 60% of the token limit and 50% of
 * the request limit). Raising it is a deploy, never a runtime setting; the
 * emergency stop stays `pnpm ops ai-control`.
 */
export const AI_BACKGROUND_ANALYSES_PER_MINUTE = 350

/**
 * Share of the global background budget one organization may use. It stays a
 * little below the global figure so that one organization's history can never
 * take every slot: another organization's reviews analysed on delivery always
 * find room.
 */
const ORGANIZATION_BACKGROUND_SHARE = 0.9

/**
 * Background slots needed to carry a rate. An analysis takes about 5.5 s end to
 * end on the beta, so one slot does about 11 a minute; a tenth of the rate in
 * slots leaves about 10% headroom, which keeps the rate, not the slot count, the
 * binding limit.
 */
function backgroundSlotsFor(analysesPerMinute: number): number {
  return Math.ceil(analysesPerMinute / 10)
}

function organizationShare(globalBackground: number): number {
  return Math.floor(globalBackground * ORGANIZATION_BACKGROUND_SHARE)
}

/**
 * Admissions per sliding minute. The background lane is derived from
 * `AI_BACKGROUND_ANALYSES_PER_MINUTE`: the global figure is that rate, and an
 * organization or one property may use 90% of it, so a single import can run
 * almost as fast as the account allows while leaving the rest to other
 * organizations. Property limits equal the organization's until the load test
 * says otherwise. The interactive lane is sized against a manager: a draft
 * takes about ten seconds, so Draft, Shorter, Tone and Try again straight through
 * ask for six calls a minute on v2. The private reviewed path counts each
 * classifier, writer and correction separately within this same limit.
 */
export const AI_ADMISSION_RATE_PER_MINUTE: ScopeBudget = Object.freeze({
  global: Object.freeze({
    interactive: 24,
    background: AI_BACKGROUND_ANALYSES_PER_MINUTE,
  }),
  organization: Object.freeze({
    interactive: 12,
    background: organizationShare(AI_BACKGROUND_ANALYSES_PER_MINUTE),
  }),
  property: Object.freeze({
    interactive: 6,
    background: organizationShare(AI_BACKGROUND_ANALYSES_PER_MINUTE),
  }),
})

/**
 * Concurrent provider calls. For history these, with the end-to-end time of an
 * analysis (p50 4.8 s, p90 9.3 s on the beta, 2026-10-30), set the pace as much
 * as the rates do, so the background caps are sized from the rate (see
 * `backgroundSlotsFor`); the organization and property caps are 90% of the
 * global one, as for the rates. The drain keeps the global cap in flight
 * (`AI_BACKLOG_DRAIN_CONCURRENCY`); the organization cap below it leaves slots
 * one organization's history can never take, for other organizations and for
 * reviews analysed on delivery. The interactive caps are unchanged.
 */
export const AI_ADMISSION_IN_FLIGHT: ScopeBudget = Object.freeze({
  global: Object.freeze({
    interactive: 8,
    background: backgroundSlotsFor(AI_BACKGROUND_ANALYSES_PER_MINUTE),
  }),
  organization: Object.freeze({
    interactive: 4,
    background: organizationShare(backgroundSlotsFor(AI_BACKGROUND_ANALYSES_PER_MINUTE)),
  }),
  property: Object.freeze({
    interactive: 2,
    background: organizationShare(backgroundSlotsFor(AI_BACKGROUND_ANALYSES_PER_MINUTE)),
  }),
})

/**
 * Keep a manager's place in the interactive lane when someone requests
 * analysis on screen. Under a reserved policy that place needs one action
 * and one in-flight slot. Its call allowance is counted separately because
 * a first draft can require both a classifier and a writer.
 */
export const AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM = 1

/** A protected manager action needs both classification and writing. */
export const AI_TRIAL_FIRST_DRAFT_CALLS = 2

export function isAiAdmissionLane(value: unknown): value is AiAdmissionLane {
  return (AI_ADMISSION_LANES as readonly unknown[]).includes(value)
}

export function isAiAdmissionScope(value: unknown): value is AiAdmissionScope {
  return (AI_ADMISSION_SCOPES as readonly unknown[]).includes(value)
}

export const AI_LEGACY_REPLY_PROFILE_VERSION = 'reply-suggestion-v2'

/**
 * The operation profiles admitted today. They keep their current admission
 * whatever a trial policy says; any other profile is new stage work and is
 * admitted only under an explicit trial policy that names it.
 */
export const AI_LEGACY_ADMISSION_PROFILE_VERSIONS = Object.freeze([
  'review-analysis-v3',
  AI_LEGACY_REPLY_PROFILE_VERSION,
] as const)

export function isAiLegacyAdmissionProfile(profileVersion: string): boolean {
  return (AI_LEGACY_ADMISSION_PROFILE_VERSIONS as readonly string[]).includes(
    profileVersion,
  )
}

/**
 * Comparison workload only. Twelve property calls would compete with
 * sibling properties at the organization cap. The private release keeps
 * the existing six-call rate from AI_ADMISSION_RATE_PER_MINUTE.
 */
export const AI_REPLY_STAGE_TRIAL_PROPOSAL = Object.freeze({
  propertyInteractiveCallsPerMinute: 12,
  propertyInteractiveActionsPerMinute: 6,
})

/**
 * Stage allowances for reviewed drafting. Legacy profiles retain
 * their own deadlines.
 */
export const AI_REPLY_STAGE_TRIAL_TIMING = Object.freeze({
  requestBudgetMillis: draft.requestMillis,
  classifierProviderMillis: draft.classifier.timeoutMillis,
  writerProviderMillis: draft.writer.timeoutMillis,
  settlementReserveMillis: draft.settlementMillis,
  /** Classification plus a first writer, with two seconds of slack. */
  classifierStartRemainingMillis: draft.classifier.requiredMillis,
  /** One writer, including a repair. */
  writerStartRemainingMillis: draft.writer.requiredMillis,
  /** The existing interactive admission wait. */
  interactiveWaitMillis: draft.waitMillis,
})

export type AiReplyTrialStage = 'classifier' | 'writer'

/**
 * The last instant a stage may still be sent: the request deadline less the
 * time the stage needs, including any required local checks. A stage that
 * cannot start by then stops before sending.
 */
export function aiTrialLatestDispatchEpochMillis(
  input: Readonly<{
    deadlineEpochMillis: number
    stage: AiReplyTrialStage
    localChecksMillis?: number
  }>,
): number {
  const localChecks = input.localChecksMillis ?? 0
  if (
    !Number.isSafeInteger(input.deadlineEpochMillis) ||
    !Number.isSafeInteger(localChecks) ||
    localChecks < 0
  ) {
    throw new RangeError('AI trial stage timing inputs must be nonnegative safe integers')
  }
  const needed =
    input.stage === 'classifier'
      ? AI_REPLY_STAGE_TRIAL_TIMING.classifierStartRemainingMillis
      : AI_REPLY_STAGE_TRIAL_TIMING.writerStartRemainingMillis
  return input.deadlineEpochMillis - needed - localChecks
}

/** Whether the stage may start now; recheck after every wait and before dispatch. */
export function aiTrialStageFits(
  input: Readonly<{
    nowEpochMillis: number
    deadlineEpochMillis: number
    stage: AiReplyTrialStage
    localChecksMillis?: number
  }>,
): boolean {
  return input.nowEpochMillis <= aiTrialLatestDispatchEpochMillis(input)
}

/** An interactive wait never exceeds four seconds or the stage's remaining slack. */
export function aiTrialInteractiveWaitMillis(
  input: Readonly<{
    nowEpochMillis: number
    latestDispatchEpochMillis: number
  }>,
): number {
  return Math.max(
    0,
    Math.min(
      AI_REPLY_STAGE_TRIAL_TIMING.interactiveWaitMillis,
      input.latestDispatchEpochMillis - input.nowEpochMillis,
    ),
  )
}

export type AiAdmissionTrialOperation = Readonly<{
  operationProfileVersion: string
  providerDeploymentProfileVersion: string
  /**
   * Legacy work and each writer attempt need room for their own weight.
   * A classifier must also leave room for its first writer.
   */
  role: 'legacy' | 'classifier' | 'writer'
  /** Server-derived upper weight, in provider tokens, counted once per admission. */
  weightTokens: number
  /** An explicit provider floor also applies to a smaller prepared request. */
  approvedWeightTokens?: number
  /** A classifier's first writer, whose weight and one call must still fit. */
  firstWriterOperationProfileVersion?: string
}>

/**
 * An explicit trial policy. Nothing builds one from the environment: a caller
 * passes it to the admission adapter, and without it admission is exactly
 * today's. Every replica must run the same `policyVersion`.
 */
export type AiAdmissionTrialPolicy = Readonly<{
  policyVersion: string
  propertyInteractiveCallsPerMinute: number
  propertyInteractiveActionsPerMinute: number
  account: Readonly<{
    /** The provider-account quota every sender of these operations shares. */
    quotaKey: string
    /** Tokens per minute this admission service may hold. */
    usableTokensPerMinute: number
    /** Evidence of traffic outside this service, reserved before the usable share. */
    reservedOutsideTokensPerMinute: number
    /** Part of the usable share protected for manager replies across both lanes. */
    interactiveReserveTokens?: number
  }>
  operations: ReadonlyArray<AiAdmissionTrialOperation>
  /** Weight held for an admission that names no operation (a legacy caller). */
  unprofiledWeightTokens: number
  /** The longest dispatch allowance of a sender that names no latest dispatch. */
  untrackedDispatchAllowanceMillis: number
  /** How far after admission a named latest dispatch may be. */
  maxDispatchAllowanceMillis: number
  /** Expired weights one admission may clean; more leaves the sum unverifiable. */
  cleanupLimit: number
}>

const TRIAL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const MAX_TRIAL_CLEANUP_LIMIT = 1_000

const positiveInteger = (value: number): boolean =>
  Number.isSafeInteger(value) && value > 0

/**
 * Before relying on available account room after a reset, a mixed rollout or a
 * new policy version: the longest dispatch allowance any untracked or tracked
 * sender may still use, plus the minute its weight is held after it.
 */
export function aiAdmissionTrialWarmupMillis(policy: AiAdmissionTrialPolicy): number {
  return (
    Math.max(policy.untrackedDispatchAllowanceMillis, policy.maxDispatchAllowanceMillis) +
    AI_ADMISSION_RATE_WINDOW_MILLIS
  )
}

function trialLimitProblems(policy: AiAdmissionTrialPolicy): string[] {
  const problems: string[] = []
  const calls = policy.propertyInteractiveCallsPerMinute
  const actions = policy.propertyInteractiveActionsPerMinute
  if (!TRIAL_NAME.test(policy.policyVersion)) problems.push('policy version')
  if (!positiveInteger(calls) || !positiveInteger(actions) || actions > calls) {
    problems.push('property calls and actions')
  }
  if (calls > AI_ADMISSION_RATE_PER_MINUTE.organization.interactive) {
    problems.push('property calls above the organization limit')
  }
  if (actions > AI_ADMISSION_RATE_PER_MINUTE.property.interactive) {
    problems.push('property actions above the current property limit')
  }
  const { quotaKey, usableTokensPerMinute, reservedOutsideTokensPerMinute } =
    policy.account
  // There is one provider account. A second ledger label would let a mixed
  // deployment spend the same quota twice, even while the trial warms up.
  if (quotaKey !== 'openai-main') problems.push('quota key')
  if (
    !positiveInteger(usableTokensPerMinute) ||
    !Number.isSafeInteger(reservedOutsideTokensPerMinute) ||
    reservedOutsideTokensPerMinute < 0 ||
    usableTokensPerMinute + reservedOutsideTokensPerMinute >
      AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE.tokens
  ) {
    problems.push('account share')
  }
  if (
    !positiveInteger(policy.untrackedDispatchAllowanceMillis) ||
    policy.untrackedDispatchAllowanceMillis < AI_ADMISSION_LEASE_MILLIS ||
    !positiveInteger(policy.maxDispatchAllowanceMillis)
  ) {
    problems.push('dispatch allowances')
  }
  if (
    !positiveInteger(policy.cleanupLimit) ||
    policy.cleanupLimit > MAX_TRIAL_CLEANUP_LIMIT
  ) {
    problems.push('cleanup limit')
  }
  return problems
}

function checkTrialOperation(
  policy: AiAdmissionTrialPolicy,
  operation: AiAdmissionTrialOperation,
  problems: string[],
): void {
  const usable = policy.account.usableTokensPerMinute
  const legacy = isAiLegacyAdmissionProfile(operation.operationProfileVersion)
  if (
    operation.operationProfileVersion === draft.classifier.operation &&
    (operation.role !== 'classifier' ||
      operation.firstWriterOperationProfileVersion !== draft.writer.operation)
  ) {
    problems.push('classifier must leave capacity for its registered writer')
  }
  if (
    operation.operationProfileVersion === draft.writer.operation &&
    operation.role !== 'writer'
  ) {
    problems.push('invalid writer role')
  }
  if (legacy !== (operation.role === 'legacy')) {
    problems.push(`role of ${operation.operationProfileVersion}`)
  }
  if (
    !TRIAL_NAME.test(operation.operationProfileVersion) ||
    !TRIAL_NAME.test(operation.providerDeploymentProfileVersion) ||
    !positiveInteger(operation.weightTokens) ||
    (operation.approvedWeightTokens !== undefined &&
      (!Number.isSafeInteger(operation.approvedWeightTokens) ||
        operation.approvedWeightTokens < 0 ||
        operation.approvedWeightTokens > operation.weightTokens)) ||
    operation.weightTokens > usable
  ) {
    problems.push(`operation ${operation.operationProfileVersion}`)
  }
  if (legacy && operation.weightTokens > policy.unprofiledWeightTokens) {
    problems.push('unprofiled weight below a legacy weight')
  }
}

function checkWriters(
  policy: AiAdmissionTrialPolicy,
  byVersion: ReadonlyMap<string, AiAdmissionTrialOperation>,
  problems: string[],
): void {
  const usable = policy.account.usableTokensPerMinute
  const reserve = policy.account.interactiveReserveTokens
  for (const operation of policy.operations) {
    const writerVersion = operation.firstWriterOperationProfileVersion
    if (operation.role !== 'classifier') {
      if (writerVersion !== undefined) problems.push('first writer outside a classifier')
      continue
    }
    const writer = writerVersion === undefined ? undefined : byVersion.get(writerVersion)
    if (
      writer &&
      reserve !== undefined &&
      Math.min(reserve, usable - reserve) < operation.weightTokens + writer.weightTokens
    )
      problems.push('interactive reserve must allow a first reply in either lane')
    if (
      writer === undefined ||
      writer.role !== 'writer' ||
      writer.providerDeploymentProfileVersion !==
        operation.providerDeploymentProfileVersion ||
      operation.weightTokens + writer.weightTokens > usable
    ) {
      problems.push(`first writer of ${operation.operationProfileVersion}`)
    }
  }
}

function trialOperationProblems(policy: AiAdmissionTrialPolicy): string[] {
  const problems: string[] = []
  const usable = policy.account.usableTokensPerMinute
  const reserve = policy.account.interactiveReserveTokens
  const byVersion = new Map<string, AiAdmissionTrialOperation>()
  for (const operation of policy.operations) {
    if (byVersion.has(operation.operationProfileVersion)) {
      problems.push(`duplicate operation ${operation.operationProfileVersion}`)
    }
    byVersion.set(operation.operationProfileVersion, operation)
    checkTrialOperation(policy, operation, problems)
  }
  if (!positiveInteger(policy.unprofiledWeightTokens)) problems.push('unprofiled weight')
  for (const version of AI_LEGACY_ADMISSION_PROFILE_VERSIONS) {
    if (!byVersion.has(version))
      problems.push(`legacy operation ${version} is not weighed`)
  }
  if (
    reserve !== undefined &&
    (!positiveInteger(reserve) ||
      // Even at the smallest limits an empty lane must accept one analysis
      // while leaving a complete draft available to a manager.
      policy.propertyInteractiveCallsPerMinute <= AI_TRIAL_FIRST_DRAFT_CALLS ||
      policy.propertyInteractiveActionsPerMinute <=
        AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM ||
      reserve + policy.unprofiledWeightTokens > usable ||
      reserve < (byVersion.get(AI_LEGACY_REPLY_PROFILE_VERSION)?.weightTokens ?? 0) ||
      !byVersion.has(draft.classifier.operation))
  )
    problems.push('interactive reserve')
  checkWriters(policy, byVersion, problems)
  return problems
}

/** Every reason the policy cannot be used; an empty list means it is coherent. */
export function aiAdmissionTrialPolicyProblems(
  policy: AiAdmissionTrialPolicy,
): readonly string[] {
  return Object.freeze([...trialLimitProblems(policy), ...trialOperationProblems(policy)])
}
