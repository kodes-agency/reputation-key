import { describe, expect, it } from 'vitest'
import type { ScenarioChanges } from '../scenario-voice.contracts'
import {
  DESK_ID,
  MANAGER_ID,
  detailsState,
  managerComparison,
  managerReplaced,
} from './reply-details-fixtures'
import { detailChangeSummaries, impactGroups } from './reply-details-impact-model'

describe('the review of staged detail changes', () => {
  it('lists each language of a changed detail with its old and new wording', () => {
    expect(detailChangeSummaries(detailsState, managerReplaced)).toEqual([
      {
        key: MANAGER_ID,
        action: 'replace',
        kind: 'signer',
        label: 'Front office manager',
        forms: [
          {
            language: 'all',
            before: 'Maria Ivanova, Front office manager',
            after: 'Daniel Brooks, Front office manager',
          },
          {
            language: 'es-Latn',
            before: 'Maria Ivanova, Gerente de recepción',
            after: 'Daniel Brooks, Gerente de recepción',
          },
        ],
      },
    ])
  })

  it('names a new entry and a retired one with only the side that exists', () => {
    const changes: ScenarioChanges = {
      rows: [],
      details: [
        {
          action: 'create',
          localId: 'new-a1',
          confirmed: true,
          kind: 'contact',
          label: 'Desk phone',
          forms: { 'bg-Cyrl': '+359 2 123 4567' },
        },
        { action: 'retire', id: DESK_ID, expectedRevision: 1 },
      ],
    }

    expect(detailChangeSummaries(detailsState, changes)).toEqual([
      {
        key: 'new-a1',
        action: 'create',
        kind: 'contact',
        label: 'Desk phone',
        forms: [{ language: 'bg-Cyrl', before: null, after: '+359 2 123 4567' }],
      },
      {
        key: DESK_ID,
        action: 'retire',
        kind: 'contact',
        label: 'Front desk email',
        forms: [{ language: 'all', before: 'frontdesk@example.com', after: null }],
      },
    ])
  })

  it('groups situations with the same change and keeps each exact situation', () => {
    const groups = impactGroups(managerComparison.impacts)

    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({
      field: 'signature',
      before: 'Maria Ivanova, Front office manager',
      after: 'Daniel Brooks, Front office manager',
      sources: ['complaint/all/base'],
      situations: [
        {
          scope: { scenario: 'complaint', language: 'en-Latn' },
          rating: 2,
          retainedGroup: false,
          beforeSource: 'complaint/all/base',
          afterSource: 'complaint/all/base',
        },
        { scope: { scenario: 'complaint', language: 'bg-Cyrl' }, rating: 2 },
      ],
    })
    // The same change from two settings is one group. Each situation keeps its own source.
    expect(groups[1]?.situations.map((entry) => entry.scope.scenario)).toEqual([
      'complaint',
      'money',
    ])
    expect(groups[1]?.sources).toEqual(['complaint/all/base', 'money/es-Latn/parking'])
  })
})
