import { describe, expect, it } from 'vitest'
import {
  analysisRequest,
  replyRequest,
} from '../ai-gateway/ai-gateway-transport-contract.test-fixtures'
import { stageRequest } from '../ai-gateway/reply-stage.test-fixtures'
import { RECORDED_RUNTIME_PROFILE_VERSIONS } from '../domain/merchant-ai-capability'
import { MERCHANT_AI_NOTICES_IN_FORCE } from '../merchant-ai-notice-contract'
import {
  ACTIVE_AI_RUNTIME_POLICY,
  isServedAiExecution,
  resolveAiRuntimeCapabilitySet,
  runtimeBindingFor,
  runtimeCoversNotice,
} from './ai-runtime-capability-contract'
import { parseReplyBeta } from './reply-beta.server'

const a = {
  organizationId: 'Merchant_1-A',
  propertyId: 'ab70c991-6b85-4417-a7dc-e17c0215c640',
}
const b = {
  organizationId: 'B'.repeat(128),
  propertyId: 'cdc50c0d-95c3-485e-a7f3-47594f24cf01',
}
const first = `${a.organizationId}:${a.propertyId}`
const second = `${b.organizationId}:${b.propertyId}`
const stages = ['classify', 'write', 'repair'] as const

describe('Reply beta selection', () => {
  it.each([undefined, '', ' \t\n'])('keeps v2 for an empty setting (%j)', (raw) => {
    const beta = parseReplyBeta(raw)
    expect(beta.enabled).toBe(false)
    expect(beta.includes(a)).toBe(false)
    expect(beta.policyFor(a)).toEqual(ACTIVE_AI_RUNTIME_POLICY)
    expect(isServedAiExecution(replyRequest().binding, beta.policyFor(a))).toBe(true)
  })

  it('normalizes request UUID casing without folding organization identifiers', () => {
    const beta = parseReplyBeta(first)
    const mixedCase = { ...a, propertyId: a.propertyId.toUpperCase() }
    expect(beta.includes(mixedCase)).toBe(true)
    expect(beta.policyFor(mixedCase)).toBe(beta.policyFor(a))
    expect(
      beta.includes({ ...mixedCase, organizationId: a.organizationId.toLowerCase() }),
    ).toBe(false)
  })

  it('selects the exact pair and keeps every other property on the standing writer', () => {
    const beta = parseReplyBeta(first)
    expect(Object.isFrozen(beta)).toBe(true)
    expect(beta.enabled).toBe(true)
    expect(beta.includes(a)).toBe(true)
    const selected = beta.policyFor(a)
    for (const stage of stages)
      expect(isServedAiExecution(stageRequest(stage).binding, selected)).toBe(true)
    expect(isServedAiExecution(replyRequest().binding, selected)).toBe(false)
    for (const scope of [
      b,
      { ...a, organizationId: b.organizationId },
      { ...a, propertyId: b.propertyId },
      { ...a, organizationId: a.organizationId.toLowerCase() },
    ]) {
      expect(beta.includes(scope)).toBe(false)
      const policy = beta.policyFor(scope)
      expect(isServedAiExecution(replyRequest().binding, policy)).toBe(true)
      for (const stage of stages) {
        expect(isServedAiExecution(stageRequest(stage).binding, policy)).toBe(false)
      }
    }
  })

  it.each([
    '*',
    `*:${a.propertyId}`,
    `${a.organizationId}:*`,
    `:${a.propertyId}`,
    `${a.organizationId}:`,
    `Mérchant:${a.propertyId}`,
    `Merchant 1:${a.propertyId}`,
    `Merchant.1:${a.propertyId}`,
    `B${second}`,
    `${a.organizationId}:${a.propertyId.toUpperCase()}`,
    `${a.organizationId}:${a.propertyId.replaceAll('-', '')}`,
    `${a.organizationId}:not-a-uuid`,
    `${first}:extra`,
    `${first},${first}`,
    `${first},${second}`,
    `,${first}`,
    `${first},`,
    `${first},,${second}`,
    `${first}, ,${second}`,
    `${first},broken`,
  ])('rejects invalid setting %# in full without disclosing identifiers', (raw) => {
    const parse = () => parseReplyBeta(raw)
    expect(parse).toThrow(/beta|invalid|malformed|duplicate|scope/i)
    for (const id of raw.split(/[,:]/).filter((part) => part.length > 1)) {
      expect(parse).not.toThrow(id)
    }
  })
})

describe('Reply beta execution under existing consent', () => {
  it('requires both operations under the same notice before either may run', () => {
    const policy = parseReplyBeta(first).policyFor(a)
    expect(runtimeBindingFor('reply_drafting', undefined, policy.runtimes)).toBeNull()
    for (const notice of MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting) {
      expect(
        runtimeCoversNotice(
          'reply_drafting',
          notice,
          policy.runtimes,
          policy.compatibility,
        ),
      ).toBe(true)
      for (const stage of stages) {
        const binding = { ...stageRequest(stage).binding, ...notice }
        expect(
          runtimeBindingFor('reply_drafting', stage, policy.runtimes)
            ?.operationProfileVersion,
        ).toBe(binding.operationProfileVersion)
        expect(isServedAiExecution(binding, policy)).toBe(true)
        expect(
          isServedAiExecution({ ...binding, noticeDigest: '0'.repeat(64) }, policy),
        ).toBe(false)
        for (const missing of ['reply-scenario-v1', 'reply-suggestion-v3']) {
          const compatibility = policy.compatibility.filter(
            (entry) => entry.operationProfileVersion !== missing,
          )
          expect(isServedAiExecution(binding, { ...policy, compatibility })).toBe(false)
        }
      }
    }
  })

  it('leaves analysis, default serving and grant evidence unchanged', () => {
    const policy = parseReplyBeta(first).policyFor(a)
    expect(runtimeBindingFor('review_analysis', undefined, policy.runtimes)).toEqual(
      runtimeBindingFor('review_analysis'),
    )
    expect(isServedAiExecution(analysisRequest().binding, policy)).toBe(true)
    expect(isServedAiExecution(stageRequest().binding)).toBe(false)
    expect(isServedAiExecution(replyRequest().binding)).toBe(true)
    expect(resolveAiRuntimeCapabilitySet(['reply_drafting'])).toEqual({
      reply_drafting: 'reply-drafting-runtime-v2',
    })
    expect(RECORDED_RUNTIME_PROFILE_VERSIONS.reply_drafting).toEqual([
      'reply-drafting-runtime-v1',
      'reply-drafting-runtime-v2',
    ])
  })
})
