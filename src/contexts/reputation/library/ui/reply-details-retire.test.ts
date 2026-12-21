import { describe, expect, it } from 'vitest'
import { scopeKey } from '#/shared/reply-library/scenario-settings'
import { proposeScenarioChanges } from '../scenario-changes.contracts'
import type { ScenarioChanges } from '../scenario-voice.contracts'
import {
  DESK_ID,
  MANAGER_ID,
  NO_CHANGES,
  TEAM_ID,
  detailsState,
} from './reply-details-fixtures'
import { replacementChoices, retireDetail, undoRetirement } from './reply-details-retire'

const LOCAL = 'new-0f4b2c8e-7a1d-4e3b-9c6f-2d8a5b7e1c40'
const omit = { action: 'omit' } as const

describe('retiring a confirmed detail', () => {
  it('will not retire a detail in use until the admin chooses what replaces it', () => {
    expect(
      retireDetail({
        state: detailsState,
        changes: NO_CHANGES,
        id: MANAGER_ID,
        choice: null,
      }),
    ).toEqual({
      status: 'invalid',
      message:
        'Choose another signature or leave it out in the 3 places that use this one.',
    })
  })

  it('retires an unused detail at once', () => {
    const state = { ...detailsState, rows: [] }

    expect(
      retireDetail({ state, changes: NO_CHANGES, id: TEAM_ID, choice: null }),
    ).toMatchObject({
      status: 'staged',
      changes: {
        rows: [],
        details: [{ action: 'retire', id: TEAM_ID, expectedRevision: 1 }],
      },
    })
  })

  it('leaves it out explicitly in every remaining setting and stays a valid set of changes', () => {
    const result = retireDetail({
      state: detailsState,
      changes: NO_CHANGES,
      id: MANAGER_ID,
      choice: omit,
    })
    if (result.status !== 'staged') throw new Error(result.message)

    expect(result.changes.rows).toEqual([
      {
        scenario: 'money',
        language: 'all',
        topic: 'base',
        set: { signature: omit },
        reset: [],
      },
      {
        scenario: 'money',
        language: 'es-Latn',
        topic: 'parking',
        set: { signature: omit },
        reset: [],
      },
      {
        scenario: 'complaint',
        language: 'all',
        topic: 'base',
        set: { signature: omit },
        reset: [],
      },
    ])
    expect(proposeScenarioChanges(detailsState, result.changes)).toMatchObject({
      status: 'ready',
    })
  })

  it('merges a replacement into the admin’s own changes to the same setting', () => {
    const own: ScenarioChanges = {
      rows: [
        {
          scenario: 'complaint',
          language: 'all',
          topic: 'base',
          set: { variety: true },
          reset: ['signature'],
        },
      ],
      details: [],
    }

    const result = retireDetail({
      state: detailsState,
      changes: own,
      id: MANAGER_ID,
      choice: { action: 'use', value: TEAM_ID },
    })
    if (result.status !== 'staged') throw new Error(result.message)

    // A reset would fall back to the old signer, so the complaint setting gets the choice too.
    const team = { action: 'use', value: TEAM_ID } as const
    expect(result.changes.rows).toEqual([
      { ...own.rows[0], set: { variety: true, signature: team }, reset: [] },
      {
        scenario: 'money',
        language: 'all',
        topic: 'base',
        set: { signature: team },
        reset: [],
      },
      {
        scenario: 'money',
        language: 'es-Latn',
        topic: 'parking',
        set: { signature: team },
        reset: [],
      },
    ])
    expect(proposeScenarioChanges(detailsState, result.changes)).toMatchObject({
      status: 'ready',
    })
    expect(undoRetirement(result.changes, MANAGER_ID, result.restore)).toEqual(own)
  })

  it('leaves a setting the admin already pointed elsewhere untouched', () => {
    const own: ScenarioChanges = {
      rows: [
        {
          scenario: 'complaint',
          language: 'all',
          topic: 'base',
          set: { signature: { action: 'use', value: TEAM_ID } },
          reset: [],
        },
      ],
      details: [],
    }

    const result = retireDetail({
      state: detailsState,
      changes: own,
      id: MANAGER_ID,
      choice: omit,
    })
    if (result.status !== 'staged') throw new Error(result.message)

    expect(result.changes.rows[0]).toEqual(own.rows[0])
    expect(result.changes.rows.map(scopeKey)).toEqual([
      'complaint/all/base',
      'money/all/base',
      'money/es-Latn/parking',
    ])
  })

  it('answers a rejoined star on its group', () => {
    const state = {
      ...detailsState,
      splitLow: true,
      rows: [
        ...detailsState.rows,
        {
          scenario: 'star_1',
          language: 'en-Latn',
          topic: 'base',
          settings: { signature: { action: 'use', value: TEAM_ID } },
        } as const,
      ],
    }

    const result = retireDetail({
      state,
      changes: { rows: [], details: [], splitLow: false },
      id: TEAM_ID,
      choice: omit,
    })
    if (result.status !== 'staged') throw new Error(result.message)

    expect(result.changes.rows.map(scopeKey)).toEqual([
      'praise/all/base',
      'stars_1_2/en-Latn/base',
    ])
    expect(proposeScenarioChanges(state, result.changes)).toMatchObject({
      status: 'ready',
    })
  })

  it('refuses a replacement of the wrong type or one missing a needed language', () => {
    expect(
      retireDetail({
        state: detailsState,
        changes: NO_CHANGES,
        id: MANAGER_ID,
        choice: { action: 'use', value: DESK_ID },
      }),
    ).toEqual({
      status: 'invalid',
      message:
        'Choose a signature that has a version for every language these settings use.',
    })
  })

  it('offers only same-type details that cover each language in use', () => {
    const view = { ...detailsState }

    expect(
      replacementChoices(detailsState, view, MANAGER_ID, []).map((detail) => detail.id),
    ).toEqual([TEAM_ID])
    expect(replacementChoices(detailsState, view, MANAGER_ID, [TEAM_ID])).toEqual([])
    expect(replacementChoices(detailsState, view, DESK_ID, [])).toEqual([])
  })

  it('undoes a retirement and restores exactly the settings it changed', () => {
    const own: ScenarioChanges = {
      rows: [
        {
          scenario: 'money',
          language: 'all',
          topic: 'base',
          set: { variety: true },
          reset: [],
        },
      ],
      details: [],
    }
    const result = retireDetail({
      state: detailsState,
      changes: own,
      id: MANAGER_ID,
      choice: omit,
    })
    if (result.status !== 'staged') throw new Error(result.message)

    expect(undoRetirement(result.changes, MANAGER_ID, result.restore)).toEqual(own)
  })

  it('keeps a later edit to a setting when the retirement is undone', () => {
    const result = retireDetail({
      state: detailsState,
      changes: NO_CHANGES,
      id: MANAGER_ID,
      choice: omit,
    })
    if (result.status !== 'staged') throw new Error(result.message)
    const edited = {
      ...result.changes,
      rows: result.changes.rows.map((row) =>
        row.scenario === 'complaint'
          ? { ...row, set: { signature: { action: 'use', value: TEAM_ID } } }
          : row,
      ),
    } satisfies ScenarioChanges

    const undone = undoRetirement(edited, MANAGER_ID, result.restore)

    expect(undone.details).toEqual([])
    expect(undone.rows).toEqual([edited.rows[2]])
  })

  it('discards a new, unsaved detail together with the settings that chose it, and can bring both back', () => {
    const created: ScenarioChanges = {
      rows: [
        {
          scenario: 'praise',
          language: 'all',
          topic: 'base',
          set: { signature: { action: 'use', value: LOCAL } },
          reset: [],
        },
      ],
      details: [
        {
          action: 'create',
          localId: LOCAL,
          confirmed: true,
          kind: 'signer',
          label: 'Owner',
          forms: { all: { name: 'Sam Lee' } },
        },
      ],
    }

    const result = retireDetail({
      state: detailsState,
      changes: created,
      id: LOCAL,
      choice: omit,
    })
    if (result.status !== 'staged') throw new Error(result.message)

    expect(result.changes.details).toEqual([])
    expect(result.changes.rows).toEqual([
      { ...created.rows[0], set: { signature: omit } },
    ])
    expect(undoRetirement(result.changes, LOCAL, result.restore)).toEqual(created)
  })
})
