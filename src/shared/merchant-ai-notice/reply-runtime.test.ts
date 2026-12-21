import { describe, it, expect } from 'vitest'
import {
  AI_ACTIVE_RUNTIMES_DIGEST,
  AI_ACTIVE_RUNTIMES,
  AI_RUNTIME_CAPABILITIES_V1,
  AI_RUNTIME_CAPABILITIES_V1_DIGEST,
  AI_REGISTERED_REPLY_RUNTIME,
  runtimeBindingFor,
  runtimeCoversNotice,
  parseAiRuntimeSelection,
  isExecutionCompatibleWithConsent,
  type AiRuntimeSelection,
} from './ai-runtime-capability-contract'
import { MERCHANT_AI_NOTICES_IN_FORCE } from '../merchant-ai-notice-contract'

const notice = MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting[0]!
const candidate = [AI_ACTIVE_RUNTIMES[0]!, AI_REGISTERED_REPLY_RUNTIME]
const trial = parseAiRuntimeSelection(candidate)
const reply = AI_REGISTERED_REPLY_RUNTIME
const [classifier, writer] = reply.bindings

describe('one runtime per use', () => {
  it('leaves served grants and immutable historical evidence independent of registration', () => {
    expect(AI_RUNTIME_CAPABILITIES_V1_DIGEST).toBe(
      '0ea28fcff09749fe6c677c342aa695cc69bddc85dcecc1ea3ad1a59eff928921',
    )
    expect(AI_ACTIVE_RUNTIMES_DIGEST).toBe(
      '7300c7c328eeb49cdea0f0266ce07e885080fe76cb555fabe168adfb18981e0d',
    )
    expect(
      AI_RUNTIME_CAPABILITIES_V1.map((entry) => entry.operationProfileVersion),
    ).toEqual(['review-analysis-v3', 'reply-suggestion-v2'])
    expect(
      AI_ACTIVE_RUNTIMES.map((r) => r.bindings.map((b) => b.operationProfileVersion)),
    ).toEqual([['review-analysis-v3'], ['reply-suggestion-v2']])
    expect(runtimeBindingFor('reply_drafting', 'classify')).toBeNull()
    expect(runtimeBindingFor('property_trends')).toBeNull()
    expect(runtimeCoversNotice('reply_drafting', notice)).toBe(true)
    for (const binding of reply.bindings) {
      expect(
        isExecutionCompatibleWithConsent({
          capability: 'reply_drafting',
          acknowledgedNotice: notice,
          servedExecution: binding,
        }),
      ).toBe(false)
    }
  })
  it('requires an explicit stage for writing or classification', () => {
    expect(runtimeBindingFor('reply_drafting', undefined, trial)).toBeNull()
    expect(runtimeBindingFor('review_analysis', 'write', trial)).toBeNull()
    expect(
      runtimeBindingFor('reply_drafting', 'classify', trial)?.operationProfileVersion,
    ).toBe('reply-scenario-v1')
    for (const stage of ['write', 'repair'] as const) {
      expect(
        runtimeBindingFor('reply_drafting', stage, trial)?.operationProfileVersion,
      ).toBe('reply-suggestion-v3')
    }
    expect(runtimeCoversNotice('reply_drafting', notice, trial)).toBe(false)
    expect(runtimeCoversNotice('review_analysis', notice, trial)).toBe(true)
  })
  it('checks both bindings independently and rejects duplicate or partial compatibility', () => {
    const entries = reply.bindings.map((binding) => ({
      ...binding,
      noticesInForce: MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting,
    }))
    const covers = (runtimes: AiRuntimeSelection, compatibility: typeof entries) =>
      runtimeCoversNotice('reply_drafting', notice, runtimes, compatibility)
    expect(covers(trial, entries)).toBe(true)
    const missingWriter = [
      candidate[0]!,
      { ...reply, bindings: reply.bindings.slice(0, 1) },
    ]
    expect(covers(missingWriter, entries)).toBe(false)
    expect(runtimeBindingFor('reply_drafting', 'classify', missingWriter)).toBeNull()
    expect(covers(trial, entries.slice(0, 1))).toBe(false)
    expect(covers(trial, [...entries, ...entries])).toBe(false)
    expect(covers(trial, [entries[0]!, { ...entries[1]!, noticesInForce: [] }])).toBe(
      false,
    )
    expect(
      runtimeCoversNotice(
        'reply_drafting',
        { ...notice, noticeDigest: '0'.repeat(64) },
        trial,
        entries,
      ),
    ).toBe(false)
  })
  it('refuses partial, reordered, cross-wired and historical-only catalogues', () => {
    for (const bindings of [
      [],
      [writer],
      [classifier],
      [writer, classifier],
      [classifier, classifier],
      [classifier, writer, writer],
      [classifier, { ...writer, caller: 'worker' }],
      [
        classifier,
        { ...writer, providerDeploymentProfileVersion: 'private-beta-global-v3' },
      ],
    ]) {
      expect(() =>
        parseAiRuntimeSelection([candidate[0], { ...reply, bindings }]),
      ).toThrow('Invalid AI runtime capability catalogue')
    }
    for (const bad of [
      [...candidate, reply],
      candidate.slice(1),
      [reply, reply],
      [...candidate].reverse(),
      [candidate[0], { ...reply, runtimeProfileVersion: 'reply-drafting-runtime-v1' }],
    ]) {
      expect(() => parseAiRuntimeSelection(bad)).toThrow(
        'Invalid AI runtime capability catalogue',
      )
    }
  })
})
