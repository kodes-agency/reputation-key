import { describe, expect, it, vi } from 'vitest'
import type { AiGatewayRequest } from '../ai-gateway/ai-gateway-transport-contract'
import {
  moneyDecision,
  moneyOutput,
  stageRequest,
} from '../ai-gateway/reply-stage.test-fixtures'
import { trialPreparer, trialService } from './reply-stages.test-fixtures'
import { bindPreparedRequest, consumePreparedCapacity } from './prepared-invocation'
import { createSensitiveSourceLease } from './source-lease'

function leaseFor(request: AiGatewayRequest) {
  const lease = createSensitiveSourceLease<AiGatewayRequest>()
  lease.attachSource(request, (input) => input.source)
  return lease
}

describe('Gateway prepared capacity binding', () => {
  it('only accepts the exact check once, during its original invocation', async () => {
    const { invocation } = trialPreparer().prepare(stageRequest())
    const signal = new AbortController().signal
    try {
      const bind = vi.fn(async (proof: Parameters<typeof consumePreparedCapacity>[0]) => {
        expect(consumePreparedCapacity({ ...proof })).toBe(false)
        expect(consumePreparedCapacity(proof)).toBe(true)
        expect(consumePreparedCapacity(proof)).toBe(false)
        return true
      })
      expect(await bindPreparedRequest({ ...invocation }, signal, bind)).toBe(false)
      expect(await bindPreparedRequest(invocation, signal, bind)).toBe(true)
      expect(await bindPreparedRequest(invocation, signal, bind)).toBe(false)
      expect(bind).toHaveBeenCalledOnce()
    } finally {
      invocation.canonicalProviderBytes.fill(0)
    }
  })

  it.each(['bytes', 'descriptor'] as const)(
    'refuses changed %s before touching a hold',
    async (field) => {
      const { invocation } = trialPreparer().prepare(stageRequest())
      try {
        if (field === 'bytes') invocation.canonicalProviderBytes[0] = 0
        else Reflect.set(invocation.descriptor, 'providerPayloadByteCount', 1)
        const bind = vi.fn(async () => true)
        expect(
          await bindPreparedRequest(invocation, new AbortController().signal, bind),
        ).toBe(false)
        expect(bind).not.toHaveBeenCalled()
      } finally {
        invocation.canonicalProviderBytes.fill(0)
      }
    },
  )

  it('stops waiting for capacity on cancellation, even when Redis never answers', async () => {
    const beforeAuthorize = vi.fn()
    const trial = trialService({ answer: moneyDecision, beforeAuthorize })
    const controller = new AbortController()
    const started = Promise.withResolvers<void>()
    const pending = Promise.withResolvers<boolean>()
    const result = trial.gateway.execute(
      leaseFor(stageRequest()),
      controller.signal,
      undefined,
      async () => {
        started.resolve()
        return pending.promise
      },
    )
    await started.promise
    controller.abort()
    const outcome = await Promise.race([
      result,
      new Promise((resolve) => setImmediate(() => resolve('stalled'))),
    ])
    pending.resolve(true)
    await result
    expect(outcome).toMatchObject({ status: 'error', code: 'provider_unavailable' })
    expect(beforeAuthorize).not.toHaveBeenCalled()
    expect(trial.sent).toHaveLength(0)
  })

  it.each(['classify', 'write'] as const)(
    'binds the exact UTF-8 bytes for %s before authorization or transport',
    async (stage) => {
      const request = stageRequest(
        stage,
        'The café room was great. I was charged twice for parking.',
      )
      const order: string[] = []
      const trial = trialService({
        answer: stage === 'classify' ? moneyDecision : moneyOutput,
        beforeAuthorize: () => {
          order.push('authorize')
        },
        afterSend: async () => {
          order.push('send')
        },
      })
      const started = Promise.withResolvers<void>()
      const allow = Promise.withResolvers<void>()
      const bindPrepared = vi.fn(async () => {
        order.push('binding started')
        started.resolve()
        await allow.promise
        order.push('binding accepted')
        return true
      })

      const execution = trial.gateway.execute(
        leaseFor(request),
        new AbortController().signal,
        () => {},
        bindPrepared,
      )
      await Promise.race([started.promise, execution])
      allow.resolve()

      expect(await execution).toMatchObject({ status: 'success', result: { stage } })
      expect(trial.sent).toHaveLength(1)
      const requestBody = JSON.parse(trial.sent[0]!) as {
        input: readonly [unknown, { content: string }]
      }
      const payload = requestBody.input[1].content
      const providerPayloadByteCount = Buffer.byteLength(payload, 'utf8')
      expect(providerPayloadByteCount).toBeGreaterThan(payload.length)
      expect(bindPrepared).toHaveBeenCalledExactlyOnceWith({
        operationId: request.operationId,
        permitId: request.permitId,
        signal: expect.any(AbortSignal),
        organizationId: request.organizationId,
        propertyId: request.propertyId,
        operationProfileVersion: request.binding.operationProfileVersion,
        providerDeploymentProfileVersion:
          request.binding.providerDeploymentProfileVersion,
        providerId: request.provider.id,
        providerPayloadByteCount,
      })
      expect(order).toEqual(['binding started', 'binding accepted', 'authorize', 'send'])
    },
  )

  it.each([
    ['declined', async (): Promise<boolean> => false],
    [
      'rejected',
      async (): Promise<boolean> => {
        throw new Error('private capacity store diagnostic')
      },
    ],
  ] as const)(
    'refuses a %s binding before all authorization and transport, even without progress',
    async (_outcome, bind) => {
      const beforeAuthorize = vi.fn()
      const trial = trialService({ answer: moneyDecision, beforeAuthorize })
      const bindPrepared = vi.fn(bind)

      const result = await trial.gateway.execute(
        leaseFor(stageRequest()),
        new AbortController().signal,
        undefined,
        bindPrepared,
      )

      expect(result).toEqual({
        status: 'error',
        route: 'reply-suggestion',
        code: expect.any(String),
        retryAfterEpochMillis: null,
      })
      expect(JSON.stringify(result)).not.toContain('private capacity store diagnostic')
      expect(bindPrepared).toHaveBeenCalledTimes(1)
      expect(beforeAuthorize).not.toHaveBeenCalled()
      expect(trial.sent).toHaveLength(0)
      expect(trial.settlements).toHaveLength(0)
    },
  )
})
