import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import type { Tx } from '#/shared/outbox/commit'
import {
  REPLY_SELECTION_EXCLUDED_RECORD_CLASSES,
  REPLY_SELECTION_RIGHTS_TABLE,
  purgeReplySelections,
  readReplySelectionExport,
} from './reply-selection-rights-store'

type Statement = Readonly<{ text: string; params: unknown[] }>

function fakeTx(result: Readonly<{ rows?: unknown[]; rowCount?: number }> = {}) {
  const statements: Statement[] = []
  const tx = {
    execute: async (query: SQL) => {
      const rendered = new PgDialect().sqlToQuery(query)
      statements.push({ text: rendered.sql, params: rendered.params })
      return { rows: result.rows ?? [], rowCount: result.rowCount ?? 0 }
    },
  } as unknown as Tx
  return { tx, statements }
}

const flat = (text: string) => text.replace(/\s+/g, ' ')

describe('Reply selection rights store', () => {
  it('names the one table it counts and removes', () => {
    expect(REPLY_SELECTION_RIGHTS_TABLE).toBe('reply_local_selections')
  })

  it('exports only live selections of the Organization, each under its Property', async () => {
    // Arrange
    const row = {
      property_id: 'p',
      review_id: 'r',
      reply_id: 'y',
      route: 'library_load',
      expires_at: '2026-12-20T10:00:00.000000Z',
    }
    const { tx, statements } = fakeTx({ rows: [row] })

    // Act
    const exported = await readReplySelectionExport(tx, 'org-asked')

    // Assert
    expect(exported).toEqual({ replyLocalSelections: [row] })
    expect(statements).toHaveLength(1)
    const [statement] = statements
    const text = flat(statement?.text ?? '')
    const organization = statement?.params.indexOf('org-asked') ?? -1
    expect(organization).toBeGreaterThan(-1)
    expect(text).toContain(`selection.organization_id = $${organization + 1}`)
    expect(text).toContain('selection.expires_at > transaction_timestamp()')
    expect(text).toContain(`reply.source = 'internal'`)
    expect(text).toMatch(/SELECT selection\.property_id, selection\.review_id/)
  })

  it('never exports the reversible choice or an opaque reference that could be used again', async () => {
    const { tx, statements } = fakeTx()

    await readReplySelectionExport(tx, 'org-asked')

    const select = flat(statements[0]?.text ?? '').split(' FROM ')[0] ?? ''
    for (const column of ['choice', 'selection_id', 'input_version', 'organization_id']) {
      expect(select).not.toMatch(new RegExp(`\\b${column}\\b`))
    }
    expect(select).toMatch(/\broute\b/)
    expect(select).toMatch(/\bexpires_at\b/)
  })

  it('removes every selection of a Property request, expired or live, and reports the rows', async () => {
    const { tx, statements } = fakeTx({ rowCount: 3 })

    const deleted = await purgeReplySelections(tx, {
      organizationId: 'org',
      propertyId: 'property-a',
    })

    expect(deleted).toBe(3)
    expect(statements).toHaveLength(1)
    expect(flat(statements[0]?.text ?? '')).toBe(
      'DELETE FROM reply_local_selections WHERE organization_id = $1 AND property_id = $2',
    )
    expect(statements[0]?.params).toEqual(['org', 'property-a'])
  })

  it('removes every selection of an Organization request', async () => {
    const { tx, statements } = fakeTx({ rowCount: 0 })

    const deleted = await purgeReplySelections(tx, { organizationId: 'org' })

    expect(deleted).toBe(0)
    expect(flat(statements[0]?.text ?? '')).toBe(
      'DELETE FROM reply_local_selections WHERE organization_id = $1',
    )
    expect(statements[0]?.params).toEqual(['org'])
  })

  it('declares the withheld choice and the retired library links as excluded classes', () => {
    expect(REPLY_SELECTION_EXCLUDED_RECORD_CLASSES).toEqual([
      {
        recordClass: 'reply_local_selection_choice',
        reasonCode: 'reversible_rating_material',
      },
      {
        recordClass: 'legacy_reply_library_links',
        reasonCode: 'reversible_rating_material',
      },
    ])
    expect(Object.isFrozen(REPLY_SELECTION_EXCLUDED_RECORD_CLASSES)).toBe(true)
  })
})
