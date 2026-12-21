import { REPLY_DRAFTING_V3 } from '../domain/reply-drafting-v3'
import type { ReplyLanguageDetector } from '#/shared/ai-reply-language-verifier'
import { generateKeyPairSync } from 'node:crypto'
import {
  REPLY_TRIAL_NOW,
  syntheticStagePolicy,
} from '../ai-gateway/reply-stage.test-fixtures'
import type { AiRuntimePolicy } from '../merchant-ai-notice/ai-runtime-capability-contract'
import { createAiGatewayRoutePreparer } from './route-preparer'
import { createOpenAiConnector } from './openai-connector'
import {
  openAiAdapterRegistry,
  openAiPreparationRegistry,
} from './provider-registry.test-fixtures'
import { admitForTest } from './execution-admission.test-fixtures'
import { createAiEgressGatewayService } from './service'
import type { AiAdmissionClient } from './contracts'
import type { AiSettlementOutcome } from '../ai-gateway/ai-internal-transport-contract'
import { receipt } from '../ai-gateway/ai-gateway-transport-contract.test-fixtures'

const keys = generateKeyPairSync('ed25519')
export const trialPublicKeys = new Map([['trial', keys.publicKey]])

export function trialPreparer(
  language = 'en',
  now = () => REPLY_TRIAL_NOW,
  runtimePolicy: AiRuntimePolicy | undefined = syntheticStagePolicy,
  detector?: ReplyLanguageDetector,
) {
  return createAiGatewayRoutePreparer({
    safetyIdentifierKey: Buffer.alloc(32, 8),
    provenanceKid: 'trial',
    provenancePrivateKey: keys.privateKey,
    replyLanguageDetector: detector ?? {
      detect: () => ({ language, probability: 1, reliable: true }),
    },
    now,
    runtimePolicy,
    providers: openAiPreparationRegistry(),
  })
}

export const exhaustedWriter = Symbol('writer output token cap')
export function syntheticProviderResponse(answer: unknown, known = true) {
  const exhausted = answer === exhaustedWriter
  const outputTokens = exhausted ? REPLY_DRAFTING_V3.writer.outputTokens : 20
  return Response.json({
    id: 'test-response',
    object: 'response',
    model: 'gpt-6-luna',
    status: exhausted ? 'incomplete' : 'completed',
    ...(exhausted ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    error: null,
    output: [
      {
        id: 'sample',
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [
          {
            type: 'output_text',
            text: exhausted ? '{"replyText":"We are so' : JSON.stringify(answer),
            annotations: [],
          },
        ],
      },
    ],
    ...(known
      ? {
          usage: {
            input_tokens: 100,
            output_tokens: outputTokens,
            total_tokens: 100 + outputTokens,
          },
        }
      : {}),
  })
}

export function trialService(
  options: Readonly<{
    answer: unknown
    language?: string
    detector?: ReplyLanguageDetector
    runtimePolicy?: AiRuntimePolicy
    now?: () => number
    afterSend?: () => Promise<void>
    beforeAuthorize?: () => void
    beforeSettle?: () => void
    known?: boolean
    admission?: AiAdmissionClient
  }>,
) {
  const now = options.now ?? (() => REPLY_TRIAL_NOW)
  const sent: string[] = []
  const settlements: AiSettlementOutcome[] = []
  const connector = createOpenAiConnector({
    apiKey: 'trial-only',
    now,
    outboundFetch: async (_url, init) => {
      sent.push(Buffer.from(init!.body as Uint8Array).toString())
      await options.afterSend?.()
      return syntheticProviderResponse(options.answer, options.known)
    },
  })
  const gateway = createAiEgressGatewayService({
    now,
    providers: openAiAdapterRegistry(connector),
    preparer: trialPreparer(
      options.language,
      now,
      options.runtimePolicy,
      options.detector,
    ),
    admission: options.admission ?? {
      authorize: async (descriptor) => {
        options.beforeAuthorize?.()
        return {
          status: 'authorized',
          admission: admitForTest(descriptor, {
            issuedAtEpochMillis: now(),
            replyTokenExpiresAtEpochMillis: null,
            replyDraftExpiresAtEpochMillis: null,
          }),
        }
      },
      settle: async (admission, outcome) => {
        options.beforeSettle?.()
        settlements.push(outcome)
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
          },
        }
      },
    },
  })
  return { gateway, sent, settlements }
}
