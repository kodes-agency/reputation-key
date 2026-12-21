import { describe, expect, it } from 'vitest'
import { scopeKey } from '#/shared/reply-library/scenario-settings'
import { DESK_ID, MANAGER_ID, TEAM_ID, detailsState } from './reply-details-fixtures'
import { detailUses } from './reply-details-uses'

const keys = (scopes: readonly Parameters<typeof scopeKey>[0][]) => scopes.map(scopeKey)

describe('where a confirmed detail is used', () => {
  it('groups inherited situations under the setting that chooses the detail', () => {
    const uses = detailUses(detailsState, MANAGER_ID)

    expect(uses.groups.map((group) => scopeKey(group.source))).toEqual([
      'money/all/base',
      'money/es-Latn/parking',
      'complaint/all/base',
    ])
    expect(keys(uses.groups[2]?.situations ?? [])).toEqual([
      'complaint/en-Latn/base',
      'complaint/es-Latn/base',
      'complaint/bg-Cyrl/base',
    ])
    // A topic with its own setting splits off. The other languages still inherit the case.
    expect(keys(uses.groups[0]?.situations ?? [])).toEqual([
      'money/en-Latn/base',
      'money/en-Latn/parking',
      'money/es-Latn/base',
      'money/bg-Cyrl/base',
      'money/bg-Cyrl/parking',
    ])
    expect(keys(uses.groups[1]?.situations ?? [])).toEqual(['money/es-Latn/parking'])
    expect(uses.situations).toBe(9)
  })

  it('never counts a situation where a narrower setting chose another detail or left it out', () => {
    const state = {
      ...detailsState,
      rows: [
        ...detailsState.rows,
        {
          scenario: 'complaint',
          language: 'es-Latn',
          topic: 'base',
          settings: { signature: { action: 'omit' } },
        } as const,
        {
          scenario: 'complaint',
          language: 'bg-Cyrl',
          topic: 'base',
          settings: { signature: { action: 'use', value: TEAM_ID } },
        } as const,
      ],
    }

    const uses = detailUses(state, MANAGER_ID)

    const complaint = uses.groups.find((group) => group.source.scenario === 'complaint')
    expect(keys(complaint?.situations ?? [])).toEqual(['complaint/en-Latn/base'])
    expect(
      keys(detailUses(state, TEAM_ID).groups.flatMap((group) => group.situations)),
    ).toEqual(expect.arrayContaining(['complaint/bg-Cyrl/base', 'praise/en-Latn/base']))
  })

  it('keeps a fully shadowed setting as a direct reference with no situations', () => {
    const state = {
      ...detailsState,
      rows: (['en-Latn', 'es-Latn', 'bg-Cyrl'] as const).reduce(
        (rows, language) => [
          ...rows,
          {
            scenario: 'praise',
            language,
            topic: 'base',
            settings: { signature: { action: 'omit' } },
          } as const,
        ],
        detailsState.rows,
      ),
    }

    const uses = detailUses(state, TEAM_ID)

    expect(uses.groups).toEqual([
      { source: { scenario: 'praise', language: 'all', topic: 'base' }, situations: [] },
    ])
    expect(uses.situations).toBe(0)
    expect(keys(uses.direct)).toEqual(['praise/all/base'])
  })

  it('follows the rating group into each star once the group is split, keeping the group setting', () => {
    const uses = detailUses({ ...detailsState, splitLow: true }, DESK_ID)
    const group = uses.groups.find((entry) => entry.source.scenario === 'stars_1_2')

    expect(keys(group?.situations ?? [])).toEqual([
      'star_1/en-Latn/base',
      'star_1/es-Latn/base',
      'star_1/bg-Cyrl/base',
      'star_2/en-Latn/base',
      'star_2/es-Latn/base',
      'star_2/bg-Cyrl/base',
    ])
    expect(keys(uses.direct)).toEqual(['complaint/all/base', 'stars_1_2/all/base'])
    expect(keys(uses.groups.map((entry) => entry.source))).toEqual(keys(uses.direct))
  })

  it('reports no use for a detail nothing chooses', () => {
    expect(detailUses({ ...detailsState, rows: [] }, MANAGER_ID)).toEqual({
      direct: [],
      groups: [],
      situations: 0,
    })
  })
})
