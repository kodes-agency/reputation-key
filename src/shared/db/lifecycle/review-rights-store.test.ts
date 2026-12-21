import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'
import type { Database } from '#/shared/db'
import type { ReplyScopeEffects } from '#/shared/db/reply-scope-effects'
import type { Tx } from '#/shared/outbox/commit'
import {
  REVIEW_RIGHTS_TABLES,
  closeReviewInTx,
  readReviewRightsExport,
  readReviewRightsReport,
} from './review-rights-store'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()

/** One present row with every count and closure blocker at zero. */
const ROW = Object.freeze({
  present: 1,
  held: 0,
  active_reply_publications: 0,
  unsettled_provider_attempts: 0,
  unfenced_sync_schedules: 0,
  open_provider_snapshot_runs: 0,
})

/** Answers every statement with ROW. */
function fakeTx() {
  const statements: string[] = []
  const tx = {
    execute: async (query: SQL) => {
      statements.push(flat(new PgDialect().sqlToQuery(query).sql))
      return { rows: [ROW], rowCount: 0 }
    },
  } as unknown as Tx
  const db = {
    transaction: async (run: (inner: Tx) => Promise<unknown>) => run(tx),
  } as unknown as Database
  return { tx, db, statements }
}

const effects = (log: string[]): ReplyScopeEffects =>
  new Proxy({} as ReplyScopeEffects, {
    get: (_target, name) =>
      vi.fn(async () => {
        log.push(`effect:${String(name)}`)
        return 0
      }),
  })

/** The SELECT list of the Reply projection. */
function replyColumns(statements: ReadonlyArray<string>): string {
  const reply = statements.find(
    (text) => text.includes('FROM replies WHERE') && text.includes('reply_language_tag'),
  )
  expect(reply).toBeDefined()
  return (reply ?? '').split(' FROM replies ')[0] ?? ''
}

describe('Review rights store and the reply selections', () => {
  it('counts and closes reply selections in both request scopes, right after the replies', () => {
    for (const scope of ['organization', 'property'] as const) {
      const tables = REVIEW_RIGHTS_TABLES[scope]
      expect(tables.indexOf('reply_local_selections')).toBe(tables.indexOf('replies') + 1)
    }
  })

  it('reports reply selections held in the scope, expired ones included', async () => {
    const { db, statements } = fakeTx()

    const lines = await readReviewRightsReport(
      db,
      { organizationId: 'org', propertyId: 'property-a' },
      NOW,
    )

    expect(lines[0]).toContain(' reply_local_selections=0 ')
    expect(statements).toContain(
      'SELECT count(*)::int AS held FROM "reply_local_selections" WHERE organization_id = $1 AND property_id = $2',
    )
  })

  it('exports replies without any layered library link, voice choice or frame template', async () => {
    const { db, statements } = fakeTx()

    await readReviewRightsExport(db, 'org')

    const columns = replyColumns(statements)
    for (const legacy of [
      'template_layer',
      'template_ref',
      'template_revision',
      'template_wording_key',
      'voice_digest',
      'voice_choices',
      'origin_reply_template_id',
    ]) {
      expect(columns, legacy).not.toMatch(new RegExp(`\\b${legacy}\\b`))
    }
  })

  it('exports the content-free saved origin and no opaque reference that could be used again', async () => {
    const { db, statements } = fakeTx()

    await readReviewRightsExport(db, 'org')

    const columns = replyColumns(statements)
    expect(columns).toMatch(/\borigin_kind\b/)
    for (const reference of [
      'origin_selection_id',
      'origin_input_version',
      'submitted_input_version',
      'origin_writer',
      'detail_blocks',
    ]) {
      expect(columns, reference).not.toMatch(new RegExp(`\\b${reference}\\b`))
    }
  })

  it('exports live selections apart from the replies and lists what it withholds', async () => {
    const { db, statements } = fakeTx()

    const exported = await readReviewRightsExport(db, 'org')

    expect(exported.replyLocalSelections).toEqual([ROW])
    expect(
      statements.some((text) =>
        text.includes('selection.expires_at > transaction_timestamp()'),
      ),
    ).toBe(true)
    expect(exported.excludedRecordClasses.map((entry) => entry.recordClass)).toEqual(
      expect.arrayContaining([
        'reply_local_selection_choice',
        'legacy_reply_library_links',
      ]),
    )
  })

  it('removes the scope selections before any source or reply content is touched', async () => {
    const { tx, statements } = fakeTx()
    const log: string[] = []
    const recording = {
      execute: async (query: SQL) => {
        const result = await tx.execute(query)
        log.push(statements.at(-1) ?? '')
        return result
      },
    } as unknown as Tx

    const outcome = await closeReviewInTx(
      recording,
      effects(log),
      { organizationId: 'org', propertyId: 'property-a' },
      NOW,
    )

    expect(outcome.ok).toBe(true)
    const at = (needle: string) => log.findIndex((entry) => entry.includes(needle))
    const selections = at(
      'DELETE FROM reply_local_selections WHERE organization_id = $1 AND property_id = $2',
    )
    expect(selections).toBeGreaterThan(-1)
    expect(selections).toBeLessThan(at('DELETE FROM "review_source_contents"'))
    expect(selections).toBeLessThan(at('effect:scrubPropertyReplyContent'))
  })
})
