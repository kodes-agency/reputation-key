import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioState,
  type ScenarioSettings,
  voiceDetailSchema,
} from '#/shared/reply-library/scenario-settings'
import {
  buildScenarioFrame,
  createReserveWrittenReplyFrame,
} from './scenario-frame.server'
const org = organizationId('org-frame')
const property = propertyId('91000000-0000-4000-8000-000000000001')
const manager = voiceDetailSchema.parse({
  kind: 'signer',
  id: '89000000-0000-4000-8000-000000000001',
  revision: 7,
  label: 'On duty',
  forms: { all: { title: 'Manager' }, 'es-Latn': { title: 'Gerente' } },
})
const contact = voiceDetailSchema.parse({
  kind: 'contact',
  id: '89000000-0000-4000-8000-000000000002',
  revision: 2,
  label: 'Desk',
  forms: { all: 'office@example.com' },
})
const settings: ScenarioSettings = {
  signature: { action: 'use', value: manager.id },
  contact: { action: 'use', value: contact.id },
}
function state(set: ScenarioSettings = settings): ScenarioState {
  return {
    ...EMPTY_SCENARIO_STATE,
    details: [manager, contact],
    rows: [{ scenario: 'money', topic: 'base', language: 'all', settings: set }],
  }
}
const input = {
  key: Buffer.alloc(32, 9),
  organizationId: org,
  propertyId: property,
  versions: { account: 1, property: 3 },
  propertyName: 'Pier Hotel',
  state: state(),
  voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
  languageTag: 'es-Latn-MX',
  rating: 5,
  scenario: 'money' as const,
}
function ready(data: Parameters<typeof buildScenarioFrame>[0] = input) {
  const result = buildScenarioFrame(data)
  if (result.status !== 'ready') throw Error(result.reason)
  return result
}
describe('reserving a written opening and the local parts', () => {
  const request = {
    ...input,
    state: state({ ...settings, variety: true }),
    generationSeed: 'a'.repeat(64),
    nowEpochMillis: 1000,
  }
  const choices = {
    opening: 2,
    closing: -1,
    contactSentence: 0,
    signOff: 0,
    emoji: 0,
    includeContact: true,
  }
  it('reserves one issue-specific set of indices, without writing the contact or signer to rotation', async () => {
    const reserve = vi.fn(async () => ({ choices, closingOrder: [] }))
    const reserveFrame = createReserveWrittenReplyFrame(reserve, input.key)
    expect(await reserveFrame(request)).toMatchObject({
      choices,
      resolved: { signer: { title: 'Gerente' } },
    })
    expect(reserve).toHaveBeenCalledExactlyOnceWith({
      propertyId: property,
      organizationId: org,
      languageGroup: 'es-Latn',
      ratingBand: 'negative',
      generationSeed: request.generationSeed,
      nowEpochMillis: request.nowEpochMillis,
      optionCounts: expect.objectContaining({ opening: 3, closing: 0 }),
      voiceDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(JSON.stringify(reserve.mock.calls)).not.toMatch(/Gerente|office@|Pier Hotel/)
  })
  it('binds only the permitted signer across unrelated wider changes and new caps', async () => {
    const reserveFrame = createReserveWrittenReplyFrame(
      async () => ({ choices, closingOrder: [] }),
      input.key,
    )
    const proof = (await reserveFrame(request))?.commitment
    if (!proof) throw Error('missing signer commitment')
    expect(proof).toMatchObject({
      scenario: 'money',
      signer: { id: manager.id, revision: 7, form: 'es-Latn' },
      indices: { signOff: 0 },
    })
    expect(JSON.stringify(proof)).not.toMatch(/Gerente|office@|Pier Hotel/)
    const newer = await reserveFrame({
      ...request,
      versions: { account: 1, property: 4 },
    })
    expect(newer?.commitment?.effectiveDigest).toEqual(proof.effectiveDigest)
    const shorter = await reserveFrame({ ...request, shorter: 13, keepSignOff: 0 })
    expect(shorter?.commitment?.signerDigest).toEqual(proof.signerDigest)
    expect(shorter?.commitment?.effectiveDigest).not.toEqual(proof.effectiveDigest)
    const changed = await reserveFrame({
      ...request,
      state: { ...request.state, details: [{ ...manager, revision: 8 }, contact] },
    })
    expect(changed?.commitment?.signerDigest).not.toEqual(proof.signerDigest)
    expect(await reserveFrame({ ...request, shorter: 13, keepSignOff: 252 })).toBeNull()
  })
  it('refuses missing authority and invalid versions before reserving', async () => {
    const reserve = vi.fn()
    expect(await createReserveWrittenReplyFrame(reserve)(request)).toBeNull()
    for (const patch of [
      { generationSeed: 'guest text' },
      { nowEpochMillis: -1 },
      { versions: { account: 1, property: -1 } },
      { state: { ...state(), details: [manager] } },
    ])
      expect(
        await createReserveWrittenReplyFrame(
          reserve,
          input.key,
        )({ ...request, ...patch }),
      ).toBeNull()
    expect(reserve).not.toHaveBeenCalled()
  })
  it('never substitutes a new choice when a stored choice is absent or out of bounds', async () => {
    for (const patch of [
      { opening: undefined },
      { opening: 3 },
      { opening: -1 },
      { closing: 0 },
      { signOff: -1 },
      { contactSentence: 100 },
      { emoji: 1 },
    ]) {
      const reserveFrame = createReserveWrittenReplyFrame(
        async () => ({ choices: { ...choices, ...patch }, closingOrder: [] }),
        input.key,
      )
      expect(await reserveFrame(request)).toBeNull()
    }
    const fixed = createReserveWrittenReplyFrame(
      async () => ({ choices, closingOrder: [] }),
      input.key,
    )
    expect(await fixed({ ...request, state: state({ variety: false }) })).toBeNull()
  })
})
describe('building local choices after the scenario is known', () => {
  it('binds the confirmed language variant and its current revision, including a general contact, without disclosing either in the version', () => {
    const result = ready()
    expect(result.bindings).toEqual({
      signature: { kind: 'directory', id: manager.id, revision: 7, form: 'es-Latn' },
      contact: { kind: 'directory', id: contact.id, revision: 2, form: 'all' },
    })
    expect(result.resolved).toMatchObject({
      languageTag: 'es-Latn-MX',
      positive: false,
      signer: { title: 'Gerente' },
      contact: 'office@example.com',
    })
    expect(result.version).toMatch(/^[a-f0-9]{64}$/u)
    expect(result.version).toBe(ready().version)
    expect(result.optionCounts.emoji).toBe(0)
    expect(result.optionCounts.closing).toBe(0)
    expect(result.optionCounts.contactSentence).toBeGreaterThan(0)
  })
  it('keeps the existing team fallback separate from explicit omissions and fails closed for a missing selection', () => {
    expect(ready({ ...input, state: state({}) }).bindings.signature).toEqual({
      kind: 'team',
    })
    const result = ready({
      ...input,
      state: state({ signature: { action: 'omit' }, contact: { action: 'omit' } }),
    })
    expect(result.bindings).toEqual({
      contact: { kind: 'omit' },
      signature: { kind: 'omit' },
    })
    expect(result.optionCounts).toMatchObject({ signOff: 0, contactSentence: 0 })
    expect(
      buildScenarioFrame({ ...input, state: { ...state(), details: [contact] } }),
    ).toMatchObject({ status: 'invalid' })
    expect(
      buildScenarioFrame({ ...input, state: { ...state(), details: [manager] } }),
    ).toMatchObject({ status: 'invalid' })
  })
  it('keeps the legacy signer only in its original star range and never treats it as a new directory entry', () => {
    const voice = resolveVoice(BUILTIN_REPLY_VOICE, null, {
      overriddenFields: ['signerName'],
      signerName: 'Mira',
    })
    const request = { ...input, voice, state: EMPTY_SCENARIO_STATE }
    expect(ready({ ...request, rating: 1 }).bindings.signature).toEqual({
      kind: 'legacy',
      source: 'property',
    })
    expect(ready(request).bindings.signature).toEqual({ kind: 'team' })
  })
  it('changes the authenticated version with scope, case, language, directory revision or rendered details', () => {
    for (const change of [
      { organizationId: organizationId('elsewhere') },
      { propertyId: propertyId('91000000-0000-4000-8000-000000000002') },
      { scenario: 'complaint' as const },
      { languageTag: 'es-Latn-ES' },
      { propertyName: 'New Pier Hotel' },
      { versions: { account: 1, property: 4 } },
      { key: Buffer.alloc(32, 8) },
      { state: { ...state(), details: [{ ...manager, revision: 8 }, contact] } },
    ])
      expect(ready({ ...input, ...change }).version).not.toBe(ready().version)
  })
  it('reserves no provider opening on a star-only route and refuses an unavailable approved invitation', () => {
    expect(ready({ ...input, scenario: null }).optionCounts.opening).toBe(0)
    expect(
      buildScenarioFrame({
        ...input,
        scenario: null,
        rating: 1,
        state: {
          ...state(),
          rows: [{ scenario: 'stars_1_2', language: 'all', topic: 'base', settings }],
        },
      }),
    ).toMatchObject({ status: 'invalid' })
  })
  it('limits opening variations to the selected family, respecting fixed wording and rejecting impossible counts', () => {
    expect(
      ready({ ...input, openingCount: 3, state: state({ variety: true }) }).optionCounts
        .opening,
    ).toBe(3)
    expect(
      ready({ ...input, openingCount: 3, state: state({ variety: false }) }).optionCounts
        .opening,
    ).toBe(1)
    for (const count of [0, -1, 257, 1.5]) {
      expect(buildScenarioFrame({ ...input, openingCount: count })).toMatchObject({
        status: 'invalid',
      })
    }
  })
})
