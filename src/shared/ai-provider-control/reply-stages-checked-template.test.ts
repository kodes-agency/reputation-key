import { describe, expect, it } from 'vitest'
import {
  moneyDecision,
  moneyOutput,
  stageRequest,
  REPLY_TRIAL_NOW as START,
} from '../ai-gateway/reply-stage.test-fixtures'
import {
  replyStyleDigest,
  type AiGatewayRequest,
  type ReplyStageRequest,
} from '../ai-gateway/ai-gateway-transport-contract'
import type {
  AiSettlementOutcome,
  AiSettlementReceiptV1,
} from '../ai-gateway/ai-internal-transport-contract'
import { receipt } from '../ai-gateway/ai-gateway-transport-contract.test-fixtures'
import { REPLY_DRAFTING_V3 } from '../domain/reply-drafting-v3'
import { createOpenAiConnector } from './openai-connector'
import { openAiAdapterRegistry } from './provider-registry.test-fixtures'
import { admitForTest } from './execution-admission.test-fixtures'
import { createAiEgressGatewayService } from './service'
import { createSensitiveSourceLease } from './source-lease'
import { syntheticProviderResponse, trialPreparer } from './reply-stages.test-fixtures'

type Stage = 'classify' | 'write' | 'repair'
const WRITER_CAP = REPLY_DRAFTING_V3.writer.outputTokens
const CLASSIFIER_CAP = REPLY_DRAFTING_V3.classifier.outputTokens

/** A writer request whose style allows fewer words than the fixture body has. */
function tooLong(stage: Stage): ReplyStageRequest {
  const request = stageRequest(stage)
  if (!request.source.writer) return request
  request.source.writer.style.length.max = 15
  request.binding.replyDraftingV3 = {
    ...request.binding.replyDraftingV3!,
    styleDigest: replyStyleDigest(request.source.writer),
  }
  return request
}

function providerBody(
  extra: Record<string, unknown>,
  usage: Readonly<{ output: number }> = { output: 20 },
  content: unknown[] = [{ type: 'output_text', text: '{}', annotations: [] }],
) {
  return Response.json({
    id: 'test-response',
    object: 'response',
    model: 'gpt-6-luna',
    status: 'completed',
    error: null,
    output: [
      { id: 'sample', type: 'message', role: 'assistant', status: 'completed', content },
    ],
    usage: {
      input_tokens: 100,
      output_tokens: usage.output,
      total_tokens: 100 + usage.output,
    },
    ...extra,
  })
}

const truncated = (reason: string | undefined, output: number) =>
  providerBody({ status: 'incomplete', incomplete_details: { reason } }, { output }, [
    { type: 'output_text', text: '{"replyText":"We are so', annotations: [] },
  ])

async function run(
  request: ReplyStageRequest,
  options: Readonly<{
    respond: () => Response
    receipt?: (outcome: AiSettlementOutcome) => Partial<AiSettlementReceiptV1>
    settle?: 'denied'
    now?: () => number
    abort?: boolean
  }>,
) {
  const now = options.now ?? (() => START)
  const sent: string[] = []
  const settlements: AiSettlementOutcome[] = []
  const controller = new AbortController()
  const connector = createOpenAiConnector({
    apiKey: 'trial-only',
    now,
    outboundFetch: async (_url, init) => {
      sent.push(Buffer.from(init!.body as Uint8Array).toString())
      return options.respond()
    },
  })
  const gateway = createAiEgressGatewayService({
    now,
    providers: openAiAdapterRegistry(connector),
    preparer: trialPreparer('en', now),
    admission: {
      authorize: async (descriptor) => ({
        status: 'authorized',
        admission: admitForTest(descriptor, {
          issuedAtEpochMillis: now(),
          replyTokenExpiresAtEpochMillis: null,
          replyDraftExpiresAtEpochMillis: null,
        }),
      }),
      settle: async (admission, outcome) => {
        settlements.push(outcome)
        if (options.abort) controller.abort()
        if (options.settle === 'denied') return { status: 'denied', code: 'test' }
        const noSend = outcome.disposition === 'no_dispatch'
        return {
          status: 'settled',
          receipt: {
            ...receipt,
            ...outcome,
            operationId: admission.operationId,
            permitId: admission.permitId,
            attemptNumber: admission.attemptNumber,
            settledAtEpochMillis: now(),
            costMicros: noSend ? 0 : 42,
            settlementState: noSend
              ? 'released'
              : outcome.disposition === 'transport_ambiguous'
                ? 'ambiguous'
                : 'settled',
            ...options.receipt?.(outcome),
          },
        }
      },
    },
  })
  const lease = createSensitiveSourceLease<AiGatewayRequest>()
  lease.attachSource(structuredClone(request), (r) => r.source)
  const result = await gateway.execute(lease, controller.signal)
  return { result, sent, settlements }
}

describe('A checked template may follow only a settled, definitive, non-policy writer failure', () => {
  it('marks a first writer that failed only on a repairable style fault, beside its repair codes', async () => {
    const { result, sent } = await run(tooLong('write'), {
      respond: () => syntheticProviderResponse(moneyOutput),
    })
    expect(sent).toHaveLength(1)
    expect(result).toEqual({
      route: 'reply-suggestion',
      status: 'error',
      code: 'output_invalid',
      retryAfterEpochMillis: null,
      rewriteIssues: ['max_words'],
      checkedTemplateEligible: true,
    })
  })
  it('marks the one repair that failed only on style without asking for another repair', async () => {
    const { result } = await run(tooLong('repair'), {
      respond: () => syntheticProviderResponse(moneyOutput),
    })
    expect(result).toEqual({
      route: 'reply-suggestion',
      status: 'error',
      code: 'output_invalid',
      retryAfterEpochMillis: null,
      checkedTemplateEligible: true,
    })
  })
  it.each(['write', 'repair'] as const)(
    'marks a %s that ran out of its whole output budget',
    async (stage) => {
      const { result } = await run(stageRequest(stage), {
        respond: () => truncated('max_output_tokens', WRITER_CAP),
      })
      expect(result).toEqual({
        route: 'reply-suggestion',
        status: 'error',
        code: 'output_truncated',
        retryAfterEpochMillis: null,
        checkedTemplateEligible: true,
      })
    },
  )
  it.each(['write', 'repair'] as const)(
    'never marks a %s truncation below its output budget',
    async (stage) => {
      const { result } = await run(stageRequest(stage), {
        respond: () => truncated('max_output_tokens', WRITER_CAP - 1),
      })
      expect(result).toMatchObject({ status: 'error', code: 'output_truncated' })
      expect(result).not.toHaveProperty('checkedTemplateEligible')
    },
  )
  it.each(['write', 'repair'] as const)(
    'settles a content-filtered %s as a refusal without a checked template, even at the output limit',
    async (stage) => {
      const { result, settlements } = await run(stageRequest(stage), {
        respond: () => truncated('content_filter', WRITER_CAP),
      })
      expect(result).toEqual({
        route: 'reply-suggestion',
        status: 'error',
        code: 'provider_refused',
        retryAfterEpochMillis: null,
      })
      expect(settlements).toMatchObject([
        {
          disposition: 'provider_refused',
          reportedDisposition: 'provider_refused',
          usageKnown: true,
          providerRetryable: false,
          inputTokens: 100,
          outputTokens: WRITER_CAP,
        },
      ])
    },
  )
  it.each(['write', 'repair'] as const)(
    'never marks a %s with an unconfirmed reason for stopping at the output limit',
    async (stage) => {
      for (const reason of [undefined, 'unrecognized-stop-reason']) {
        const { result } = await run(stageRequest(stage), {
          respond: () => truncated(reason, WRITER_CAP),
        })
        expect(result).toEqual({
          route: 'reply-suggestion',
          status: 'error',
          code: 'output_truncated',
          retryAfterEpochMillis: null,
        })
      }
    },
  )
  it('withholds the writer fallback when a completed answer reports contradictory incomplete details', async () => {
    const { result } = await run(tooLong('write'), {
      respond: () =>
        providerBody(
          { incomplete_details: { reason: 'max_output_tokens' } },
          {
            output: WRITER_CAP,
          },
          [{ type: 'output_text', text: JSON.stringify(moneyOutput), annotations: [] }],
        ),
    })
    expect(result).toEqual({
      route: 'reply-suggestion',
      status: 'error',
      code: 'output_truncated',
      retryAfterEpochMillis: null,
    })
  })
  it.each(['write', 'repair'] as const)(
    'never marks a %s the provider refused, even with a refusal that also ran long',
    async (stage) => {
      for (const output of [20, WRITER_CAP]) {
        const { result } = await run(tooLong(stage), {
          respond: () =>
            providerBody({}, { output }, [
              { type: 'refusal', refusal: 'I cannot help with that.' },
            ]),
        })
        expect(result).toMatchObject({ status: 'error', code: 'provider_refused' })
        expect(result).not.toHaveProperty('checkedTemplateEligible')
        expect(result).not.toHaveProperty('rewriteIssues')
      }
    },
  )
  it.each(['write', 'repair'] as const)(
    'never marks a %s with unsafe, mixed, irrelevant or malformed output',
    async (stage) => {
      for (const answer of [
        {
          ...moneyOutput,
          replyText: moneyOutput.replyText + ' We will refund the charge.',
        },
        {
          ...moneyOutput,
          replyText: moneyOutput.replyText + ' Please call 212-555-0199.',
        },
        { ...moneyOutput, replyText: moneyOutput.replyText + ' We charged you twice.' },
        { ...moneyOutput, mainPoint: [1] },
        { ...moneyOutput, case: 'praise' },
        { ...moneyOutput, languageCode: 'es-Latn' },
        { replyText: 'missing fields' },
      ]) {
        const { result } = await run(tooLong(stage), {
          respond: () => syntheticProviderResponse(answer),
        })
        expect(result, JSON.stringify(answer)).toMatchObject({
          status: 'error',
          code: 'output_invalid',
        })
        expect(result).not.toHaveProperty('checkedTemplateEligible')
        expect(result).not.toHaveProperty('rewriteIssues')
      }
    },
  )
  it('never marks the classifier, whatever failed', async () => {
    for (const respond of [
      () => syntheticProviderResponse({ ...moneyDecision, primary: [] }),
      () => truncated('max_output_tokens', CLASSIFIER_CAP),
    ]) {
      const { result, sent } = await run(stageRequest('classify'), { respond })
      expect(sent).toHaveLength(1)
      expect(result).toMatchObject({ status: 'error' })
      expect(result).not.toHaveProperty('checkedTemplateEligible')
    }
  })
  it.each(['write', 'repair'] as const)(
    'never marks a %s failure that is unknown, stale, policy-stopped, cancelled, late or unsettled',
    async (stage) => {
      const cases: Parameters<typeof run>[1][] = [
        { respond: () => syntheticProviderResponse(moneyOutput, false) },
        { respond: () => new Response('busy', { status: 503 }) },
        { respond: () => new Response('slow down', { status: 429 }) },
        {
          respond: () => syntheticProviderResponse(moneyOutput),
          receipt: () => ({ disposition: 'source_stale', providerRetryable: false }),
        },
        {
          respond: () => syntheticProviderResponse(moneyOutput),
          receipt: () => ({ disposition: 'policy_denied', providerRetryable: false }),
        },
        {
          respond: () => truncated('max_output_tokens', WRITER_CAP),
          receipt: () => ({ disposition: 'source_stale', providerRetryable: false }),
        },
        { respond: () => syntheticProviderResponse(moneyOutput), settle: 'denied' },
        { respond: () => syntheticProviderResponse(moneyOutput), abort: true },
        {
          respond: () => syntheticProviderResponse(moneyOutput),
          receipt: () => ({ settlementState: 'ambiguous' }),
        },
      ]
      for (const options of cases) {
        const { result } = await run(tooLong(stage), options)
        expect(result.status).toBe('error')
        expect(result).not.toHaveProperty('checkedTemplateEligible')
      }
      let time = START
      const late = await run(tooLong(stage), {
        respond: () => syntheticProviderResponse(moneyOutput),
        now: () => time,
        receipt: () => {
          time += 70_000
          return {}
        },
      })
      expect(late.result).toMatchObject({ status: 'error', code: 'operation_ambiguous' })
      expect(late.result).not.toHaveProperty('checkedTemplateEligible')
    },
  )
  it('never marks a success', async () => {
    const { result } = await run(stageRequest('write'), {
      respond: () => syntheticProviderResponse(moneyOutput),
    })
    expect(result).toMatchObject({ status: 'success' })
    expect(result).not.toHaveProperty('checkedTemplateEligible')
  })
})
