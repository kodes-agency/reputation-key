import { describe, expect, it } from 'vitest'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioState,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import { proposeScenarioChanges } from './scenario-changes.contracts'
import type { ScenarioChanges, ScenarioRowChange } from './scenario-voice.contracts'

const manager: VoiceDetail = {
  id: '984886bb-c430-4c79-9307-215615c9cf42',
  revision: 4,
  kind: 'signer',
  forms: { all: { title: 'Manager' } },
  label: 'Duty manager',
}
const row = {
  scenario: 'money',
  language: 'all',
  topic: 'base',
  settings: { signature: { action: 'use', value: manager.id } },
} as const
const current: ScenarioState = {
  ...EMPTY_SCENARIO_STATE,
  details: [manager],
  rows: [
    row,
    { ...row, scenario: 'complaint' },
    {
      scenario: 'money',
      language: 'es-Latn',
      topic: 'parking',
      settings: { signature: { action: 'omit' } },
    },
  ],
}
const replace = {
  id: manager.id,
  expectedRevision: 4,
  kind: manager.kind,
  action: 'replace',
  confirmed: true,
  label: manager.label,
  forms: { all: { title: 'Director' } },
} as const
const retire = { action: 'retire', id: manager.id, expectedRevision: 4 } as const
const omit: ScenarioRowChange = {
  scenario: 'money',
  language: 'all',
  topic: 'base',
  set: { signature: { action: 'omit' } },
  reset: [],
}
const plan = (delta: Partial<ScenarioChanges>, state = current) =>
  proposeScenarioChanges(state, { rows: [], details: [], ...delta })
describe('staging a change at one property', () => {
  it('requires replacing or omitting the retired signer even when resetting its row or rejoining stars', () => {
    const reset: ScenarioRowChange = { ...omit, set: {}, reset: ['signature'] }
    expect(
      plan({ rows: [reset, { ...reset, scenario: 'complaint' }], details: [retire] }),
    ).toMatchObject({ status: 'invalid' })
    const splitState: ScenarioState = {
      ...current,
      splitLow: true,
      rows: [{ ...row, scenario: 'star_1' }],
    }
    expect(plan({ splitLow: false, details: [retire] }, splitState)).toMatchObject({
      status: 'invalid',
    })
    expect(
      plan(
        {
          splitLow: false,
          details: [retire],
          rows: [{ ...omit, scenario: 'stars_1_2' }],
        },
        splitState,
      ),
    ).toMatchObject({ status: 'ready' })
  })
  it('changes one shared signer once without rewriting an exception or mutating the old snapshot', () => {
    const next = plan({ details: [replace] })
    expect(next).toMatchObject({
      status: 'ready',
      changed: true,
      state: {
        rows: current.rows,
        details: [{ ...manager, revision: 5, forms: replace.forms }],
      },
    })
    expect(current.details[0]?.forms.all).toEqual({ title: 'Manager' })
  })
  it('returns a conflict for a retired or newer entry, including a no-op', () => {
    expect(plan({ details: [{ ...replace, expectedRevision: 3 }] })).toMatchObject({
      status: 'conflict',
    })
    expect(plan({ details: [retire] }, EMPTY_SCENARIO_STATE)).toMatchObject({
      status: 'conflict',
    })
  })
  it('recognises unchanged values, independent of JSON key order', () => {
    expect(plan({ details: [{ ...replace, forms: manager.forms }] })).toMatchObject({
      status: 'ready',
      changed: false,
      state: current,
    })
  })
  it('will not retire an entry with even one remaining reference', () => {
    expect(plan({ rows: [omit], details: [retire] })).toMatchObject({ status: 'invalid' })
    expect(
      plan({ rows: [omit, { ...omit, scenario: 'complaint' }], details: [retire] }),
    ).toMatchObject({ status: 'ready', changed: true, state: { details: [] } })
  })
  it('requires the correct property, kind and a confirmed form for each targeted language', () => {
    expect(
      plan({ rows: [{ ...omit, set: row.settings }] }, EMPTY_SCENARIO_STATE),
    ).toMatchObject({ status: 'invalid' })
    expect(
      plan({ rows: [{ ...omit, set: { contact: row.settings.signature } }] }),
    ).toMatchObject({ status: 'invalid' })
    expect(
      plan({ details: [{ ...replace, forms: { 'es-Latn': { title: 'Gerente' } } }] }),
    ).toMatchObject({ status: 'invalid' })
  })
  it('keeps an explicit omission on reset of another field and deletes an empty override', () => {
    const narrow = { ...omit, language: 'es-Latn', topic: 'parking' } as const
    expect(plan({ rows: [{ ...narrow, set: {}, reset: ['contact'] }] })).toMatchObject({
      status: 'ready',
      changed: false,
    })
    expect(plan({ rows: [{ ...narrow, set: {}, reset: ['signature'] }] })).toMatchObject({
      status: 'ready',
      changed: true,
      state: { rows: current.rows.slice(0, 2) },
    })
  })
  it('retains the parent behind a split and deletes only the children of the rejoined group', () => {
    const child: ScenarioRowChange = { ...omit, scenario: 'star_4' }
    expect(plan({ rows: [child] })).toMatchObject({ status: 'invalid' })
    const result = plan(
      {
        rows: [
          { ...omit, scenario: 'stars_4_5' },
          child,
          { ...omit, scenario: 'star_1' },
        ],
        splitHigh: true,
        splitLow: true,
      },
      EMPTY_SCENARIO_STATE,
    )
    expect(result).toMatchObject({ status: 'ready', changed: true })
    if (result.status !== 'ready') throw new Error('Expected to split the group')
    const merged = plan({ splitHigh: false }, result.state)
    if (merged.status !== 'ready') throw new Error('Expected to rejoin the group')
    expect(merged.state.splitLow).toBe(true)
    expect(merged.state.rows.map((r) => r.scenario)).toEqual(['stars_4_5', 'star_1'])
  })
})
