import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { expect, it } from 'vitest'
import { holdTransaction } from '../testing/held-transaction'
import { installAiOperationFixture } from '../testing/ai-operation-fixture'
import { reviews, replies } from './review.schema'
import { reviewSourceContents } from './review-source-content.schema'

it('binds submission to the source under review and advances both revisions once per material change', async () => {
  const { db, rollBack } = await holdTransaction()
  try {
    const organizationId = randomUUID(),
      propertyId = randomUUID()
    const fixture = await installAiOperationFixture({
      db,
      organizationId,
      propertyId,
      actorUserId: randomUUID(),
      now: new Date(Date.now() - 10000),
    })
    const reviewId = await fixture.seedReview()
    const [source] = await db
      .select({ input: reviewSourceContents.replyInputVersion })
      .from(reviewSourceContents)
      .where(eq(reviewSourceContents.reviewId, reviewId))
    const input = source!.input!
    const [reply] = await db
      .insert(replies)
      .values({
        organizationId,
        reviewId,
        status: 'draft',
        source: 'internal',
        text: 'Approved words',
        replyLanguageTag: 'en-Latn',
        originKind: 'local',
        originInputVersion: input,
        originSelectionId: randomUUID(),
      })
      .returning()
    const write = async (
      patch: Partial<typeof replies.$inferInsert>,
      revision: number,
    ) => {
      const [row] = await db
        .update(replies)
        .set(patch)
        .where(eq(replies.id, reply!.id))
        .returning()
      const [parent] = await db
        .select({ revision: reviews.replyStateRevision })
        .from(reviews)
        .where(eq(reviews.id, reviewId))
      expect(row?.stateRevision).toBe(revision)
      expect(parent?.revision).toBe(revision)
      return row!
    }
    await write({ text: 'Approved words' }, 1)
    const choice = await write({ originSelectionId: randomUUID() }, 2)
    await write({ originSelectionId: choice.originSelectionId }, 2)
    const pending = await write(
      { submittedInputVersion: input, status: 'pending_approval' },
      3,
    )
    expect(pending.submittedInputVersion).toBe(input)
    await expect(
      db.transaction((tx) =>
        tx
          .update(replies)
          .set({ submittedInputVersion: randomUUID() })
          .where(eq(replies.id, reply!.id)),
      ),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        message: 'Reviewed submission input is immutable',
      }),
    })
    const rejected = await write({ status: 'rejected' }, 4)
    expect(rejected.submittedInputVersion).toBeNull()
    await write({ status: 'draft', text: 'Approved words' }, 5)
    expect(await write({ text: 'My own words' }, 6)).toMatchObject({
      originKind: 'manual',
      originSelectionId: null,
      originInputVersion: null,
      originWriter: null,
    })
    await write({ text: 'My own words' }, 6)
    const block = {
      id: randomUUID(),
      kind: 'signer',
      attachedLanguageTag: 'en-Latn',
      source: { entryId: randomUUID(), entryRevision: 1, formKey: 'all' },
      ranges: [{ start: 0, end: 2 }],
      state: 'attached',
      ambiguous: false,
    }
    await write({ detailBlocks: [block] }, 7)
    await write({ detailBlocks: [block] }, 7)
    await write(
      { detailBlocks: [{ ...block, source: { ...block.source, entryRevision: 2 } }] },
      8,
    )
    await expect(
      db.transaction((tx) =>
        tx.execute(
          sql`UPDATE replies SET template_layer='builtin',template_ref='example',template_revision=1,template_wording_key='key' WHERE id=${reply!.id}`,
        ),
      ),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        code: '23514',
        constraint: 'replies_delivery_origin_valid',
      }),
    })
    await write({ text: 'My own words' }, 8)
    await db.delete(replies).where(eq(replies.id, reply!.id))
    expect(
      (await db.select().from(reviews).where(eq(reviews.id, reviewId)))[0]
        ?.replyStateRevision,
    ).toBe(9)
  } finally {
    await rollBack()
  }
})

it('preserves legacy library writes and metadata-only revisions beside typed origins', async () => {
  const { db, rollBack } = await holdTransaction()
  try {
    const organizationId = randomUUID()
    const fixture = await installAiOperationFixture({
      db,
      organizationId,
      propertyId: randomUUID(),
      actorUserId: randomUUID(),
      now: new Date(Date.now() - 10_000),
    })
    const reviewId = await fixture.seedReview()
    const [before] = await db
      .insert(replies)
      .values({
        organizationId,
        reviewId,
        status: 'draft',
        source: 'internal',
        text: 'Thank you for getting in touch.',
        replyLanguageTag: 'en-Latn',
        templateLayer: 'builtin',
        templateRef: 'builtin:P-GEN',
        templateRevision: 1,
        templateWordingKey: 'p-gen-1',
      })
      .returning()
    expect(before).toMatchObject({ originKind: null, templateRef: 'builtin:P-GEN' })
    const [after] = await db
      .update(replies)
      .set({
        replyLanguageTag: 'en-Latn-GB',
        templateRevision: 2,
      })
      .where(eq(replies.id, before!.id))
      .returning()
    expect(after).toMatchObject({
      originKind: null,
      replyLanguageTag: 'en-Latn-GB',
      templateRevision: 2,
      stateRevision: before!.stateRevision,
    })
  } finally {
    await rollBack()
  }
})
