import { describe, expect, it } from 'vitest'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_ADMISSION_LANES,
  AI_ADMISSION_LEASE_MILLIS,
  AI_ADMISSION_RATE_PER_MINUTE,
  AI_ADMISSION_SCOPES,
  AI_BACKGROUND_ANALYSES_PER_MINUTE,
  AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
  AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE,
  AI_REPLY_STAGE_TRIAL_PROPOSAL,
  AI_REPLY_STAGE_TRIAL_TIMING,
  aiAdmissionTrialPolicyProblems,
  aiAdmissionTrialWarmupMillis,
  aiTrialInteractiveWaitMillis,
  aiTrialLatestDispatchEpochMillis,
  aiTrialStageFits,
  isAiAdmissionLane,
  isAiLegacyAdmissionProfile,
  type AiAdmissionTrialPolicy,
} from './admission-lanes'
import { AI_OPERATION_PROFILES } from '#/shared/ai-operation/ai-operation-profiles'
import { REVIEW_ANALYSIS_V3_LOGICAL_PROFILE } from '#/shared/analysis/profile'

// What the provider counts against its token limit for one analysis is what the
// request sends plus its output ceiling, which it reserves before it answers.
// The input sizes are measured: v2 on a real import (2026-09-28), v3 on the
// quality check of 424 synthetic reviews (2026-10-30, `gpt-6-luna`: 1,599,608
// input tokens, 3,773 each).
const V3_ANALYSIS_INPUT_TOKENS = 3_800
// A reply draft, as the provider counts it: its input (at most 4,015 tokens on the
// realistic test set of 2026-11-01), plus its output ceiling.
const V2_DRAFT_TOKENS = 4_200 + 4_096
// The rate the design aims for once the first step has proven itself; the
// first deployed step is lower, and the provider limits must already carry this.
const TARGET_BACKGROUND_ANALYSES_PER_MINUTE = 700
// One in-flight slot completes about 11 analyses a minute at the measured ~5.5 s
// end to end, so slots * 11 must cover the rate for the rate to be the binding limit.
const ANALYSES_PER_SLOT_PER_MINUTE = 11

describe('AI admission lanes', () => {
  it('gives every scope and lane a positive integer budget', () => {
    for (const table of [AI_ADMISSION_RATE_PER_MINUTE, AI_ADMISSION_IN_FLIGHT]) {
      for (const scope of AI_ADMISSION_SCOPES) {
        for (const lane of AI_ADMISSION_LANES) {
          const value = table[scope][lane]
          expect(Number.isSafeInteger(value) && value > 0).toBe(true)
        }
      }
    }
  })

  it('never lets a narrower scope exceed a wider one in the same lane', () => {
    for (const table of [AI_ADMISSION_RATE_PER_MINUTE, AI_ADMISSION_IN_FLIGHT]) {
      for (const lane of AI_ADMISSION_LANES) {
        expect(table.property[lane]).toBeLessThanOrEqual(table.organization[lane])
        expect(table.organization[lane]).toBeLessThanOrEqual(table.global[lane])
      }
    }
  })

  it('leaves the interactive lane usable after on-demand analysis headroom', () => {
    for (const scope of AI_ADMISSION_SCOPES) {
      expect(AI_ADMISSION_RATE_PER_MINUTE[scope].interactive).toBeGreaterThan(
        AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
      )
    }
  })

  it('lets one manager use every draft button back to back within a minute', () => {
    // A draft takes about ten seconds (`gpt-6-luna`, medium effort, on the beta,
    // 2026-11-01), so Draft, Shorter, Tone and Try again straight through ask for
    // six a minute. A manager should never be told others are busy for that.
    expect(AI_ADMISSION_RATE_PER_MINUTE.property.interactive).toBeGreaterThanOrEqual(6)
  })

  it('derives the background rates from the one background rate', () => {
    const { global, organization, property } = AI_ADMISSION_RATE_PER_MINUTE
    expect(global.background).toBe(AI_BACKGROUND_ANALYSES_PER_MINUTE)
    expect(organization.background).toBe(Math.floor(global.background * 0.9))
    expect(property.background).toBe(organization.background)
    expect(organization.background).toBeLessThan(global.background)
  })

  it('derives the background in-flight caps from the one background rate', () => {
    const { global, organization, property } = AI_ADMISSION_IN_FLIGHT
    expect(global.background).toBe(Math.ceil(AI_BACKGROUND_ANALYSES_PER_MINUTE / 10))
    expect(organization.background).toBe(Math.floor(global.background * 0.9))
    expect(property.background).toBe(organization.background)
    expect(organization.background).toBeLessThan(global.background)
  })

  it('has enough in-flight slots for each background rate to be the binding limit', () => {
    for (const scope of AI_ADMISSION_SCOPES) {
      expect(
        AI_ADMISSION_IN_FLIGHT[scope].background * ANALYSES_PER_SLOT_PER_MINUTE,
      ).toBeGreaterThanOrEqual(AI_ADMISSION_RATE_PER_MINUTE[scope].background)
    }
  })

  it('keeps the global lanes well inside the provider account limits', () => {
    const analysisTokens =
      V3_ANALYSIS_INPUT_TOKENS + REVIEW_ANALYSIS_V3_LOGICAL_PROFILE.limits.maxOutputTokens
    const { global } = AI_ADMISSION_RATE_PER_MINUTE
    const { requests, tokens } = AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE

    // Both the deployed rate and the 700 target must fit, so reaching the target
    // is a deploy of one number and never needs the account limits to change again.
    for (const background of [global.background, TARGET_BACKGROUND_ANALYSES_PER_MINUTE]) {
      expect(global.interactive + background).toBeLessThanOrEqual(requests / 2)
      expect(background * analysisTokens).toBeLessThanOrEqual(tokens * 0.6)
      expect(
        background * analysisTokens + global.interactive * V2_DRAFT_TOKENS,
      ).toBeLessThanOrEqual(tokens * 0.6)
    }
  })

  it('starts below the 700 target', () => {
    expect(AI_BACKGROUND_ANALYSES_PER_MINUTE).toBeLessThanOrEqual(
      TARGET_BACKGROUND_ANALYSES_PER_MINUTE,
    )
  })

  it('holds an in-flight slot longer than any admitted request deadline', () => {
    const longestDeadline = Math.max(
      ...AI_OPERATION_PROFILES.filter(
        (profile) => profile.command === 'analysis' || profile.command === 'reply',
      ).map((profile) => profile.requestDeadlineMs),
    )
    expect(AI_ADMISSION_LEASE_MILLIS).toBeGreaterThan(longestDeadline)
  })

  it('recognises only the two lanes', () => {
    expect(isAiAdmissionLane('interactive')).toBe(true)
    expect(isAiAdmissionLane('background')).toBe(true)
    expect(isAiAdmissionLane('batch')).toBe(false)
    expect(isAiAdmissionLane(undefined)).toBe(false)
  })
})

// A valid trial policy, small enough to read. Weights are invented units.
const TRIAL_POLICY: AiAdmissionTrialPolicy = Object.freeze({
  policyVersion: 'reply-stage-trial-v1',
  propertyInteractiveCallsPerMinute: 12,
  propertyInteractiveActionsPerMinute: 6,
  account: Object.freeze({
    quotaKey: 'openai-main',
    usableTokensPerMinute: 100,
    reservedOutsideTokensPerMinute: 0,
  }),
  operations: Object.freeze([
    Object.freeze({
      operationProfileVersion: 'reply-scenario-v1',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
      role: 'classifier' as const,
      weightTokens: 12,
      firstWriterOperationProfileVersion: 'reply-suggestion-v3',
    }),
    Object.freeze({
      operationProfileVersion: 'reply-suggestion-v3',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
      role: 'writer' as const,
      weightTokens: 20,
    }),
    Object.freeze({
      operationProfileVersion: 'review-analysis-v3',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
      role: 'legacy' as const,
      weightTokens: 9,
    }),
    Object.freeze({
      operationProfileVersion: 'reply-suggestion-v2',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
      role: 'legacy' as const,
      weightTokens: 20,
    }),
  ]),
  unprofiledWeightTokens: 20,
  untrackedDispatchAllowanceMillis: 150_000,
  maxDispatchAllowanceMillis: 70_000,
  cleanupLimit: 64,
})

describe('the reply stage admission policy and comparison workload', () => {
  it('keeps the ADR 0058 table at six interactive admissions per property', () => {
    expect(AI_ADMISSION_RATE_PER_MINUTE.property.interactive).toBe(6)
    expect(AI_ADMISSION_RATE_PER_MINUTE.organization.interactive).toBe(12)
    expect(AI_ADMISSION_RATE_PER_MINUTE.global.interactive).toBe(24)
  })

  it('proposes 12 property calls for six actions, inside the unchanged wider scopes', () => {
    const {
      propertyInteractiveCallsPerMinute: calls,
      propertyInteractiveActionsPerMinute: actions,
    } = AI_REPLY_STAGE_TRIAL_PROPOSAL
    expect(calls).toBe(12)
    expect(actions).toBe(6)
    expect(actions).toBe(AI_ADMISSION_RATE_PER_MINUTE.property.interactive)
    expect(calls).toBeLessThanOrEqual(
      AI_ADMISSION_RATE_PER_MINUTE.organization.interactive,
    )
    expect(AI_ADMISSION_RATE_PER_MINUTE.organization.interactive).toBeLessThanOrEqual(
      AI_ADMISSION_RATE_PER_MINUTE.global.interactive,
    )
  })

  it('leaves nine of the 70 seconds after three stage allowances', () => {
    const t = AI_REPLY_STAGE_TRIAL_TIMING
    const classifier = t.classifierProviderMillis + t.settlementReserveMillis
    const writer = t.writerProviderMillis + t.settlementReserveMillis
    expect(classifier + writer * 2).toBe(61_000)
    expect(t.requestBudgetMillis - (classifier + writer * 2)).toBe(9_000)
    expect(t.classifierStartRemainingMillis).toBeGreaterThanOrEqual(classifier + writer)
    expect(t.writerStartRemainingMillis).toBe(writer)
  })

  it('lets a stage start at its exact cutoff and stops it one millisecond later', () => {
    const deadline = 1_000_000
    const classifierCutoff = deadline - 40_000
    const writerCutoff = deadline - 23_000
    expect(
      aiTrialLatestDispatchEpochMillis({
        deadlineEpochMillis: deadline,
        stage: 'classifier',
      }),
    ).toBe(classifierCutoff)
    expect(
      aiTrialStageFits({
        nowEpochMillis: classifierCutoff,
        deadlineEpochMillis: deadline,
        stage: 'classifier',
      }),
    ).toBe(true)
    expect(
      aiTrialStageFits({
        nowEpochMillis: classifierCutoff + 1,
        deadlineEpochMillis: deadline,
        stage: 'classifier',
      }),
    ).toBe(false)
    expect(
      aiTrialStageFits({
        nowEpochMillis: writerCutoff,
        deadlineEpochMillis: deadline,
        stage: 'writer',
      }),
    ).toBe(true)
    expect(
      aiTrialStageFits({
        nowEpochMillis: writerCutoff + 1,
        deadlineEpochMillis: deadline,
        stage: 'writer',
      }),
    ).toBe(false)
  })

  it('adds required local checks to the time a stage needs', () => {
    expect(
      aiTrialLatestDispatchEpochMillis({
        deadlineEpochMillis: 100_000,
        stage: 'writer',
        localChecksMillis: 500,
      }),
    ).toBe(100_000 - 23_500)
    expect(() =>
      aiTrialLatestDispatchEpochMillis({
        deadlineEpochMillis: 100_000,
        stage: 'writer',
        localChecksMillis: -1,
      }),
    ).toThrow(RangeError)
  })

  it('bounds an interactive wait by four seconds and by the remaining slack', () => {
    expect(
      aiTrialInteractiveWaitMillis({
        nowEpochMillis: 0,
        latestDispatchEpochMillis: 30_000,
      }),
    ).toBe(4_000)
    expect(
      aiTrialInteractiveWaitMillis({
        nowEpochMillis: 0,
        latestDispatchEpochMillis: 1_500,
      }),
    ).toBe(1_500)
    expect(
      aiTrialInteractiveWaitMillis({
        nowEpochMillis: 2_000,
        latestDispatchEpochMillis: 1_500,
      }),
    ).toBe(0)
  })

  it('waits out the longest untracked dispatch allowance plus a minute before relying on room', () => {
    expect(aiAdmissionTrialWarmupMillis(TRIAL_POLICY)).toBe(150_000 + 60_000)
    expect(
      aiAdmissionTrialWarmupMillis({
        ...TRIAL_POLICY,
        untrackedDispatchAllowanceMillis: 90_000,
        maxDispatchAllowanceMillis: 100_000,
      }),
    ).toBe(160_000)
  })

  it('accepts a coherent trial policy', () => {
    expect(aiAdmissionTrialPolicyProblems(TRIAL_POLICY)).toEqual([])
  })

  it.each([
    ['more actions than calls', { propertyInteractiveActionsPerMinute: 13 }],
    [
      'a property ceiling above the organization',
      { propertyInteractiveCallsPerMinute: 13 },
    ],
    ['a zero action limit', { propertyInteractiveActionsPerMinute: 0 }],
    ['an invalid version', { policyVersion: 'Trial v1' }],
    [
      'no evidence of the outside share',
      {
        account: {
          ...TRIAL_POLICY.account,
          reservedOutsideTokensPerMinute: -1,
        },
      },
    ],
    [
      'a share beyond the provider account',
      {
        account: {
          ...TRIAL_POLICY.account,
          usableTokensPerMinute: AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE.tokens,
          reservedOutsideTokensPerMinute: 1,
        },
      },
    ],
    [
      'an invalid quota key',
      { account: { ...TRIAL_POLICY.account, quotaKey: 'openai main' } },
    ],
    [
      'an untracked allowance shorter than the lease',
      { untrackedDispatchAllowanceMillis: 1_000 },
    ],
    ['an unbounded cleanup', { cleanupLimit: 0 }],
    ['an unprofiled weight below a legacy weight', { unprofiledWeightTokens: 8 }],
    [
      'an unweighed legacy operation',
      {
        operations: TRIAL_POLICY.operations.filter(
          (o) => o.operationProfileVersion !== 'reply-suggestion-v2',
        ),
      },
    ],
    [
      'a duplicate operation',
      { operations: [...TRIAL_POLICY.operations, TRIAL_POLICY.operations[0]] },
    ],
    [
      'a classifier without its writer',
      {
        operations: TRIAL_POLICY.operations.filter((o) => o.role !== 'writer'),
      },
    ],
    [
      'a weight the account can never carry',
      {
        operations: TRIAL_POLICY.operations.map((o) => ({
          ...o,
          weightTokens: o.role === 'writer' ? 101 : o.weightTokens,
        })),
      },
    ],
    [
      'a classifier whose pair cannot fit',
      {
        operations: TRIAL_POLICY.operations.map((o) => ({
          ...o,
          weightTokens: o.role === 'writer' ? 89 : o.weightTokens,
        })),
      },
    ],
    [
      'a legacy role on a new operation',
      {
        operations: TRIAL_POLICY.operations.map((o) => ({
          ...o,
          role: 'legacy' as const,
        })),
      },
    ],
    [
      'a new role on a legacy operation',
      {
        operations: TRIAL_POLICY.operations.map((o) =>
          o.role === 'legacy' ? { ...o, role: 'writer' as const } : o,
        ),
      },
    ],
  ])('refuses a policy with %s', (_label, change) => {
    expect(
      aiAdmissionTrialPolicyProblems({
        ...TRIAL_POLICY,
        ...change,
      } as AiAdmissionTrialPolicy).length,
    ).toBeGreaterThan(0)
  })

  it('treats only the operations served today as legacy work', () => {
    expect(isAiLegacyAdmissionProfile('review-analysis-v3')).toBe(true)
    expect(isAiLegacyAdmissionProfile('reply-suggestion-v2')).toBe(true)
    expect(isAiLegacyAdmissionProfile('reply-scenario-v1')).toBe(false)
    expect(isAiLegacyAdmissionProfile('reply-suggestion-v3')).toBe(false)
  })
})
