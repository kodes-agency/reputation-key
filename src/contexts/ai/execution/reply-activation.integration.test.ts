import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { expect, it } from 'vitest'
import { getDb } from '#/shared/db'
import {
  aiOperations,
  replies,
  replyLocalSelections,
  reviewSourceContents,
} from '#/shared/db/schema'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { insertOrganization } from '#/shared/db/testing/tenant-seed'
import { insertReviewWithSourceContent } from '#/shared/testing/review-inbox-rights-seed'
import { assertReplyStageIndexes } from './reply-stage-indexes.server'
import { stageDatabaseFixture } from './reply-stage.test-fixtures'

it('versions new review inputs and invalidates their local reply selection when the text changes', async () => {
  // The integration setup applies the deploy journal. Only synthetic rows are
  // added here so a missing default, trigger or constraint cannot be masked.
  const { client, db, rollBack } = await holdTransaction()
  try {
    const organizationId = 'reply-activation-' + randomUUID()
    const propertyId = randomUUID()
    const reviewId = randomUUID()
    const at = new Date(Date.now() - 3_600_000)
    const expiresAt = new Date(at.getTime() + 30 * 86_400_000)
    const originalText = 'A quiet room.'
    await insertOrganization(client, {
      id: organizationId,
      name: 'Reply activation',
      slug: organizationId,
    })
    await client.query(
      `INSERT INTO properties (id, organization_id, name, slug, timezone)
       VALUES ($1, $2, 'Reply activation', $2, 'UTC')`,
      [propertyId, organizationId],
    )
    await insertReviewWithSourceContent(client, {
      reviewId,
      organizationId,
      propertyId,
      reviewerName: 'Synthetic guest',
      text: originalText,
      digest: 'a'.repeat(64),
      at,
      expiresAt,
    })

    const source = eq(reviewSourceContents.reviewId, reviewId)
    const [inserted] = await db.select().from(reviewSourceContents).where(source)
    const version = inserted?.replyInputVersion
    expect(version).toBeTruthy()
    if (!version) throw new Error('Review input has no version')

    const replyId = randomUUID()
    const selectionId = randomUUID()
    const savedText = 'Thank you for taking the time to review your stay.'
    await db.insert(replies).values({
      id: replyId,
      organizationId,
      reviewId,
      status: 'draft',
      source: 'internal',
      text: savedText,
      replyLanguageTag: 'en-Latn',
      originKind: 'local',
      originInputVersion: version,
      originSelectionId: selectionId,
    })
    await db.insert(replyLocalSelections).values({
      selectionId,
      organizationId,
      propertyId,
      reviewId,
      replyId,
      inputVersion: version,
      route: 'library_load',
      choice: { version: '1', template: 'builtin:RO3' },
      expiresAt,
    })
    const readSelections = () =>
      db
        .select()
        .from(replyLocalSelections)
        .where(eq(replyLocalSelections.reviewId, reviewId))

    const [refreshed] = await db
      .update(reviewSourceContents)
      .set({
        lastFetchedAt: new Date(at.getTime() + 60_000),
        contentExpiresAt: new Date(expiresAt.getTime() + 60_000),
      })
      .where(source)
      .returning({ version: reviewSourceContents.replyInputVersion })
    expect(refreshed?.version).toBe(version)
    expect(await readSelections()).toMatchObject([{ selectionId, inputVersion: version }])

    const [edited] = await db
      .update(reviewSourceContents)
      .set({ text: 'The room was loud.' })
      .where(source)
      .returning({ version: reviewSourceContents.replyInputVersion })
    expect(edited?.version).toEqual(expect.any(String))
    expect(edited?.version).not.toBe(version)
    expect(await readSelections()).toEqual([])

    const [restored] = await db
      .update(reviewSourceContents)
      .set({ text: originalText })
      .where(source)
      .returning({ version: reviewSourceContents.replyInputVersion })
    expect(restored?.version).toEqual(expect.any(String))
    expect([version, edited?.version]).not.toContain(restored?.version)
    expect(await db.select().from(replies).where(eq(replies.id, replyId))).toMatchObject([
      { text: savedText, status: 'draft' },
    ])
  } finally {
    await rollBack()
  }
})

it('installs all three stage uniqueness fences through the deploy journal', async () => {
  await expect(assertReplyStageIndexes(getDb())).resolves.toBeUndefined()
})

it('refuses a second classifier row even under a different idempotency key', async () => {
  const env = await stageDatabaseFixture('journal-activation')
  try {
    const claimed = await env.operations.claim(env.claim())
    expect(claimed.status).toBe('created')
    const first = await env.row(claimed.operation.id)
    await expect(
      env.db.insert(aiOperations).values({
        ...first,
        id: randomUUID(),
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({
      cause: {
        code: '23505',
        constraint: expect.stringMatching(/^ai_draft_(first|stage)_unique$/),
      },
    })
  } finally {
    await env.fixture.remove()
  }
})
