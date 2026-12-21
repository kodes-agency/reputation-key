import type { ReviewAnalysisSourceInput } from '#/contexts/ai/execution/ai-inprocess.port.server'
import {
  createAiHandlerHarness,
  useAiHandlerDatabase,
} from '#/contexts/ai/infrastructure/testing/handler-harness.test-fixtures'
const handlerDatabase = useAiHandlerDatabase()
// The review analysis use case under the v3 contract, the one the live runtime
// catalogue selects since the switch-on (2026-10-30), using synthetic text and a
// fake provider. The skeleton shared by every contract is covered in
// analyze-review-event.integration.test.ts.

import { parseAiGatewayRouteRequest } from '#/shared/ai-gateway/ai-gateway-transport-contract'
import {
  AI_REVIEW_LANGUAGE_ICU_VERSION,
  AI_REVIEW_LANGUAGE_UNICODE_VERSION,
} from '#/shared/ai-review-language-catalogue'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { AI_REVIEW_LANGUAGE_REGION_NODE_VERSION } from '#/shared/generated/ai-review-language-canonical-regions-v1'
import {
  REVIEW_ANALYSIS_NORMALIZATION_DIGEST,
  REVIEW_ANALYSIS_NORMALIZATION_VERSION,
} from '#/shared/analysis/normalizer'
import { resolveReviewPropertyContext } from '#/shared/analysis/review-vocabulary-hints'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiOperationId } from '../domain/types'
import type { AiProviderChoicePort } from './ai-provider-choice.port.server'
import {
  AI_ANALYSIS_OPERATION_HORIZON_MILLIS,
  createAnalyzeReviewEvent,
  type AnalyzeReviewEventDependencies,
} from './analyze-review-event.server'

const ACTUAL_VERSIONS = process.versions
beforeEach(() => {
  Object.defineProperty(process, 'versions', {
    value: {
      ...process.versions,
      node: AI_REVIEW_LANGUAGE_REGION_NODE_VERSION,
      icu: AI_REVIEW_LANGUAGE_ICU_VERSION,
      unicode: AI_REVIEW_LANGUAGE_UNICODE_VERSION.replace(/\.0$/u, ''),
    },
    configurable: true,
    writable: false,
    enumerable: true,
  })
})
afterEach(() => {
  Object.defineProperty(process, 'versions', {
    value: ACTUAL_VERSIONS,
    configurable: true,
    writable: false,
    enumerable: true,
  })
})

const NOW = Date.parse('2026-10-20T12:00:00.000Z')
const ORGANIZATION_ID = organizationId('ai-analysis-v3-workflow-test')
const PROPERTY_ID = propertyId('72000000-0000-4000-8000-000000000101')
const REVIEW_ID = reviewId('72000000-0000-4000-8000-000000000102')
const OPERATION_ID = '72000000-0000-4000-8000-000000000103' as AiOperationId
const PERMIT_ID = '72000000-0000-4000-8000-000000000104'
const LINEAGE_ID = '72000000-0000-4000-8000-000000000105'
const SHA = 'a'.repeat(64)

const input = Object.freeze({
  organizationId: ORGANIZATION_ID,
  propertyId: PROPERTY_ID,
  reviewId: REVIEW_ID,
  sourceEpoch: 2,
  sourceRevision: 5,
  analysisSequence: 7,
  eventEnvelopeId: '72000000-0000-4000-8000-000000000106',
  disposition: 'pending' as const,
  eventRecordedAtEpochMillis: NOW,
  operationHorizonMillis: AI_ANALYSIS_OPERATION_HORIZON_MILLIS,
})

const PROVIDER_LINEAGE = Object.freeze({
  providerId: 'openai' as const,
  model: 'synthetic-model-2026-10-01',
  requestProfileVersion: 'synthetic-request-profile-v1',
  requestProfileDigest: '1'.repeat(64),
})

const SENTENCES = Object.freeze([
  Object.freeze({ number: 1, text: 'The room was lovely.' }),
  Object.freeze({ number: 2, text: 'Check-in took an hour.' }),
  Object.freeze({ number: 3, text: 'Nobody answered the phone!' }),
])

function gatewayAnswer(
  answer: Readonly<{
    sentiment: 'positive' | 'neutral' | 'negative' | 'mixed'
    mentions: readonly Readonly<Record<string, unknown>>[]
    urgent: Readonly<{ reason: string }> | null
  }>,
  flags: readonly string[] = [],
) {
  return {
    contract: 'review-analysis-v3' as const,
    answer,
    normalization: {
      version: REVIEW_ANALYSIS_NORMALIZATION_VERSION,
      digest: REVIEW_ANALYSIS_NORMALIZATION_DIGEST,
      flags,
      droppedMentionCount: 0,
    },
  }
}

const SLOW_CHECK_IN = Object.freeze({
  topic: 'speed_waiting',
  polarity: 'negative',
  strength: 'clear',
  thing: 'check-in',
  issue: 'slow',
  sentences: [2],
  names_person: null,
})

const LOVELY_ROOM = Object.freeze({
  topic: 'facilities_equipment',
  polarity: 'positive',
  strength: 'mild',
  thing: 'room',
  issue: 'lovely',
  sentences: [1],
  names_person: null,
})

async function harness(
  options: Readonly<{
    result?: unknown
    rating?: 1 | 2 | 3 | 4 | 5
    sentences?: typeof SENTENCES | undefined
    runtimeProfile?: string
    providerDeployment?: string
    /** The notice the Property's consent was recorded under. Defaults to the served one. */
    consentNotice?: Readonly<{ noticeVersion: string; noticeDigest: string }>
    choice?: Awaited<ReturnType<AiProviderChoicePort['chooseForReviewAnalysis']>>
    stored?: boolean
    category?: string | null
  }> = {},
) {
  const persistence = await createAiHandlerHarness(handlerDatabase(), {
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    operationId: OPERATION_ID,
    permitId: PERMIT_ID,
    lineageId: LINEAGE_ID,
    now: NOW,
    capability: 'review_analysis',
    consentNotice: options.consentNotice,
    runtimeProfile: options.runtimeProfile,
    providerDeployment: options.providerDeployment,
  })
  const { claim, recordFailure, markDelivered } = persistence.operations
  const storeAnalysisV3 = vi.fn(async (_request: unknown) => {
    if (options.stored === false) return false
    await persistence.patchOperation({ state: 'succeeded_pending_delivery' })
    return true
  })
  const applyReviewAnalysis = vi.fn(async () => ({
    status: 'applied' as const,
    aggregateRevision: 4,
  }))
  const advanceWithoutAnalysis = vi.fn(async () => ({
    status: 'applied' as const,
    aggregateRevision: 4,
  }))
  // The live gateway serves a v3 binding (`parseAiGatewayRouteRequest` accepts the
  // request the use case builds: a test below parses it), so the mock reads what
  // the use case put in the request and answers.
  const analyzeReview = vi.fn(async (request: ReviewAnalysisSourceInput) => {
    const admission = await persistence.settleProviderOperation(request.operationId)
    if (!admission.ok) throw new Error('synthetic provider budget refused')
    return {
      route: 'review-analysis' as const,
      status: 'success' as const,
      result:
        options.result ??
        gatewayAnswer({ sentiment: 'mixed', mentions: [SLOW_CHECK_IN], urgent: null }),
      settlementReceipt: {
        version: 'ai-settlement-receipt-v1' as const,
        operationId: request.operationId,
        permitId: request.permitId,
        attemptNumber: request.attemptNumber,
        disposition: 'success' as const,
        reportedDisposition: 'success' as const,
        providerRetryable: false,
        usageKnown: true,
        inputTokens: 300,
        cachedInputTokens: 0,
        outputTokens: 80,
        reasoningTokens: 0,
        costMicros: 42,
        settledAtEpochMillis: NOW + 1_000,
        settlementState: 'settled' as const,
      },
    }
  })
  const readForAi = vi.fn(async (_request: unknown) => ({
    status: 'available' as const,
    observation: {
      kind: 'review' as const,
      reviewId: REVIEW_ID,
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_ID,
      text: 'The room was lovely. Check-in took an hour. Nobody answered the phone!',
      ...(options.sentences === undefined && 'sentences' in options
        ? {}
        : { sentences: options.sentences ?? SENTENCES }),
      rating: options.rating ?? 2,
      languageCode: 'en-US',
      reviewedAtEpochMillis: NOW - 1_000,
      contentExpiresAtEpochMillis: NOW + 60_000,
      sourceEpoch: 2,
      sourceRevision: 5,
      analysisSequence: 7,
    },
  }))
  const chooseForReviewAnalysis = vi.fn(
    async () =>
      options.choice ?? { status: 'chosen' as const, lineage: PROVIDER_LINEAGE },
  )
  const readGooglePrimaryCategory = vi.fn(async () =>
    options.category === undefined ? 'Hotel' : options.category,
  )
  const dependencies = {
    vocabularyContext: { readGooglePrimaryCategory },
    providerChoice: { chooseForReviewAnalysis },
    authorization: persistence.authorization,
    control: persistence.control,
    inference: { analyzeReview, generateReply: vi.fn() },
    operations: persistence.operations,
    outputs: { storeAnalysisV3 },
    aggregates: { applyReviewAnalysis, advanceWithoutAnalysis },
    admission: {
      acquire: vi.fn(async () => ({
        ok: true as const,
        admissionId: 'admission-1',
        expiresAtEpochMillis: NOW + 90_000,
      })),
      release: vi.fn(async () => {}),
    },
    reviewEvents: {
      consumeNext: vi.fn(async () => ({
        status: 'accepted' as const,
        consumedSequence: 7,
        terminalAnalysisSequence: 6,
      })),
    },
    reviewSources: {
      readForAi,
      readReplyStateRevision: vi.fn(),
      assertCurrent: vi.fn(),
    },
    processingProfiles: {
      readForAi: vi.fn(async () => ({
        status: 'available' as const,
        profile: {
          organizationId: ORGANIZATION_ID,
          propertyId: PROPERTY_ID,
          countryCode: 'US',
          timezone: 'America/New_York',
          processingRegion: 'global' as const,
          routingPolicyVersion: 1,
          sourceEpoch: 2,
          profileVersion: 3,
          lifecycleState: 'active' as const,
        },
      })),
      refreshForAi: vi.fn(),
    },
    subjectHmac: {
      sign: vi.fn(() => ({ digest: SHA, keyVersion: 'ai-subject-hmac-v1' })),
    },
    nowEpochMillis: () => NOW,
  } as unknown as AnalyzeReviewEventDependencies
  return {
    persistence,
    analyze: createAnalyzeReviewEvent(dependencies),
    admission: dependencies.admission,
    mocks: {
      claim,
      analyzeReview,
      storeAnalysisV3,
      applyReviewAnalysis,
      advanceWithoutAnalysis,
      markDelivered,
      recordFailure,
      readForAi,
      chooseForReviewAnalysis,
      readGooglePrimaryCategory,
    },
  }
}

describe('the review analysis use case under the v3 contract', () => {
  it('passes only its own prepared binding and confirms a completed analysis', async () => {
    const { analyze, mocks, admission } = await harness()
    const bindPrepared = vi.fn(async () => true)
    vi.mocked(admission.acquire).mockResolvedValueOnce({
      ok: true,
      admissionId: 'bound-analysis',
      expiresAtEpochMillis: NOW + 90_000,
      bindExecution: () => bindPrepared,
    })
    expect(await analyze(input)).toEqual({ status: 'completed' })
    expect(mocks.analyzeReview).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(AbortSignal),
      bindPrepared,
    )
    expect(admission.release).toHaveBeenCalledExactlyOnceWith({
      admissionId: 'bound-analysis',
      dispatch: { sentAtEpochMillis: NOW },
    })
  })

  it('sends a request the live gateway transport accepts: the catalogue serves it', async () => {
    const { analyze, mocks } = await harness()

    expect(await analyze(input)).toEqual({ status: 'completed' })

    const request = mocks.analyzeReview.mock.calls[0]?.[0]
    expect(() => parseAiGatewayRouteRequest(request)).not.toThrow()
  })

  it('claims the operation under the lineage v3 requires, calls the provider with the evidence request, and stores the derived analysis', async () => {
    const { analyze, mocks } = await harness()

    const result = await analyze(input)

    expect(result).toEqual({ status: 'completed' })
    const claim = mocks.claim.mock.calls[0]?.[0]
    expect(claim?.binding).toMatchObject({
      operationProfileVersion: 'review-analysis-v3',
      capabilityRuntimeProfileVersion: 'review-analysis-runtime-v2',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
    })
    expect(claim?.providerLineage).toEqual(PROVIDER_LINEAGE)
    expect(claim?.vocabularyHints).toEqual(
      resolveReviewPropertyContext('Hotel').hintIdentity,
    )
    expect(claim?.normalization).toEqual({
      version: REVIEW_ANALYSIS_NORMALIZATION_VERSION,
      digest: REVIEW_ANALYSIS_NORMALIZATION_DIGEST,
    })
    expect(mocks.readForAi.mock.calls[0]?.[0]).toMatchObject({ sentences: true })
    const request = mocks.analyzeReview.mock.calls[0]?.[0] as Record<string, unknown>
    expect(request).toMatchObject({
      provider: {
        id: 'openai',
        model: PROVIDER_LINEAGE.model,
        requestProfileVersion: PROVIDER_LINEAGE.requestProfileVersion,
        requestProfileDigest: PROVIDER_LINEAGE.requestProfileDigest,
      },
      propertyContext: resolveReviewPropertyContext('Hotel').propertyContext,
      source: { sentences: SENTENCES },
    })
    expect(mocks.storeAnalysisV3).toHaveBeenCalledTimes(1)
    expect(mocks.storeAnalysisV3.mock.calls[0]?.[0]).toMatchObject({
      providerCompletion: { modelSnapshot: PROVIDER_LINEAGE.model, inputTokens: 300 },
      derivative: {
        sentiment: 'mixed',
        attention: 'high',
        urgentReason: null,
        mentions: [
          {
            topic: 'speed_waiting',
            polarity: 'negative',
            strength: 'clear',
            thing: 'check-in',
            issue: 'slow',
            sentences: [2],
            namesPerson: null,
          },
        ],
        normalization: { flags: [], droppedMentionCount: 0 },
      },
    })
    expect(mocks.applyReviewAnalysis).toHaveBeenCalledTimes(1)
    expect(mocks.markDelivered).toHaveBeenCalledTimes(1)
  })

  it('uses served execution while retaining older runtime/deployment evidence unchanged', async () => {
    const { analyze, mocks } = await harness({
      runtimeProfile: 'review-analysis-runtime-v1',
      providerDeployment: 'private-beta-global-v1',
    })
    await expect(analyze(input)).resolves.toEqual({ status: 'completed' })
    expect(mocks.claim.mock.calls[0]?.[0].binding).toMatchObject({
      operationProfileVersion: 'review-analysis-v3',
      capabilityRuntimeProfileVersion: 'review-analysis-runtime-v2',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
    })
    expect(() =>
      parseAiGatewayRouteRequest(mocks.analyzeReview.mock.calls[0]?.[0]),
    ).not.toThrow()
  })

  it.each([
    {
      name: 'an Urgent reason makes the attention urgent',
      answer: {
        sentiment: 'negative' as const,
        mentions: [{ ...SLOW_CHECK_IN, topic: 'safety', thing: null, issue: null }],
        urgent: { reason: 'safety' },
      },
      rating: 1 as const,
      attention: 'urgent',
      urgentReason: 'safety',
    },
    {
      name: 'a mild complaint alone is medium',
      answer: {
        sentiment: 'mixed' as const,
        mentions: [{ ...SLOW_CHECK_IN, strength: 'mild' }, LOVELY_ROOM],
        urgent: null,
      },
      rating: 4 as const,
      attention: 'medium',
      urgentReason: null,
    },
    {
      name: 'a positive review with no mentions is low',
      answer: { sentiment: 'positive' as const, mentions: [], urgent: null },
      rating: 5 as const,
      attention: 'low',
      urgentReason: null,
    },
  ])('derives the attention with the v2 formula: $name', async (scenario) => {
    const { analyze, mocks } = await harness({
      result: gatewayAnswer(scenario.answer),
      rating: scenario.rating,
    })

    expect(await analyze(input)).toEqual({ status: 'completed' })

    expect(mocks.storeAnalysisV3.mock.calls[0]?.[0]).toMatchObject({
      derivative: {
        attention: scenario.attention,
        urgentReason: scenario.urgentReason,
      },
    })
  })

  it('records what the normalizer did on the stored analysis', async () => {
    const { analyze, mocks } = await harness({
      result: gatewayAnswer(
        { sentiment: 'negative', mentions: [SLOW_CHECK_IN], urgent: null },
        ['mentions_merged', 'sentence_refs_repaired'],
      ),
    })

    await analyze(input)

    expect(mocks.storeAnalysisV3.mock.calls[0]?.[0]).toMatchObject({
      derivative: {
        normalization: {
          flags: ['mentions_merged', 'sentence_refs_repaired'],
          droppedMentionCount: 0,
        },
      },
    })
  })

  // A notice that materially changes analysis requires renewal before claiming
  // work, even when the recorded runtime and deployment remain compatible.
  it.each([
    {
      name: 'the 2026-11-01 drafting-only notice',
      options: {
        consentNotice: {
          noticeVersion: 'merchant-ai-notice-2026-11-01.v1',
          noticeDigest:
            'e9574380fd1ba5f4b7bd7b9899bc5e6bdf371f9d9871584f33c5c1e6131290ef',
        },
      },
    },
    {
      name: 'the 2026-10-30 analysis notice',
      options: {
        consentNotice: {
          noticeVersion: 'merchant-ai-notice-2026-10-30.v1',
          noticeDigest:
            'dadad7b81dbda360678fc57f7265b104c7311cbc213f877f32306c53b4852a5e',
        },
      },
    },
    {
      name: 'the 2026-10-17 notice, in force until the switch-on',
      options: {
        consentNotice: {
          noticeVersion: 'merchant-ai-notice-2026-10-17.v1',
          noticeDigest:
            '2bcd2be15cbb81f324f9a9390ad00baff3ffbb25a6c0db8bff71fbb2b1b0975e',
        },
      },
    },
    {
      name: 'the 2026-09-15 notice, in force until the switch-on',
      options: {
        consentNotice: {
          noticeVersion: 'merchant-ai-notice-2026-09-15.v1',
          noticeDigest:
            '6c98ae3bb57b5b142afed1749a1b9f59be8d6ca7edaca3250e39055897289a9c',
        },
      },
    },
  ])(
    'does not serve a consent recorded under $name, and asks no provider',
    async (scenario) => {
      const { analyze, mocks } = await harness(scenario.options)

      expect(await analyze(input)).toEqual({ status: 'terminal' })

      expect(mocks.claim).not.toHaveBeenCalled()
      expect(mocks.analyzeReview).not.toHaveBeenCalled()
      expect(mocks.advanceWithoutAnalysis).toHaveBeenCalledWith(
        expect.objectContaining({
          dispositionCode: 'policy_disabled',
        }),
      )
    },
  )

  it.each([
    {
      name: 'the operator has chosen no provider',
      choice: {
        status: 'unavailable' as const,
        code: 'provider_selection_required' as const,
      },
      code: 'provider_selection_required',
    },
    {
      name: 'the chosen provider cannot take a call',
      choice: { status: 'unavailable' as const, code: 'provider_unavailable' as const },
      code: 'provider_unavailable',
    },
  ])('waits within the horizon when $name, and claims nothing', async (scenario) => {
    const { analyze, mocks } = await harness({ choice: scenario.choice })

    const result = await analyze(input)

    expect(result).toMatchObject({ status: 'retry', code: scenario.code })
    expect(mocks.claim).not.toHaveBeenCalled()
    expect(mocks.analyzeReview).not.toHaveBeenCalled()
  })

  it('keeps preparation refusals runnable past the horizon and resumes after recovery', async () => {
    const { analyze, mocks } = await harness({
      choice: { status: 'unavailable', code: 'provider_unavailable' },
    })
    const elapsed = {
      ...input,
      eventRecordedAtEpochMillis: NOW - input.operationHorizonMillis,
    }
    await expect(analyze(elapsed)).resolves.toMatchObject({
      status: 'retry',
      code: 'provider_unavailable',
    })
    expect(mocks.advanceWithoutAnalysis).not.toHaveBeenCalled()
    expect(mocks.applyReviewAnalysis).not.toHaveBeenCalled()
    expect(mocks.analyzeReview).not.toHaveBeenCalled()
    expect(mocks.claim).not.toHaveBeenCalled()
    mocks.chooseForReviewAnalysis.mockResolvedValueOnce({
      status: 'chosen',
      lineage: PROVIDER_LINEAGE,
    })
    await expect(analyze(elapsed)).resolves.toEqual({ status: 'completed' })
    expect(mocks.analyzeReview).toHaveBeenCalledOnce()
    expect(mocks.applyReviewAnalysis).toHaveBeenCalledOnce()
    expect(mocks.advanceWithoutAnalysis).not.toHaveBeenCalled()
  })

  it('waits when the source gave no numbered sentences', async () => {
    const { analyze, mocks } = await harness({ sentences: undefined })

    expect(await analyze(input)).toMatchObject({
      status: 'retry',
      code: 'sentences_unavailable',
    })
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('uses the generic hints for a Property with no category', async () => {
    const { analyze, mocks } = await harness({ category: null })

    await analyze(input)

    expect(mocks.claim.mock.calls[0]?.[0].vocabularyHints).toEqual(
      resolveReviewPropertyContext(null).hintIdentity,
    )
  })

  it('records a charged output_invalid when the gateway returns an answer that is not the normalized contract', async () => {
    const { analyze, mocks } = await harness({
      result: { sentiment: 'positive', mentions: [] },
    })

    expect(await analyze(input)).toEqual({ status: 'terminal' })

    expect(mocks.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: 'output_invalid',
        retryAtEpochMillis: null,
      }),
    )
    expect(mocks.storeAnalysisV3).not.toHaveBeenCalled()
  })

  it('reports a generation change when the store refuses the write', async () => {
    const { analyze, mocks } = await harness({ stored: false })

    expect(await analyze(input)).toEqual({ status: 'generation_changed' })

    expect(mocks.applyReviewAnalysis).not.toHaveBeenCalled()
    expect(mocks.markDelivered).not.toHaveBeenCalled()
  })
})
