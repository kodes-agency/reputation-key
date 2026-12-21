import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { isServedAiExecution } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { parseReplyBeta } from '#/shared/merchant-ai-notice/reply-beta.server'
import { stageRequest } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { trialPublicKeys } from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import { trialPolicy } from '#/contexts/ai/execution/ai-lane-admission-trial.test-fixtures'
import {
  buildAiAdmissionTrialPolicy,
  privateReplyCapacity,
} from '#/contexts/ai/execution/account-token-budget.server'
import { buildReplyDelivery } from './reply-delivery.server'
import type { CompositionRuntime } from './runtime'
import type { AiRuntimeProviders } from './provider-runtime'

const listed = {
  organizationId: 'Pilot_A',
  propertyId: '828930f0-d875-4f4a-a7db-349232a6c602',
}
const other = { ...listed, organizationId: 'Pilot_B' }
const allow = `${listed.organizationId}:${listed.propertyId}`
const clock = () => new Date()
const credentials = createReplyWebCredentials({
  now: clock,
  hmacKeys: 'a1:' + randomBytes(32).toString('hex'),
  sealKeys: 'b1:' + randomBytes(32).toString('hex'),
})
const authority = { decideManagerPropertyAuthorities: vi.fn() }
const identity = { authority } as never
const providers = {
  inference: { draftStage: vi.fn() },
  provenancePublicKeys: trialPublicKeys,
} as unknown as AiRuntimeProviders
const unprotected = trialPolicy({ usable: 4_000_000 })
const approval = trialPolicy({
  account: { ...unprotected.account, interactiveReserveTokens: 850_000 },
})
function runtime(pairs = allow, enableJobs = false) {
  return {
    db: {},
    redis: {},
    enableJobs,
    clock,
    replyBeta: parseReplyBeta(pairs),
    replyWebCredentials: enableJobs ? undefined : credentials,
  } as unknown as CompositionRuntime
}

describe('private reviewed replies in the composition root', () => {
  it('keeps v2 for an empty list even on a fully provisioned web process', () => {
    expect(buildReplyDelivery(runtime(''), identity, providers, approval)).toBeUndefined()
    expect(buildReplyDelivery(runtime('', true), identity, {})).toBeUndefined()
  })

  it('keeps six calls and six actions and protects two full first replies on both processes', () => {
    for (const worker of [false, true]) {
      const delivery = buildReplyDelivery(
        runtime(allow, worker),
        identity,
        worker ? {} : providers,
        privateReplyCapacity(),
      )
      const bound = buildAiAdmissionTrialPolicy(delivery!.approval)
      const pair = bound.operations
        .filter((x) => x.role !== 'legacy')
        .reduce((n, op) => n + op.weightTokens, 0)
      expect(bound).toMatchObject({
        propertyInteractiveCallsPerMinute: 6,
        propertyInteractiveActionsPerMinute: 6,
        cleanupLimit: 512,
        account: {
          usableTokensPerMinute: 9_200_000,
          reservedOutsideTokensPerMinute: 800_000,
          interactiveReserveTokens: 2 * pair,
        },
      })
      expect(pair).toBe(139_041)
      expect(bound.operations).toHaveLength(4)
    }
  })

  it('cannot switch the live budget by setting the list or provisioning keys', () => {
    expect(() => buildReplyDelivery(runtime(), identity, providers)).toThrow(/capacity/)
    expect(() => buildReplyDelivery(runtime(), identity, providers, unprotected)).toThrow(
      /capacity/,
    )
  })

  it('binds both processes to the same selection and keeps browser authority on web', async () => {
    for (const worker of [false, true]) {
      const current = runtime(allow, worker)
      const installed = buildReplyDelivery(
        current,
        identity,
        worker ? {} : providers,
        approval,
      )!
      expect(installed.review.credentials).toBe(worker ? undefined : credentials)
      expect(installed.review.appliesTo(listed)).toBe(true)
      expect(installed.review.appliesTo(other)).toBe(false)
      expect(installed.ai.access.appliesTo).toBe(installed.review.appliesTo)
      expect(installed.ai.access.policy).toBe(current.replyBeta.policyFor(listed))
      for (const stage of ['classify', 'write', 'repair'] as const) {
        expect(
          isServedAiExecution(stageRequest(stage).binding, installed.ai.access.policy),
        ).toBe(true)
      }
      expect(buildAiAdmissionTrialPolicy(installed.approval).operations).toHaveLength(4)
      expect(
        await installed.ai.access.authorize(
          {} as never,
          {
            ...other,
            actor: { organizationId: other.organizationId },
          } as never,
          clock(),
        ),
      ).toBe(false)
      expect(authority.decideManagerPropertyAuthorities).not.toHaveBeenCalled()
    }
  })

  it('refuses partial web installation before any request can start', () => {
    const web = runtime()
    for (const [parts, ai] of [
      [{ ...web, replyWebCredentials: undefined }, providers],
      [{ ...web, redis: undefined }, providers],
      [web, { ...providers, provenancePublicKeys: undefined }],
      [web, { ...providers, inference: undefined }],
    ] as const) {
      expect(() => buildReplyDelivery(parts, identity, ai, approval)).toThrow(
        /unavailable/,
      )
    }
  })
})
