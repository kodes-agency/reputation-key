import { describe, expect, it } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  AI_EXPORT_DRAFT_MEASUREMENT_COLUMNS,
  AI_EXPORT_DRAFT_MEASUREMENT_LINK_COLUMNS,
  checkedDraftMeasurementExport,
  draftMeasurementLinksQuery,
  draftMeasurementsQuery,
} from './ai-draft-measurement-export.server'

const P = '00000000-0000-4000-8000-00000000000a'
const Q = '00000000-0000-4000-8000-00000000000b'
const G1 = '00000000-0000-4000-8000-000000000001'
const G2 = '00000000-0000-4000-8000-000000000002'
const REPLY = '00000000-0000-4000-8000-0000000000aa'

function generation(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    measurement_id: G1,
    property_id: P,
    contract: 'v2',
    intent: 'explicit',
    trigger: 'draft',
    language: 'en-Latn-US',
    tone: 'professional',
    rating_band: 'middle',
    provider_attempts: 1,
    outcome: 'ready',
    refusal_code: null,
    latency_ms: 120,
    created_at: '2026-09-01T00:00:00.000000Z',
    draft_pressed: true,
    try_again_pressed: false,
    shorter_pressed: false,
    tone_pressed: false,
    shown_at: null,
    superseded_at: null,
    dismissed_at: null,
    adopted_at: null,
    submitted_at: null,
    published_at: null,
    undone_at: null,
    edit_distance: null,
    edited_before_submit: null,
    ...overrides,
  }
}

function link(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    property_id: P,
    reply_id: REPLY,
    reply_revision: '1',
    measurement_id: G1,
    ends_before_revision: null,
    ...overrides,
  }
}

describe('draft measurement export rows', () => {
  it('keeps only the allowlisted generation fields', () => {
    const { generations } = checkedDraftMeasurementExport(
      [
        generation({
          operation_id: 'never',
          request_key: 'never',
          actor_user_id: 'never',
          review_id: 'never',
          case: 'never',
          base_reply_revision: 3,
        }),
      ],
      [],
    )

    expect(Object.keys(generations[0]!)).toEqual([...AI_EXPORT_DRAFT_MEASUREMENT_COLUMNS])
    expect(JSON.stringify(generations)).not.toContain('never')
  })

  it('exports no Undo time for a v1 or v2 generation', () => {
    const { generations } = checkedDraftMeasurementExport(
      [
        generation({ contract: 'v1', undone_at: '2026-09-02T00:00:00.000000Z' }),
        generation({
          measurement_id: G2,
          contract: 'v2',
          undone_at: '2026-09-02T00:00:00.000000Z',
        }),
      ],
      [],
    )

    expect(generations.map((row) => row.undone_at)).toEqual([null, null])
  })

  it('exports the first Undo time of a v3 generation with the unrecorded band', () => {
    const { generations } = checkedDraftMeasurementExport(
      [
        generation({
          contract: 'v3',
          rating_band: 'unrecorded',
          undone_at: '2026-09-02T00:00:00.000000Z',
        }),
      ],
      [],
    )

    expect(generations[0]).toMatchObject({
      contract: 'v3',
      rating_band: 'unrecorded',
      undone_at: '2026-09-02T00:00:00.000000Z',
    })
  })

  it.each(['low', 'middle', 'high', null])(
    'refuses a v3 generation whose rating band is %s',
    (band) => {
      expect(() =>
        checkedDraftMeasurementExport(
          [generation({ contract: 'v3', rating_band: band })],
          [],
        ),
      ).toThrow(/v3 generation carries a rating band/)
    },
  )

  it('refuses an unknown contract and an unrecorded band on an earlier contract', () => {
    expect(() =>
      checkedDraftMeasurementExport([generation({ contract: 'v4' })], []),
    ).toThrow(/unknown contract/)
    expect(() =>
      checkedDraftMeasurementExport([generation({ rating_band: 'unrecorded' })], []),
    ).toThrow(/rating band/)
  })

  it('refuses a generation exported twice', () => {
    expect(() => checkedDraftMeasurementExport([generation(), generation()], [])).toThrow(
      /generation appears twice/,
    )
  })

  it('writes revisions as safe integers and keeps only the allowlisted link fields', () => {
    const { links } = checkedDraftMeasurementExport(
      [generation()],
      [link({ ends_before_revision: '3', generation_id: 'never' })],
    )

    expect(Object.keys(links[0]!)).toEqual([...AI_EXPORT_DRAFT_MEASUREMENT_LINK_COLUMNS])
    expect(links[0]).toMatchObject({ reply_revision: 1, ends_before_revision: 3 })
    expect(() =>
      checkedDraftMeasurementExport(
        [generation()],
        [link({ reply_revision: '9007199254740993' })],
      ),
    ).toThrow(/revision/)
  })

  it('accepts a chain that ends in a null link after an exported generation', () => {
    const { links } = checkedDraftMeasurementExport(
      [generation(), generation({ measurement_id: G2 })],
      [
        link({ ends_before_revision: '3' }),
        link({ reply_revision: '3', measurement_id: G2, ends_before_revision: '5' }),
        link({ reply_revision: '5', measurement_id: null }),
      ],
    )

    expect(links.map((row) => [row.reply_revision, row.measurement_id])).toEqual([
      [1, G1],
      [3, G2],
      [5, null],
    ])
  })

  it('refuses a link to a generation the export leaves out or files elsewhere', () => {
    expect(() =>
      checkedDraftMeasurementExport([generation()], [link({ measurement_id: G2 })]),
    ).toThrow(/link names a generation the export leaves out/)
    expect(() =>
      checkedDraftMeasurementExport([generation()], [link({ property_id: Q })]),
    ).toThrow(/link names a generation the export leaves out/)
  })

  it('refuses a null link that does not end an exported generation', () => {
    expect(() =>
      checkedDraftMeasurementExport([generation()], [link({ measurement_id: null })]),
    ).toThrow(/null link ends no exported generation/)
    expect(() =>
      checkedDraftMeasurementExport(
        [generation()],
        [link(), link({ reply_id: G2, reply_revision: '2', measurement_id: null })],
      ),
    ).toThrow(/null link ends no exported generation/)
  })

  it('refuses an end at or before its own revision and a repeated revision', () => {
    expect(() =>
      checkedDraftMeasurementExport(
        [generation()],
        [link({ reply_revision: '3', ends_before_revision: '3' })],
      ),
    ).toThrow(/ends before it starts/)
    expect(() => checkedDraftMeasurementExport([generation()], [link(), link()])).toThrow(
      /revision appears twice/,
    )
  })

  it('refuses a reply whose links name two Properties', () => {
    expect(() =>
      checkedDraftMeasurementExport(
        [generation(), generation({ measurement_id: G2, property_id: Q })],
        [link(), link({ reply_revision: '2', measurement_id: G2, property_id: Q })],
      ),
    ).toThrow(/reply is filed under two Properties/)
  })
})

describe('draft measurement export queries', () => {
  const dialect = new PgDialect()

  it('binds both reads to the Organization and to enabled Reply Drafting consent', () => {
    for (const statement of [
      draftMeasurementsQuery('org-a'),
      draftMeasurementLinksQuery('org-a'),
    ]) {
      const query = dialect.sqlToQuery(statement)
      expect(query.params).toContain('org-a')
      expect(query.sql).toContain("merchant.state = 'enabled'")
      expect(query.sql).toContain(
        "merchant.capabilities @> ARRAY['reply_drafting']::text[]",
      )
      expect(query.sql).toContain(
        'operation.authorization_lineage_id = merchant.authorization_lineage_id',
      )
      expect(query.sql).toContain(
        "operation.capability_fences->>'replyDraftingEpoch' = merchant.reply_drafting_epoch::text",
      )
    }
  })

  it('reads no request key, operation, actor, review, case or rating source', () => {
    const select = dialect
      .sqlToQuery(draftMeasurementsQuery('org-a'))
      .sql.split(/\bFROM ai_draft_measurements\b/)[0]!

    for (const column of [
      'request_key',
      'operation_id',
      'actor_user_id',
      'review_id',
      '"case"',
      'rating ',
      'base_reply_revision',
    ]) {
      expect(select).not.toContain(column)
    }
  })

  it('bounds each link by the reply’s next change, exported or not', () => {
    const query = dialect.sqlToQuery(draftMeasurementLinksQuery('org-a')).sql

    expect(query).toContain('lead(link.reply_revision) OVER reply_order')
    expect(query).toContain('least(chain.ends_before_revision, chain.next_revision)')
    expect(query).toContain('exported.adopted_reply_id = reply.id')
    expect(query).toContain('exported.review_id = review.id')
  })
})
