import { describe, expect, it } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import type { ResolvedScenarioVoice } from '#/shared/reply-library/scenario-voice'
import {
  detailChoices,
  fieldAvailable,
  fieldChoices,
  fieldViews,
} from './reply-scenario-fields'
import {
  EMPTY_SCENARIO_DRAFT,
  prospectiveState,
  resetField,
  setField,
  toChanges,
  type ScenarioDraft,
} from './reply-scenario-model'
import { resolveInherited, resolveScope } from './reply-scenario-resolve'
import { situationGroups, sourceLabel } from './reply-scenario-situations'

const voice = resolveVoice(BUILTIN_REPLY_VOICE, null, null)
const SIGNER_ID = '20000000-0000-4000-8000-000000000201'
const complaintAll: ScenarioScope = {
  scenario: 'complaint',
  language: 'all',
  topic: 'base',
}
const complaintEs: ScenarioScope = { ...complaintAll, language: 'es-Latn' }

const state: ScenarioState = {
  ...EMPTY_SCENARIO_STATE,
  rows: [
    { ...complaintAll, settings: { register: 'formal' } },
    { ...complaintEs, settings: { register: 'conversational' } },
  ],
  details: [
    {
      id: SIGNER_ID,
      revision: 1,
      kind: 'signer',
      label: 'Ana, front office',
      forms: { 'es-Latn': { name: 'Ana' } },
    },
  ],
}

function ready(value: ReturnType<typeof resolveScope>): ResolvedScenarioVoice {
  if (value.status !== 'ready') throw new Error(value.reason)
  return value
}

function views(scope: ScenarioScope, draft: ScenarioDraft = EMPTY_SCENARIO_DRAFT) {
  const proposal = prospectiveState(state, toChanges(state, draft))
  if (proposal.status !== 'ready') throw new Error(proposal.message)
  const input = { state: proposal.state, voice, scope, group: 'es-Latn' as const }
  return fieldViews({
    state,
    draft,
    scope,
    effective: ready(resolveScope(input)),
    inherited: ready(resolveInherited(input)),
  })
}

function view(scope: ScenarioScope, field: string, draft?: ScenarioDraft) {
  const found = views(scope, draft).find((item) => item.field === field)
  if (!found) throw new Error(`No ${field} field.`)
  return found
}

describe('direct and inherited settings', () => {
  it('shows what All languages gives, not what a Spanish row puts on top', () => {
    expect(view(complaintAll, 'register')).toMatchObject({
      direct: true,
      value: 'Formal',
      source: 'Complaint · All languages',
      inherited: 'Neutral',
      inheritedSource: 'the built-in default',
    })
  })

  it('shows the language row as direct and All languages as what it inherits', () => {
    expect(view(complaintEs, 'register')).toMatchObject({
      direct: true,
      value: 'Conversational',
      inherited: 'Formal',
      inheritedSource: 'Complaint · All languages',
    })
  })

  it('marks an unsaved change and a return to the inherited value', () => {
    const changed = setField(EMPTY_SCENARIO_DRAFT, state, complaintEs, 'detail', 'brief')
    const reset = resetField(EMPTY_SCENARIO_DRAFT, state, complaintEs, 'register')
    expect(view(complaintEs, 'detail', changed)).toMatchObject({
      pending: 'changed',
      value: 'Brief',
    })
    expect(view(complaintEs, 'register', reset)).toMatchObject({
      pending: 'reset',
      direct: true,
      value: 'Formal',
    })
  })

  it('names the source of an inherited omission in words', () => {
    expect(sourceLabel('praise/all/base')).toBe('Praise · All languages')
    expect(sourceLabel('property')).toBe('this property’s reply voice')
  })
})

describe('choices offered for a situation', () => {
  it('offers order only where the situation has a choice of order', () => {
    expect(fieldAvailable('order', complaintAll)).toBe(false)
    expect(fieldAvailable('order', { ...complaintAll, scenario: 'mixed' })).toBe(true)
  })

  it('offers emoji and a named sentence only for positive situations', () => {
    expect(fieldAvailable('emojiMode', complaintAll)).toBe(false)
    expect(fieldAvailable('namePlacement', { ...complaintAll, scenario: 'praise' })).toBe(
      true,
    )
    expect(fieldAvailable('useFirstName', { ...complaintAll, scenario: 'serious' })).toBe(
      false,
    )
  })

  it('offers an invitation to return only for written praise', () => {
    const values = (scope: ScenarioScope) =>
      fieldChoices('closing', scope).map((choice) => choice.value)
    expect(values({ ...complaintAll, scenario: 'praise' })).toContain('return')
    expect(values({ ...complaintAll, scenario: 'stars_4_5' })).not.toContain('return')
  })

  it('lists a detail only where it is confirmed for every language in scope', () => {
    expect(detailChoices(state, 'signer', complaintEs)).toEqual([
      { value: SIGNER_ID, label: 'Ana, front office' },
    ])
    expect(detailChoices(state, 'signer', complaintAll)).toEqual([])
    expect(detailChoices(state, 'contact', complaintEs)).toEqual([])
  })
})

describe('situations', () => {
  it('lists single stars only inside a split group', () => {
    const ratings = (value: ScenarioState) => situationGroups(value)[1]?.situations
    expect(ratings(state)).toEqual(['stars_1_2', 'stars_3', 'stars_4_5'])
    expect(ratings({ ...state, splitHigh: true })).toEqual([
      'stars_1_2',
      'stars_3',
      'stars_4_5',
      'star_4',
      'star_5',
    ])
  })
})
