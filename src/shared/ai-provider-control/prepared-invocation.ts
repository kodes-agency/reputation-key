import type { BindPreparedCapacity } from './contracts'
import { isDeepStrictEqual } from 'node:util'
import type { PreparedInvocationBase } from './provider-contracts'
import { replyStageProfile } from '#/shared/domain/reply-drafting-v3'
import { createHash } from 'node:crypto'
import {
  aiAdmissionDescriptorSchema,
  type AiAdmissionDescriptorV1,
} from '#/shared/ai-gateway/ai-internal-transport-contract'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import {
  OPENAI_PROMPT_VERSIONS,
  type AiGatewayRoute,
  type ClosedOpenAiRequest,
} from '#/shared/ai-provider-profile/ai-openai-request-contract'
import { assertClosedJsonAndFreeze } from '#/shared/json/closed-json-contract'
export { buildClosedOpenAiRequest } from '#/shared/ai-provider-profile/ai-openai-request-contract'

const PREPARED_AI_INVOCATION_BRAND_VALUE = true as const
const preparedAiInvocationBrand: unique symbol = Symbol('PreparedAiInvocation')
export type PreparedAiInvocation = Readonly<{
  descriptor: AiAdmissionDescriptorV1
  sdkRequest: ClosedOpenAiRequest
  canonicalProviderBytes: Uint8Array
  [preparedAiInvocationBrand]: true
}>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const TOKEN = /^[a-z0-9][a-z0-9._-]*$/
const SOURCE_DOMAIN = 'ai-source-v1\0'
const PREPARED_DOMAIN = 'ai-prepared-v1\0'
const CACHE_DOMAIN = 'ai-cache-shard-v1\0'
const CLIENT_REQUEST_ID_DOMAIN = 'repkey-openai-client-request-id-v1\0'

export type DerivedDescriptorFacts = Pick<
  AiAdmissionDescriptorV1,
  | 'sourceDigest'
  | 'preparedDigest'
  | 'sourceByteCount'
  | 'preparedByteCount'
  | 'providerPayloadByteCount'
  | 'promptCacheShard'
>

function uuidBytes(value: string): Buffer {
  if (!UUID.test(value)) throw new TypeError('Invalid canonical UUID')
  return Buffer.from(value.replaceAll('-', ''), 'hex')
}

function uint16(value: number): Buffer {
  if (!Number.isSafeInteger(value) || value < 0 || value > 65_535) {
    throw new TypeError('Value exceeds uint16')
  }
  const bytes = Buffer.allocUnsafe(2)
  bytes.writeUInt16BE(value)
  return bytes
}

function sha256(domain: string, bytes: Uint8Array): string {
  return createHash('sha256').update(domain, 'utf8').update(bytes).digest('hex')
}

export function computePromptCacheShard(
  input: Readonly<{
    operationId: string
    route: AiGatewayRoute
    promptVersion: string
  }>,
): number {
  if (!TOKEN.test(input.route) || !TOKEN.test(input.promptVersion)) {
    throw new TypeError('Invalid cache shard token')
  }
  const routeBytes = Buffer.from(input.route, 'utf8')
  const promptBytes = Buffer.from(input.promptVersion, 'utf8')
  const digest = createHash('sha256')
    .update(CACHE_DOMAIN, 'utf8')
    .update(uuidBytes(input.operationId))
    .update(uint16(routeBytes.byteLength))
    .update(routeBytes)
    .update(uint16(promptBytes.byteLength))
    .update(promptBytes)
    .digest()
  return digest[31]! & 0x0f
}

export function deriveOpenAiClientRequestId(permitId: string): `rk_ai_${string}` {
  const digest = createHash('sha256')
    .update(CLIENT_REQUEST_ID_DOMAIN, 'utf8')
    .update(uuidBytes(permitId))
    .digest('base64url')
  return `rk_ai_${digest}`
}

export type PreparedInvocationTraceStage =
  | 'source'
  | 'provider_payload'
  | 'prepared_request'
  | 'descriptor'

/**
 * The provider-neutral tail of preparing an invocation. A provider supplies the
 * one content field that must equal the canonical payload, its cache-shard fact,
 * and any provider-specific descriptor check; this function owns the digests
 * and limits shared by every adapter.
 */
export function finalizePreparedProviderInvocation<Invocation>(
  input: Readonly<{
    sourceBytes: Uint8Array
    providerPayload: unknown
    sdkRequest: unknown
    providerPayloadContent: string
    payloadMismatchMessage: string
    derivePromptCacheShard(): number
    validateDescriptor?(descriptor: AiAdmissionDescriptorV1): void
    createDescriptor: (facts: DerivedDescriptorFacts) => AiAdmissionDescriptorV1
    createInvocation(
      descriptor: AiAdmissionDescriptorV1,
      canonicalProviderBytes: Uint8Array,
    ): Invocation
    traceStage?: (stage: PreparedInvocationTraceStage) => void
  }>,
): Invocation {
  if (input.sourceBytes.byteLength < 1) throw new TypeError('AI source bytes are empty')
  input.traceStage?.('source')
  const sourceDigest = sha256(SOURCE_DOMAIN, input.sourceBytes)
  assertClosedJsonAndFreeze(input.providerPayload, 'Prepared AI value')
  const canonicalProviderPayload = canonicalizeRfc8785(input.providerPayload)
  const providerPayloadBytes = Buffer.from(canonicalProviderPayload, 'utf8')
  let canonicalProviderBytes: Buffer | null = null
  let ownershipTransferred = false
  try {
    if (input.providerPayloadContent !== canonicalProviderPayload) {
      throw new TypeError(input.payloadMismatchMessage)
    }
    input.traceStage?.('provider_payload')
    assertClosedJsonAndFreeze(input.sdkRequest, 'Prepared AI value')
    const canonicalRequestBytes = Buffer.from(
      canonicalizeRfc8785(input.sdkRequest),
      'utf8',
    )
    canonicalProviderBytes = canonicalRequestBytes
    const preparedDigest = sha256(PREPARED_DOMAIN, canonicalRequestBytes)
    input.traceStage?.('prepared_request')
    const promptCacheShard = input.derivePromptCacheShard()
    const facts: DerivedDescriptorFacts = Object.freeze({
      sourceDigest,
      preparedDigest,
      sourceByteCount: input.sourceBytes.byteLength,
      preparedByteCount: canonicalRequestBytes.byteLength,
      providerPayloadByteCount: providerPayloadBytes.byteLength,
      promptCacheShard,
    })
    const descriptor = aiAdmissionDescriptorSchema.parse(input.createDescriptor(facts))
    for (const [field, expected] of Object.entries(facts)) {
      if (descriptor[field as keyof DerivedDescriptorFacts] !== expected) {
        throw new TypeError(`Prepared AI descriptor changed derived field: ${field}`)
      }
    }
    if (
      facts.sourceByteCount > descriptor.limits.sourceBytes ||
      facts.providerPayloadByteCount > descriptor.limits.providerPayloadBytes ||
      facts.preparedByteCount > descriptor.limits.preparedRequestBytes
    ) {
      throw new TypeError('Prepared AI request exceeds its route profile limits')
    }
    input.validateDescriptor?.(descriptor)
    input.traceStage?.('descriptor')
    const invocation = input.createInvocation(descriptor, canonicalRequestBytes)
    ownershipTransferred = true
    return invocation
  } finally {
    providerPayloadBytes.fill(0)
    if (!ownershipTransferred) canonicalProviderBytes?.fill(0)
  }
}

type CapacityEvidence = Parameters<BindPreparedCapacity>[0]
const prepared = new WeakMap<PreparedInvocationBase, Omit<CapacityEvidence, 'signal'>>()
const issued = new WeakSet<CapacityEvidence>()

function capacityOf(descriptor: AiAdmissionDescriptorV1) {
  if (descriptor.subjectKind !== 'property') return null
  return {
    organizationId: descriptor.organizationId,
    propertyId: descriptor.propertyId,
    operationId: descriptor.operationId,
    permitId: descriptor.permitId,
    operationProfileVersion: descriptor.binding.operationProfileVersion,
    providerDeploymentProfileVersion: descriptor.binding.providerDeploymentProfileVersion,
    providerId: 'openai' as const,
    providerPayloadByteCount: descriptor.providerPayloadByteCount,
  }
}

/** Only an invocation produced by the checked OpenAI builder can attest its
 * bytes. Neither a copied proof nor a second use of its invocation is valid. */
export async function bindPreparedRequest(
  invocation: PreparedInvocationBase,
  signal: AbortSignal,
  bind: BindPreparedCapacity,
): Promise<boolean> {
  const snapshot = prepared.get(invocation)
  prepared.delete(invocation)
  if (!snapshot || signal.aborted) return false
  const { descriptor, canonicalProviderBytes } = invocation
  if (
    !isDeepStrictEqual(snapshot, capacityOf(descriptor)) ||
    sha256(PREPARED_DOMAIN, canonicalProviderBytes) !== descriptor.preparedDigest
  )
    return false
  const evidence = Object.freeze({ ...snapshot, signal })
  const cancelled = Promise.withResolvers<boolean>()
  const stop = () => cancelled.resolve(false)
  signal.addEventListener('abort', stop, { once: true })
  issued.add(evidence)
  try {
    return await Promise.race([bind(evidence), cancelled.promise])
  } catch {
    return false
  } finally {
    issued.delete(evidence)
    signal.removeEventListener('abort', stop)
  }
}

export function consumePreparedCapacity(evidence: CapacityEvidence): boolean {
  return issued.delete(evidence) && !evidence.signal.aborted
}

export function createPreparedAiInvocation(
  input: Readonly<{
    sourceBytes: Uint8Array
    providerPayload: unknown
    sdkRequest: ClosedOpenAiRequest
    createDescriptor: (facts: DerivedDescriptorFacts) => AiAdmissionDescriptorV1
    traceStage?: (stage: PreparedInvocationTraceStage) => void
  }>,
): PreparedAiInvocation {
  let cacheMatch: RegExpExecArray | null = null
  const invocation = finalizePreparedProviderInvocation({
    ...input,
    providerPayloadContent: input.sdkRequest.input[1].content,
    payloadMismatchMessage:
      'Closed OpenAI request is not derived from its provider payload',
    derivePromptCacheShard: () => {
      cacheMatch = /^rk:([a-z0-9][a-z0-9._-]*):([a-z0-9][a-z0-9._-]*):(0[0-9a-f])$/u.exec(
        input.sdkRequest.prompt_cache_key,
      )
      if (!cacheMatch) throw new TypeError('OpenAI prompt cache key is invalid')
      return Number.parseInt(cacheMatch[3]!, 16)
    },
    validateDescriptor: (descriptor) => {
      if (cacheMatch === null) throw new TypeError('OpenAI prompt cache key is invalid')
      assertReplyStreamRequest(input.sdkRequest, descriptor)
      const cacheRoute = cacheMatch[1]!
      const promptVersion = cacheMatch[2]!
      const promptCacheShard = Number.parseInt(cacheMatch[3]!, 16)
      const expectedShard =
        descriptor.route === 'synthetic-canary'
          ? 0
          : computePromptCacheShard({
              operationId: descriptor.operationId,
              route: descriptor.route,
              promptVersion,
            })
      if (
        cacheRoute !== descriptor.route ||
        promptVersion !==
          (descriptor.binding?.operationProfileVersion === 'reply-suggestion-v2'
            ? 'reply-suggestion-prompt-v2'
            : (replyStageProfile(descriptor.binding?.operationProfileVersion ?? '')
                ?.prompt ?? OPENAI_PROMPT_VERSIONS[descriptor.route])) ||
        promptCacheShard !== expectedShard ||
        descriptor.promptCacheShard !== expectedShard
      ) {
        throw new TypeError('OpenAI prompt cache key does not match the descriptor')
      }
    },
    createInvocation: (descriptor, canonicalRequestBytes) =>
      Object.freeze({
        descriptor,
        sdkRequest: input.sdkRequest,
        canonicalProviderBytes: canonicalRequestBytes,
        [preparedAiInvocationBrand]: PREPARED_AI_INVOCATION_BRAND_VALUE,
      }),
  })
  const snapshot = capacityOf(invocation.descriptor)
  if (snapshot) prepared.set(invocation, snapshot)
  return invocation
}

function assertReplyStreamRequest(
  request: ClosedOpenAiRequest,
  descriptor: AiAdmissionDescriptorV1,
): void {
  const v2 = descriptor.binding?.operationProfileVersion === 'reply-suggestion-v2'
  if (request.stream !== v2)
    throw new TypeError('OpenAI stream shape does not match the operation')
}
