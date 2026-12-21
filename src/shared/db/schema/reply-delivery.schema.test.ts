import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { it, expect } from 'vitest'
import { replyLocalSelections } from './reply-local-selections.schema'
import { replies, replyPublicationAuthorizations } from './review.schema'

it('preserves legacy replies and keeps per-source choices in the expiring child', () => {
  for (const column of [
    replies.submittedInputVersion,
    replyPublicationAuthorizations.reviewedInputVersion,
    replies.originInputVersion,
    replies.originSelectionId,
  ]) {
    expect(column.getSQLType()).toBe('uuid')
    expect(column.notNull).toBe(false)
    expect(column.default).toBeUndefined()
  }
  const selection = getTableConfig(replyLocalSelections)
  expect(selection.columns.map((c) => c.name).sort()).toEqual([
    'choice',
    'expires_at',
    'input_version',
    'organization_id',
    'property_id',
    'reply_id',
    'review_id',
    'route',
    'selection_id',
  ])
  expect(
    selection.foreignKeys.map((k) => [
      getTableName(k.reference().foreignTable),
      k.onDelete,
    ]),
  ).toEqual(
    expect.arrayContaining([
      ['replies', 'cascade'],
      ['review_source_contents', 'cascade'],
    ]),
  )
  const scoped = selection.foreignKeys.find(
    (k) => getTableName(k.reference().foreignTable) === 'reviews',
  )
  expect(scoped?.reference().columns.map((c) => c.name)).toEqual([
    'organization_id',
    'property_id',
    'review_id',
  ])
  expect(getTableConfig(replies).columns.map((c) => c.name)).not.toContain('wording_id')
})
