import { describe, expect, it } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioScope,
  type ScenarioState,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import { resolveScenarioVoice } from '#/shared/reply-library/scenario-voice'
import {
  chooseLength,
  chooseValue,
  controlValue,
  lengthProblem,
} from './reply-scenario-choices'
import { EMPTY_SCENARIO_DRAFT, toChanges } from './reply-scenario-model'

const praise: ScenarioScope = { scenario: 'praise', language: 'en-Latn', topic: 'base' }
const complaint: ScenarioScope = { ...praise, scenario: 'complaint' }
const contact: VoiceDetail = {
  id: 'new-desk',
  revision: 1,
  kind: 'contact',
  label: 'Front desk',
  forms: { all: 'desk@example.com' },
}
const state: ScenarioState = EMPTY_SCENARIO_STATE

function staged(
  scope: ScenarioScope,
  field: Parameters<typeof chooseValue>[0]['field'],
  value: string,
) {
  const draft = chooseValue({
    draft: EMPTY_SCENARIO_DRAFT,
    state,
    scope,
    field,
    value,
    details: [contact],
  })
  return toChanges(state, draft).rows[0]?.set ?? null
}

describe('staging a control’s choice', () => {
  it('stages a closed choice the situation offers', () => {
    expect(staged(complaint, 'register', 'conversational')).toEqual({
      register: 'conversational',
    })
  })

  it('ignores a value the situation does not offer', () => {
    expect(staged(complaint, 'opening', 'thanks')).toBeNull()
    expect(staged(complaint, 'closing', 'return')).toBeNull()
  })

  it('stages leaving a part out as an omission', () => {
    expect(staged(complaint, 'greeting', 'omit')).toEqual({
      greeting: { action: 'omit' },
    })
  })

  it('accepts an invitation to return only for praise', () => {
    expect(staged(praise, 'closing', 'return')).toEqual({
      closing: { action: 'use', value: 'return' },
    })
  })

  it('uses a confirmed detail of the right kind, including a new one', () => {
    expect(staged(complaint, 'contact', 'new-desk')).toEqual({
      contact: { action: 'use', value: 'new-desk' },
    })
    expect(staged(complaint, 'signature', 'new-desk')).toBeNull()
  })

  it('turns an on or off choice into a yes or no setting', () => {
    expect(staged(praise, 'variety', 'on')).toEqual({ variety: true })
  })
})

describe('length', () => {
  it('keeps a length inside the situation’s bounds', () => {
    expect(lengthProblem(complaint, 20, 45)).toBeNull()
    expect(lengthProblem(complaint, 10, 45)).toBe('Choose between 20 and 45 words.')
    expect(lengthProblem(complaint, 30, 25)).toBe(
      'The shortest length cannot be longer than the longest.',
    )
  })

  it('stages an allowed length and leaves an invalid one out', () => {
    const ok = chooseLength({
      draft: EMPTY_SCENARIO_DRAFT,
      state,
      scope: complaint,
      min: 25,
      max: 40,
    })
    const bad = chooseLength({
      draft: EMPTY_SCENARIO_DRAFT,
      state,
      scope: complaint,
      min: 5,
      max: 40,
    })
    expect(toChanges(state, ok).rows[0]?.set).toEqual({ length: { min: 25, max: 40 } })
    expect(toChanges(state, bad).rows).toEqual([])
  })
})

describe('control values', () => {
  it('shows an omitted greeting and the built-in team signature as they stand', () => {
    const resolved = resolveScenarioVoice({
      state: {
        ...state,
        rows: [{ ...complaint, settings: { greeting: { action: 'omit' } } }],
      },
      voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
      rating: 2,
      scenario: 'complaint',
      languageTag: 'en-Latn',
    })
    if (resolved.status !== 'ready') throw new Error(resolved.reason)
    expect(controlValue('greeting', resolved)).toBe('omit')
    expect(controlValue('signature', resolved)).toBe('')
    expect(controlValue('length', resolved)).toBe('20-45')
  })
})
