import { describe, expect, it } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import { resolveScenarioVoice } from '#/shared/reply-library/scenario-voice'
import {
  EMPTY_SCENARIO_DRAFT,
  explicitSettings,
  selectMode,
  setField,
  toChanges,
  type ScenarioDraft,
} from './reply-scenario-model'
import { scopeInput } from './reply-scenario-resolve'
import { stageTrial, trialBasis, type ScenarioTrial } from './reply-scenario-trial'
import { compareManualExamples } from './reply-voice-examples'

const money: ScenarioScope = { scenario: 'money', language: 'en-Latn', topic: 'base' }
const state: ScenarioState = {
  ...EMPTY_SCENARIO_STATE,
  rows: [{ ...money, settings: { mode: 'new_style' } }],
}
const versions = { account: 7, property: 3 }
const EXAMPLES = 'manual-examples-v1'

function trialFor(draft: ScenarioDraft, overrides: Partial<ScenarioTrial> = {}) {
  return {
    scope: money,
    mode: 'new_style' as const,
    field: 'register' as const,
    from: 'formal',
    to: 'conversational',
    basis: trialBasis(state, draft, money, versions, EXAMPLES),
    ...overrides,
  }
}

function current() {
  const resolved = resolveScenarioVoice({
    state,
    voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    rating: 2,
    scenario: 'money',
    languageTag: 'en-Latn',
  })
  if (resolved.status !== 'ready') throw new Error(resolved.reason)
  return resolved
}

describe('trying one field', () => {
  it('stages only the tried field on top of the chosen mode', () => {
    const trial = trialFor(EMPTY_SCENARIO_DRAFT)
    const result = stageTrial(EMPTY_SCENARIO_DRAFT, state, trial, trial.basis)
    expect(result.status).toBe('staged')
    if (result.status !== 'staged') return
    expect(toChanges(state, result.draft).rows).toEqual([
      { ...money, set: { register: 'conversational' }, reset: [] },
    ])
  })

  it('asks for the trial’s mode first and never selects it on the admin’s behalf', () => {
    const trial = trialFor(EMPTY_SCENARIO_DRAFT, { mode: 'close_match' })
    expect(stageTrial(EMPTY_SCENARIO_DRAFT, state, trial, trial.basis)).toEqual({
      status: 'needs_mode',
      mode: 'close_match',
    })
  })

  it('stays usable after the admin explicitly chooses the trial’s mode', () => {
    const trial = trialFor(EMPTY_SCENARIO_DRAFT, { mode: 'close_match' })
    const chosen = selectMode(
      EMPTY_SCENARIO_DRAFT,
      state,
      money,
      'close_match',
      current(),
    )
    const basis = trialBasis(state, chosen, money, versions, EXAMPLES)
    expect(stageTrial(chosen, state, trial, basis).status).toBe('staged')
  })

  it('rejects a trial once the underlying choices change', () => {
    const trial = trialFor(EMPTY_SCENARIO_DRAFT)
    const edited = setField(EMPTY_SCENARIO_DRAFT, state, money, 'detail', 'brief')
    const basis = trialBasis(state, edited, money, versions, EXAMPLES)
    expect(stageTrial(edited, state, trial, basis).status).toBe('stale')
  })

  it('rejects a trial once the saved versions change', () => {
    const trial = trialFor(EMPTY_SCENARIO_DRAFT)
    const basis = trialBasis(
      state,
      EMPTY_SCENARIO_DRAFT,
      money,
      { account: 7, property: 4 },
      EXAMPLES,
    )
    expect(stageTrial(EMPTY_SCENARIO_DRAFT, state, trial, basis).status).toBe('stale')
  })

  it('refuses a value the situation does not offer', () => {
    const trial = trialFor(EMPTY_SCENARIO_DRAFT, { field: 'opening', to: 'thanks' })
    expect(stageTrial(EMPTY_SCENARIO_DRAFT, state, trial, trial.basis).status).toBe(
      'invalid',
    )
  })
})

describe('manual examples for the editor’s situation', () => {
  const voice = resolveVoice(BUILTIN_REPLY_VOICE, null, null)
  const cases: readonly ScenarioScope[] = [
    { scenario: 'praise', language: 'all', topic: 'base' },
    { scenario: 'money', language: 'es-Latn', topic: 'parking' },
    { scenario: 'stars_4_5', language: 'bg-Cyrl', topic: 'base' },
    { scenario: 'star_1', language: 'all', topic: 'base' },
  ]

  it.each(cases)('compares all three starting points for $scenario', (scope) => {
    const split = { ...EMPTY_SCENARIO_STATE, splitLow: true }
    const comparison = compareManualExamples({
      base: scopeInput({ state: split, voice, scope, group: 'en-Latn' }),
      propertyName: 'Harbor Hotel',
      scope,
      explicit: explicitSettings(split, EMPTY_SCENARIO_DRAFT, scope),
    })
    expect(comparison.modes.map((entry) => entry.mode)).toEqual([
      'close_match',
      'refine',
      'new_style',
    ])
    expect(comparison.modes.every((entry) => entry.error === null)).toBe(true)
  })
})
