import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { expect, it } from 'vitest'
import type { Database } from '#/shared/db'
import { holdTransaction } from '../testing/held-transaction'
import { installReplyInputTrigger } from '../testing/reply-input-trigger'
import { installReplyDeliveryTriggers } from '../testing/reply-delivery-triggers'
import { installReplySelectionSource } from '../testing/reply-selection-source'
import { installAiOperationFixture } from '../testing/ai-operation-fixture'
import { properties } from './property.schema'
import { reviews, replies } from './review.schema'
import { reviewSourceContents } from './review-source-content.schema'
import { replyLocalSelections } from './reply-local-selections.schema'

const DAY_MS = 24 * 60 * 60_000

type Scope = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  replyId: string
  input: string
  deadline: Date
}>

async function withSelectionSource(
  run: (db: Database, seedScope: () => Promise<Scope>) => Promise<void>,
): Promise<void> {
  const { db, rollBack } = await holdTransaction()
  try {
    await installReplyInputTrigger(db)
    await installReplyDeliveryTriggers(db)
    await installReplySelectionSource(db)
    const seedScope = async (): Promise<Scope> => {
      const organizationId: string = randomUUID()
      const propertyId = randomUUID()
      const fixture = await installAiOperationFixture({
        db,
        organizationId,
        propertyId,
        actorUserId: randomUUID(),
        now: new Date(Date.now() - 10_000),
      })
      const reviewId = await fixture.seedReview()
      const source = await readSource(db, reviewId)
      const [reply] = await db
        .insert(replies)
        .values({
          organizationId,
          reviewId,
          status: 'draft',
          source: 'internal',
          text: 'Thank you for your rating.',
          replyLanguageTag: 'en-Latn',
          originKind: 'local',
          originInputVersion: source.input,
          originSelectionId: randomUUID(),
        })
        .returning({ id: replies.id })
      return {
        organizationId,
        propertyId,
        reviewId,
        replyId: reply!.id,
        input: source.input,
        deadline: source.deadline,
      }
    }
    await run(db, seedScope)
  } finally {
    await rollBack()
  }
}

async function readSource(db: Database, reviewId: string) {
  const [row] = await db
    .select({
      input: reviewSourceContents.replyInputVersion,
      deadline: reviewSourceContents.contentExpiresAt,
    })
    .from(reviewSourceContents)
    .where(eq(reviewSourceContents.reviewId, reviewId))
  return { input: row!.input!, deadline: row!.deadline }
}

function grant(
  scope: Scope,
  overrides: Partial<typeof replyLocalSelections.$inferInsert> = {},
): typeof replyLocalSelections.$inferInsert {
  return {
    organizationId: scope.organizationId,
    propertyId: scope.propertyId,
    reviewId: scope.reviewId,
    replyId: scope.replyId,
    inputVersion: scope.input,
    route: 'library_load',
    choice: { version: '1', template: 'builtin:RO3' },
    expiresAt: scope.deadline,
    ...overrides,
  }
}

async function selectionsOf(db: Database, reviewId: string) {
  return db
    .select({
      selectionId: replyLocalSelections.selectionId,
      inputVersion: replyLocalSelections.inputVersion,
      expiresAt: replyLocalSelections.expiresAt,
    })
    .from(replyLocalSelections)
    .where(eq(replyLocalSelections.reviewId, reviewId))
}

async function replyState(db: Database, scope: Scope) {
  const [reply] = await db
    .select({
      text: replies.text,
      selection: replies.originSelectionId,
      revision: replies.stateRevision,
    })
    .from(replies)
    .where(eq(replies.id, scope.replyId))
  const [review] = await db
    .select({ revision: reviews.replyStateRevision })
    .from(reviews)
    .where(eq(reviews.id, scope.reviewId))
  return { ...reply, reviewRevision: review?.revision }
}

function refusedWith(message: string) {
  return { cause: expect.objectContaining({ message }) }
}

it('installs a validated composite source key and fires after the rotation trigger', async () => {
  await withSelectionSource(async (db) => {
    const triggers = await db.execute<{ tgname: string }>(sql`
      SELECT tgname FROM pg_trigger
       WHERE tgrelid = 'public.review_source_contents'::regclass AND NOT tgisinternal
       ORDER BY tgname`)
    expect(triggers.rows.map((row) => row.tgname)).toEqual([
      'review_source_contents_reply_input_version',
      'review_source_contents_reply_selection',
    ])
    const key = await db.execute<{
      update_action: string
      delete_action: string
      validated: boolean
      deferrable: boolean
      columns: string
    }>(sql`
      SELECT c.confupdtype AS update_action, c.confdeltype AS delete_action,
             c.convalidated AS validated, c.condeferrable AS deferrable,
             (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS columns
        FROM pg_constraint c
       WHERE c.conname = 'reply_local_selections_input_fk'`)
    expect(key.rows).toEqual([
      {
        update_action: 'r',
        delete_action: 'c',
        validated: true,
        deferrable: false,
        columns: 'organization_id,property_id,review_id,reply_input_version',
      },
    ])
    const unique = await db.execute<{ contype: string; indisvalid: boolean }>(sql`
      SELECT c.contype, i.indisvalid FROM pg_constraint c
        JOIN pg_index i ON i.indexrelid = c.conindid
       WHERE c.conname = 'reply_input_version_scope_unique'`)
    expect(unique.rows).toEqual([{ contype: 'u', indisvalid: true }])
  })
})

it('grants a selection only against the live current input within its deadline', async () => {
  await withSelectionSource(async (db, seedScope) => {
    const scope = await seedScope()
    const insert = (row: typeof replyLocalSelections.$inferInsert) =>
      db.transaction((tx) => tx.insert(replyLocalSelections).values(row))

    await expect(
      insert(grant(scope, { expiresAt: new Date(scope.deadline.getTime() + 1000) })),
    ).rejects.toMatchObject(
      refusedWith('A reply selection cannot outlive its review input'),
    )
    await expect(
      insert(grant(scope, { expiresAt: new Date(Date.now() - 60_000) })),
    ).rejects.toMatchObject(refusedWith('A reply selection must end in the future'))
    await expect(
      insert(grant(scope, { inputVersion: randomUUID() })),
    ).rejects.toMatchObject(
      refusedWith('A reply selection needs its current review input'),
    )

    const otherProperty = randomUUID()
    await db.insert(properties).values({
      id: otherProperty,
      organizationId: scope.organizationId,
      name: 'Second property',
      slug: `second-${otherProperty.slice(0, 8)}`,
      timezone: 'America/New_York',
      countryCode: 'US',
      profileVersion: 1,
      sourceEpoch: 1,
    })
    await expect(
      insert(grant(scope, { propertyId: otherProperty })),
    ).rejects.toMatchObject(
      refusedWith('A reply selection needs its current review input'),
    )

    // The key alone still refuses a stale input if the guard is ever absent.
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(
          sql`ALTER TABLE public.reply_local_selections DISABLE TRIGGER reply_local_selections_guard`,
        )
        await tx
          .insert(replyLocalSelections)
          .values(grant(scope, { inputVersion: randomUUID() }))
      }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        code: '23503',
        constraint: 'reply_local_selections_input_fk',
      }),
    })

    await insert(grant(scope))
    expect(await selectionsOf(db, scope.reviewId)).toMatchObject([
      { inputVersion: scope.input, expiresAt: scope.deadline },
    ])
  })
})

it('refuses a selection for a lapsed source', async () => {
  await withSelectionSource(async (db, seedScope) => {
    const scope = await seedScope()
    await db
      .update(reviewSourceContents)
      .set({ contentExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(reviewSourceContents.reviewId, scope.reviewId))
    await expect(
      db.transaction((tx) =>
        tx
          .insert(replyLocalSelections)
          .values(grant(scope, { expiresAt: new Date(Date.now() + DAY_MS) })),
      ),
    ).rejects.toMatchObject(refusedWith('A reply selection needs a live review input'))
  })
})

it('follows a shortened deadline and removes the selection at lapse without touching the reply', async () => {
  await withSelectionSource(async (db, seedScope) => {
    const scope = await seedScope()
    await db.insert(replyLocalSelections).values(grant(scope))
    const before = await replyState(db, scope)

    const shorter = new Date(Date.now() + 2 * DAY_MS)
    await db
      .update(reviewSourceContents)
      .set({ contentExpiresAt: shorter })
      .where(eq(reviewSourceContents.reviewId, scope.reviewId))
    expect((await readSource(db, scope.reviewId)).input).toBe(scope.input)
    expect(await selectionsOf(db, scope.reviewId)).toMatchObject([
      { inputVersion: scope.input, expiresAt: shorter },
    ])

    await db
      .update(reviewSourceContents)
      .set({ contentExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(reviewSourceContents.reviewId, scope.reviewId))
    expect(await selectionsOf(db, scope.reviewId)).toEqual([])
    expect(await replyState(db, scope)).toEqual(before)

    // A renewal after the lapse starts a new input; the old one stays dead.
    await db
      .update(reviewSourceContents)
      .set({
        contentExpiresAt: new Date(Date.now() + 30 * DAY_MS),
        lastFetchedAt: new Date(),
      })
      .where(eq(reviewSourceContents.reviewId, scope.reviewId))
    const renewed = await readSource(db, scope.reviewId)
    expect(renewed.input).not.toBe(scope.input)
    await expect(
      db.transaction((tx) =>
        tx
          .insert(replyLocalSelections)
          .values(grant(scope, { expiresAt: new Date(Date.now() + DAY_MS) })),
      ),
    ).rejects.toMatchObject(
      refusedWith('A reply selection needs its current review input'),
    )
    expect(await replyState(db, scope)).toEqual(before)
  })
})

it('extends a selection only after a verified continuous renewal while both are live', async () => {
  await withSelectionSource(async (db, seedScope) => {
    const scope = await seedScope()
    const [selection] = await db
      .insert(replyLocalSelections)
      .values(grant(scope))
      .returning({ id: replyLocalSelections.selectionId })
    const longer = new Date(scope.deadline.getTime() + 5 * DAY_MS)
    const extend = (expiresAt: Date) =>
      db.transaction((tx) =>
        tx
          .update(replyLocalSelections)
          .set({ expiresAt })
          .where(eq(replyLocalSelections.selectionId, selection!.id)),
      )

    await expect(extend(longer)).rejects.toMatchObject(
      refusedWith('A reply selection cannot outlive its review input'),
    )
    await db
      .update(reviewSourceContents)
      .set({ contentExpiresAt: longer, lastFetchedAt: new Date() })
      .where(eq(reviewSourceContents.reviewId, scope.reviewId))
    expect((await readSource(db, scope.reviewId)).input).toBe(scope.input)
    // The source renewal never extends the selection by itself.
    expect(await selectionsOf(db, scope.reviewId)).toMatchObject([
      { expiresAt: scope.deadline },
    ])

    await expect(extend(new Date(longer.getTime() + 1000))).rejects.toMatchObject(
      refusedWith('A reply selection cannot outlive its review input'),
    )
    await extend(longer)
    expect(await selectionsOf(db, scope.reviewId)).toMatchObject([{ expiresAt: longer }])

    await expect(
      db.transaction((tx) =>
        tx
          .update(replyLocalSelections)
          .set({ inputVersion: randomUUID() })
          .where(eq(replyLocalSelections.selectionId, selection!.id)),
      ),
    ).rejects.toMatchObject(refusedWith('A reply selection is replaced, never rewritten'))
    await expect(
      db.transaction((tx) =>
        tx
          .update(replyLocalSelections)
          .set({ route: 'rating' })
          .where(eq(replyLocalSelections.selectionId, selection!.id)),
      ),
    ).rejects.toMatchObject(refusedWith('A reply selection is replaced, never rewritten'))

    // No revival: a selection already past its end cannot be renewed.
    await extend(new Date(Date.now() - 1000))
    await expect(extend(longer)).rejects.toMatchObject(
      refusedWith('An expired reply selection cannot be renewed'),
    )
  })
})

it('drops the selection on rotation and source deletion, leaving other tenants alone', async () => {
  await withSelectionSource(async (db, seedScope) => {
    const scope = await seedScope()
    const other = await seedScope()
    await db.insert(replyLocalSelections).values([grant(scope), grant(other)])
    const before = await replyState(db, scope)

    await db
      .update(reviewSourceContents)
      .set({ text: 'The room was not cleaned.' })
      .where(eq(reviewSourceContents.reviewId, scope.reviewId))
    const rotated = await readSource(db, scope.reviewId)
    expect(rotated.input).not.toBe(scope.input)
    expect(await selectionsOf(db, scope.reviewId)).toEqual([])
    expect(await selectionsOf(db, other.reviewId)).toHaveLength(1)
    expect(await replyState(db, scope)).toEqual(before)

    await db
      .insert(replyLocalSelections)
      .values(grant({ ...scope, input: rotated.input }))
    await db
      .delete(reviewSourceContents)
      .where(eq(reviewSourceContents.reviewId, scope.reviewId))
    expect(await selectionsOf(db, scope.reviewId)).toEqual([])
    expect(await replyState(db, scope)).toEqual(before)
    expect(await selectionsOf(db, other.reviewId)).toHaveLength(1)
  })
})
