import { describe, expect, it } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import {
  resolveScenarioVoice,
  type ResolvedScenarioVoice,
} from '#/shared/reply-library/scenario-voice'
import {
  absorbChanges,
  applyCommand,
  chosenMode,
  discardField,
  dropEdits,
  EMPTY_SCENARIO_DRAFT,
  explicitSettings,
  hasChanges,
  mergeLosses,
  overlappingEdits,
  previewCommand,
  resetField,
  selectMode,
  setDetails,
  setField,
  setSplit,
  toChanges,
} from './reply-scenario-model'

const PROPERTY_ID = '10000000-0000-4000-8000-000000000101'
const SIGNER_ID = '20000000-0000-4000-8000-000000000201'
const voice = resolveVoice(BUILTIN_REPLY_VOICE, null, null)
const money: ScenarioScope = { scenario: 'money', language: 'en-Latn', topic: 'base' }
const praise: ScenarioScope = { scenario: 'praise', language: 'all', topic: 'base' }

const saved: ScenarioState = {
  ...EMPTY_SCENARIO_STATE,
  rows: [
    {
      ...money,
      settings: { register: 'neutral', greeting: { action: 'omit' } },
    },
    {
      ...money,
      language: 'all',
      settings: { variety: true, length: { min: 20, max: 30 } },
    },
    {
      scenario: 'star_1',
      language: 'all',
      topic: 'base',
      settings: { opening: 'regret' },
    },
  ],
  splitLow: true,
  details: [
    {
      id: SIGNER_ID,
      revision: 2,
      kind: 'signer',
      label: 'Front office',
      forms: { all: { team: 'Front office' } },
    },
  ],
}

function resolvedMoney(state: ScenarioState): ResolvedScenarioVoice {
  const resolved = resolveScenarioVoice({
    state,
    voice,
    rating: 2,
    scenario: 'money',
    languageTag: 'en-Latn',
  })
  if (resolved.status !== 'ready') throw new Error(resolved.reason)
  return resolved
}

describe('editing one situation', () => {
  it('stages only the field the admin changed', () => {
    const draft = setField(EMPTY_SCENARIO_DRAFT, saved, money, 'detail', 'brief')
    expect(toChanges(saved, draft).rows).toEqual([
      { ...money, set: { detail: 'brief' }, reset: [] },
    ])
  })

  it('treats a choice equal to the saved value as no change', () => {
    const draft = setField(EMPTY_SCENARIO_DRAFT, saved, money, 'register', 'neutral')
    expect(hasChanges(toChanges(saved, draft))).toBe(false)
  })

  it('keeps leaving a part out separate from following the inherited value', () => {
    const omitted = setField(EMPTY_SCENARIO_DRAFT, saved, money, 'signature', {
      action: 'omit',
    })
    const followed = resetField(EMPTY_SCENARIO_DRAFT, saved, money, 'greeting')
    expect(toChanges(saved, omitted).rows[0]).toMatchObject({
      set: { signature: { action: 'omit' } },
      reset: [],
    })
    expect(toChanges(saved, followed).rows[0]).toMatchObject({
      set: {},
      reset: ['greeting'],
    })
  })

  it('drops an unsaved edit instead of resetting a field that was never saved', () => {
    const edited = setField(EMPTY_SCENARIO_DRAFT, saved, money, 'detail', 'brief')
    const back = resetField(edited, saved, money, 'detail')
    expect(hasChanges(toChanges(saved, back))).toBe(false)
  })

  it('undoes one edit and keeps the others', () => {
    const one = setField(EMPTY_SCENARIO_DRAFT, saved, money, 'detail', 'brief')
    const two = setField(one, saved, money, 'opening', 'acknowledgement')
    expect(toChanges(saved, discardField(two, money, 'detail')).rows).toEqual([
      { ...money, set: { opening: 'acknowledgement' }, reset: [] },
    ])
  })

  it('reads explicit settings from the saved row and the admin’s edits only', () => {
    const draft = resetField(
      setField(EMPTY_SCENARIO_DRAFT, saved, money, 'detail', 'brief'),
      saved,
      money,
      'register',
    )
    expect(explicitSettings(saved, draft, money)).toEqual({
      greeting: { action: 'omit' },
      detail: 'brief',
    })
  })
})

describe('choosing a mode', () => {
  it('prepares New style from the defaults and keeps explicit values and omissions', () => {
    const edited = setField(EMPTY_SCENARIO_DRAFT, saved, money, 'detail', 'brief')
    const draft = selectMode(edited, saved, money, 'new_style', resolvedMoney(saved))
    expect(toChanges(saved, draft).rows).toEqual([
      {
        ...money,
        set: {
          mode: 'new_style',
          variety: false,
          length: { min: 15, max: 40 },
          detail: 'brief',
        },
        reset: [],
      },
    ])
    expect(chosenMode(saved, draft, money)).toBe('new_style')
  })

  it('replaces the previous mode proposal rather than adding to it', () => {
    const current = resolvedMoney(saved)
    const first = selectMode(EMPTY_SCENARIO_DRAFT, saved, money, 'new_style', current)
    const second = selectMode(first, saved, money, 'close_match', current)
    expect(toChanges(saved, second).rows).toEqual([
      { ...money, set: { mode: 'close_match' }, reset: [] },
    ])
  })

  it('lets an explicit edit win over the mode’s proposal', () => {
    const staged = selectMode(
      EMPTY_SCENARIO_DRAFT,
      saved,
      money,
      'new_style',
      resolvedMoney(saved),
    )
    const draft = setField(staged, saved, money, 'register', 'conversational')
    expect(toChanges(saved, draft).rows[0]?.set.register).toBe('conversational')
  })

  it('stages nothing for the mode that is already saved with no other change', () => {
    const state: ScenarioState = {
      ...saved,
      rows: [{ ...money, settings: { mode: 'close_match' } }],
    }
    const draft = selectMode(
      EMPTY_SCENARIO_DRAFT,
      state,
      money,
      'close_match',
      resolvedMoney(state),
    )
    expect(hasChanges(toChanges(state, draft))).toBe(false)
  })
})

describe('splitting and joining rating groups', () => {
  it('sends a split only when it differs from the saved one', () => {
    const draft = setSplit(EMPTY_SCENARIO_DRAFT, saved, 'high', true)
    expect(toChanges(saved, draft)).toMatchObject({ splitHigh: true })
    expect(toChanges(saved, setSplit(draft, saved, 'high', false))).not.toHaveProperty(
      'splitHigh',
    )
  })

  it('lists the single-star settings a merge removes and drops unsaved work there', () => {
    const star: ScenarioScope = { scenario: 'star_2', language: 'all', topic: 'base' }
    const edited = setField(EMPTY_SCENARIO_DRAFT, saved, star, 'opening', 'regret')
    const merged = setSplit(edited, saved, 'low', false)
    expect(mergeLosses(saved, 'low').map((row) => row.scenario)).toEqual(['star_1'])
    expect(toChanges(saved, merged)).toEqual({ rows: [], details: [], splitLow: false })
  })
})

describe('commands', () => {
  const changes = toChanges(
    saved,
    setField(EMPTY_SCENARIO_DRAFT, saved, praise, 'closing', { action: 'omit' }),
  )

  it('carries the versions and no planned facts in Settings', () => {
    const preview = previewCommand({
      propertyId: PROPERTY_ID,
      versions: { account: 7, property: 3 },
      changes,
    })
    expect(preview).toEqual({
      kind: 'preview',
      propertyId: PROPERTY_ID,
      scope: 'property',
      expectedAccountVersion: 7,
      expectedPropertyVersion: 3,
      changes,
    })
  })

  it('applies the same property, versions and patch that were previewed', () => {
    const preview = previewCommand({
      propertyId: PROPERTY_ID,
      versions: { account: 0, property: 0 },
      changes,
    })
    expect(applyCommand(preview, 'v1.token')).toEqual({
      ...preview,
      kind: 'apply',
      confirmation: 'v1.token',
    })
  })

  it('passes detail changes from the directory through unchanged', () => {
    const details = [{ action: 'retire' as const, id: SIGNER_ID, expectedRevision: 2 }]
    expect(toChanges(saved, setDetails(EMPTY_SCENARIO_DRAFT, details)).details).toEqual(
      details,
    )
  })
})

describe('a refresh while editing', () => {
  it('flags only edits whose saved value changed and keeps independent ones', () => {
    const latest: ScenarioState = {
      ...saved,
      rows: [
        { ...money, settings: { register: 'formal', greeting: { action: 'omit' } } },
      ],
    }
    const draft = setField(
      setField(EMPTY_SCENARIO_DRAFT, saved, money, 'register', 'conversational'),
      saved,
      money,
      'detail',
      'brief',
    )
    const conflicts = overlappingEdits(saved, latest, draft)
    expect(conflicts).toEqual([{ scope: money, field: 'register' }])
    expect(toChanges(latest, dropEdits(draft, conflicts)).rows).toEqual([
      { ...money, set: { detail: 'brief' }, reset: [] },
    ])
  })
})

describe('changes from the details directory', () => {
  it('takes in detail changes and the uses the admin repointed or left out', () => {
    const edited = setField(EMPTY_SCENARIO_DRAFT, saved, money, 'detail', 'brief')
    const current = toChanges(saved, edited)
    const next = {
      ...current,
      rows: [
        {
          ...money,
          set: { ...current.rows[0]?.set, signature: { action: 'omit' as const } },
          reset: [],
        },
      ],
      details: [{ action: 'retire' as const, id: SIGNER_ID, expectedRevision: 2 }],
    }
    expect(toChanges(saved, absorbChanges(edited, saved, next))).toEqual({
      rows: [
        { ...money, set: { detail: 'brief', signature: { action: 'omit' } }, reset: [] },
      ],
      details: next.details,
    })
  })
})
