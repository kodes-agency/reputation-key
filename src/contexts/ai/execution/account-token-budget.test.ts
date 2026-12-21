import { describe, expect, it } from 'vitest'
import {
  AI_OPERATION_PROFILES,
  type AiOperationProfile,
} from '#/shared/ai-operation/ai-operation-profiles'
import { REPLY_DRAFTING_V2_VERSIONS } from '#/shared/reply/schema'
import {
  AI_LEGACY_REPLY_PROFILE_VERSION,
  aiAdmissionTrialPolicyProblems,
} from '../domain/admission-lanes'
import {
  aiOperationTokenWeight,
  preparedAiOperationTokenWeight,
  buildAiAdmissionTrialPolicy,
  registeredAiOperationProfile,
  type AiTrialPolicyApproval,
} from './account-token-budget.server'

const registered = (version: string): AiOperationProfile => {
  const profile = AI_OPERATION_PROFILES.find(
    (candidate) => candidate.profileVersion === version,
  )
  if (profile === undefined) throw new Error(`no registered profile ${version}`)
  return profile
}

const ANALYSIS = registered('review-analysis-v3')
const DRAFT = registered('reply-suggestion-v2')
// The reply stage profiles are registered under private-beta-global-v2.
const DEPLOYMENT = 'private-beta-global-v2'

// Stand-ins for the profiles another change registers; only their limits matter here.
const fakeProfile = (
  profileVersion: string,
  limits: Pick<
    AiOperationProfile,
    'staticTokenBearingBytes' | 'providerPayloadByteLimit' | 'maxOutputTokens'
  >,
): AiOperationProfile =>
  Object.freeze({
    ...DRAFT,
    ...limits,
    profileVersion,
    providerDeploymentProfileVersion: DEPLOYMENT,
  }) as unknown as AiOperationProfile

const SCENARIO = fakeProfile('reply-scenario-v1', {
  staticTokenBearingBytes: 3_000,
  providerPayloadByteLimit: 8_000,
  maxOutputTokens: 1_000,
})
const WRITER = fakeProfile('reply-suggestion-v3', {
  staticTokenBearingBytes: 6_000,
  providerPayloadByteLimit: 12_000,
  maxOutputTokens: 2_000,
})

const lookup = (version: string, deployment: string) =>
  [SCENARIO, WRITER, ...AI_OPERATION_PROFILES].find(
    (profile) =>
      profile.profileVersion === version &&
      profile.providerDeploymentProfileVersion === deployment,
  )

const APPROVAL: AiTrialPolicyApproval = Object.freeze({
  policyVersion: 'reply-stage-trial-v1',
  propertyInteractiveCallsPerMinute: 12,
  propertyInteractiveActionsPerMinute: 6,
  account: Object.freeze({
    quotaKey: 'openai-main',
    usableTokensPerMinute: 4_000_000,
    reservedOutsideTokensPerMinute: 1_000_000,
  }),
  operations: Object.freeze([
    Object.freeze({
      operationProfileVersion: 'reply-scenario-v1',
      providerDeploymentProfileVersion: DEPLOYMENT,
      role: 'classifier' as const,
      firstWriterOperationProfileVersion: 'reply-suggestion-v3',
    }),
    Object.freeze({
      operationProfileVersion: 'reply-suggestion-v3',
      providerDeploymentProfileVersion: DEPLOYMENT,
      role: 'writer' as const,
    }),
    Object.freeze({
      operationProfileVersion: 'review-analysis-v3',
      providerDeploymentProfileVersion: DEPLOYMENT,
      role: 'legacy' as const,
    }),
    Object.freeze({
      operationProfileVersion: 'reply-suggestion-v2',
      providerDeploymentProfileVersion: DRAFT.providerDeploymentProfileVersion,
      role: 'legacy' as const,
    }),
  ]),
  untrackedDispatchAllowanceMillis: 150_000,
  maxDispatchAllowanceMillis: 70_000,
  cleanupLimit: 256,
})

describe('prepared account weights', () => {
  const operation = {
    operationProfileVersion: ANALYSIS.profileVersion,
    providerDeploymentProfileVersion: ANALYSIS.providerDeploymentProfileVersion,
    role: 'legacy' as const,
    weightTokens: 77_360,
  }
  const input = {
    operationProfileVersion: operation.operationProfileVersion,
    providerDeploymentProfileVersion: operation.providerDeploymentProfileVersion,
    providerId: 'openai' as const,
    providerPayloadByteCount: 1,
  }
  it('uses the serving v2 profile for both reserve checks', () => {
    expect(AI_LEGACY_REPLY_PROFILE_VERSION).toBe(REPLY_DRAFTING_V2_VERSIONS.operation)
  })
  it('measures at both limits and never drops the approved floor', () => {
    expect(preparedAiOperationTokenWeight(operation, input)).toBe(20_017)
    expect(
      preparedAiOperationTokenWeight(operation, {
        ...input,
        providerPayloadByteCount: 57_344,
      }),
    ).toBe(operation.weightTokens)
    expect(
      preparedAiOperationTokenWeight(
        { ...operation, approvedWeightTokens: 56_000 },
        input,
      ),
    ).toBe(56_000)
    expect(
      preparedAiOperationTokenWeight({ ...operation, weightTokens: 77_359 }, input),
    ).toBeUndefined()
    const unknown = { operationProfileVersion: 'missing' }
    expect(
      preparedAiOperationTokenWeight(
        { ...operation, ...unknown },
        { ...input, ...unknown },
      ),
    ).toBeUndefined()
  })
  it.each([
    { operationProfileVersion: 'reply-scenario-v1' },
    { providerDeploymentProfileVersion: 'elsewhere' },
    { providerId: 'anthropic' as const },
    ...[0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER, 57_345].map(
      (providerPayloadByteCount) => ({ providerPayloadByteCount }),
    ),
  ])('refuses mismatched or impossible measured cost %o', (override) => {
    expect(
      preparedAiOperationTokenWeight(operation, { ...input, ...override }),
    ).toBeUndefined()
  })
})

describe('account token budget', () => {
  it('does not split one provider account across unrelated policy labels', () => {
    expect(() =>
      buildAiAdmissionTrialPolicy({
        ...APPROVAL,
        account: { ...APPROVAL.account, quotaKey: 'second-unverified-label' },
      }),
    ).toThrow(/quota key/)
  })

  it.each([
    [1, 1],
    [2, 1],
    [2, 2],
    [3, 1],
    [12, 1],
  ])(
    'rejects %i calls and %i actions when a protected draft would disable on-demand analysis',
    (calls, actions) => {
      expect(() =>
        buildAiAdmissionTrialPolicy({
          ...APPROVAL,
          propertyInteractiveCallsPerMinute: calls,
          propertyInteractiveActionsPerMinute: actions,
          account: { ...APPROVAL.account, interactiveReserveTokens: 850_000 },
        }),
      ).toThrow(/interactive reserve/)
    },
  )

  it('leaves room for background stages and protects a higher approved legacy draft', () => {
    const account = { ...APPROVAL.account, interactiveReserveTokens: 850_000 }
    expect(() =>
      buildAiAdmissionTrialPolicy({
        ...APPROVAL,
        account: { ...account, usableTokensPerMinute: 930_000 },
      }),
    ).toThrow(/interactive reserve/)
    expect(() =>
      buildAiAdmissionTrialPolicy({
        ...APPROVAL,
        account,
        operations: APPROVAL.operations.map((op) =>
          op.operationProfileVersion === DRAFT.profileVersion
            ? { ...op, approvedWeightTokens: 880_000 }
            : op,
        ),
      }),
    ).toThrow(/interactive reserve/)
  })

  it('protects a complete manager reply and still leaves room for background work', () => {
    const resolve = (interactiveReserveTokens: number) =>
      buildAiAdmissionTrialPolicy({
        ...APPROVAL,
        account: { ...APPROVAL.account, interactiveReserveTokens },
      })
    for (const invalid of [-1, 0, 130_000, 850_000.5, 3_999_999, NaN]) {
      expect(() => resolve(invalid)).toThrow(/interactive reserve/)
    }
    expect(resolve(850_000).account.interactiveReserveTokens).toBe(850_000)
  })

  it('covers the registered writer developer examples as well as schema, guest data and generation', () => {
    const policy = buildAiAdmissionTrialPolicy(APPROVAL)
    const actual = registered('reply-suggestion-v3')
    expect(policy.operations[1]!.weightTokens).toBe(
      actual.staticTokenBearingBytes +
        actual.providerPayloadByteLimit +
        2048 +
        actual.maxOutputTokens,
    )
  })
  it('does not trust an approval that labels a classifier as a writer to avoid headroom', () => {
    const operations = APPROVAL.operations.map((op) =>
      op.role === 'classifier'
        ? {
            ...op,
            role: 'writer' as const,
            firstWriterOperationProfileVersion: undefined,
          }
        : op,
    )
    expect(() => buildAiAdmissionTrialPolicy({ ...APPROVAL, operations })).toThrow(
      /classifier/,
    )
  })
  it('weighs a call as every static and payload byte read as an input token plus all output', () => {
    expect(aiOperationTokenWeight(ANALYSIS)).toBe(
      ANALYSIS.staticTokenBearingBytes +
        ANALYSIS.providerPayloadByteLimit +
        ANALYSIS.maxOutputTokens,
    )
    expect(aiOperationTokenWeight(SCENARIO)).toBe(12_000)
  })

  it('takes the higher approved weight and never a lower one', () => {
    expect(aiOperationTokenWeight(SCENARIO, 15_000)).toBe(15_000)
    expect(aiOperationTokenWeight(SCENARIO, 5_000)).toBe(12_000)
    expect(() => aiOperationTokenWeight(SCENARIO, -1)).toThrow(RangeError)
    expect(() =>
      aiOperationTokenWeight({ ...SCENARIO, providerPayloadByteLimit: Number.NaN }),
    ).toThrow(RangeError)
  })

  it('finds a registered operation only under its own deployment', () => {
    const analysisDeployment = ANALYSIS.providerDeploymentProfileVersion
    const otherDeployment =
      analysisDeployment === 'private-beta-global-v2'
        ? 'private-beta-global-v3'
        : 'private-beta-global-v2'
    expect(registeredAiOperationProfile('review-analysis-v3', analysisDeployment)).toBe(
      ANALYSIS,
    )
    expect(registeredAiOperationProfile('review-analysis-v3', otherDeployment)).toBe(
      undefined,
    )
    expect(registeredAiOperationProfile('reply-suggestion-v9', DEPLOYMENT)).toBe(
      undefined,
    )
  })

  it('builds a coherent policy whose weights come from the registered profiles', () => {
    const policy = buildAiAdmissionTrialPolicy(APPROVAL, lookup)

    expect(aiAdmissionTrialPolicyProblems(policy)).toEqual([])
    const weightOf = (version: string) =>
      policy.operations.find((operation) => operation.operationProfileVersion === version)
        ?.weightTokens
    expect(weightOf('reply-scenario-v1')).toBe(12_000)
    expect(weightOf('reply-suggestion-v3')).toBe(22_048)
    expect(weightOf('review-analysis-v3')).toBe(aiOperationTokenWeight(ANALYSIS))
    expect(weightOf('reply-suggestion-v2')).toBe(aiOperationTokenWeight(DRAFT))
    // A caller that names no operation is held at the heaviest legacy weight.
    expect(policy.unprofiledWeightTokens).toBe(
      Math.max(aiOperationTokenWeight(ANALYSIS), aiOperationTokenWeight(DRAFT)),
    )
    expect(Object.isFrozen(policy)).toBe(true)
    expect(Object.isFrozen(policy.operations[0])).toBe(true)
  })

  it('uses an approved weight above the derived one', () => {
    const policy = buildAiAdmissionTrialPolicy(
      {
        ...APPROVAL,
        operations: APPROVAL.operations.map((operation) =>
          operation.operationProfileVersion === 'reply-scenario-v1'
            ? { ...operation, approvedWeightTokens: 30_000 }
            : operation,
        ),
      },
      lookup,
    )
    expect(policy.operations[0]?.weightTokens).toBe(30_000)
  })

  it('refuses an operation the server has not registered under that deployment', () => {
    expect(() =>
      buildAiAdmissionTrialPolicy(
        {
          ...APPROVAL,
          operations: APPROVAL.operations.map((operation) => ({
            ...operation,
            providerDeploymentProfileVersion: 'private-beta-global-v9',
          })),
        },
        lookup,
      ),
    ).toThrow(/not registered/)
  })

  it('refuses a policy whose account share has no evidence of outside traffic', () => {
    expect(() =>
      buildAiAdmissionTrialPolicy(
        {
          ...APPROVAL,
          account: { ...APPROVAL.account, reservedOutsideTokensPerMinute: Number.NaN },
        },
        lookup,
      ),
    ).toThrow(/account share/)
  })

  it('refuses a policy whose legacy work is not all named', () => {
    expect(() =>
      buildAiAdmissionTrialPolicy(
        {
          ...APPROVAL,
          operations: APPROVAL.operations.filter(
            (operation) => operation.operationProfileVersion !== 'reply-suggestion-v2',
          ),
        },
        lookup,
      ),
    ).toThrow(/legacy operation reply-suggestion-v2/)
  })

  it('builds from the real registry by default', () => {
    expect(() =>
      buildAiAdmissionTrialPolicy({
        ...APPROVAL,
        operations: APPROVAL.operations.filter(
          (operation) => operation.role === 'legacy',
        ),
      }),
    ).not.toThrow()
  })
})
