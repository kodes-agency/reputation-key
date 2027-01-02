import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '#/shared/db'
import { reviews } from '#/shared/db/schema/review.schema'
import { withDatabaseBeforeMigration } from '#/shared/testing/database-before-migration'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { installAiOperationFixture } from '#/shared/db/testing/ai-operation-fixture'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { backfillReplyInputs } from './reply-input-maintenance.server'

async function seedOutsideSource(db: Database, organizationId: string, now: Date) {
  const propertyId = randomUUID()
  const reviewId = randomUUID()
  // Plain SQL: this database is older than the newest columns in the table's schema.
  await db.execute(sql`INSERT INTO properties
      (id, organization_id, name, slug, timezone, country_code, source_epoch)
    VALUES (${propertyId}, ${organizationId}, 'Unlisted synthetic Property',
      ${`unlisted-synthetic-${propertyId}`}, 'Europe/Sofia', 'BG', 1)`)
  await db.insert(reviews).values({
    id: reviewId,
    organizationId,
    propertyId,
    platform: 'google',
    firstFetchedAt: now,
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: 0,
  })
  await db.insert(contents).values({
    reviewId,
    organizationId,
    propertyId,
    platform: 'google',
    externalId: `unlisted-synthetic-${reviewId}`,
    externalLocationId: 'locations/synthetic-unlisted',
    rating: 4,
    text: 'The synthetic test room was quiet.',
    reviewedAt: now,
    firstFetchedAt: now,
    lastFetchedAt: now,
    contentExpiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000),
    sourceEpoch: 1,
    sourceRevision: 1,
    aiSourceByteLength: 20,
    aiSourceDigest: 'e'.repeat(64),
  })
  return reviewId
}

describe('reply input maintenance', () => {
  it('fills only the chosen Property after the protected migration and preserves source content', async () => {
    await withDatabaseBeforeMigration(
      '0180_review_reply_input_rotation',
      async ({ client, pool, migrateThrough, migrationIndex, entries }) => {
        await migrateThrough(migrationIndex)
        const db = createDatabase(pool)
        const scope = { organizationId: randomUUID(), propertyId: randomUUID() }
        const now = new Date(Date.now() - 10_000)
        const fixture = await installAiOperationFixture({
          db,
          ...scope,
          actorUserId: randomUUID(),
          now,
        })
        const [a, b, c] = [
          await fixture.seedReview(),
          await fixture.seedReview(),
          await fixture.seedReview(),
        ]
        await db
          .update(contents)
          .set({ text: 'Synthetic review content kept by the backfill.' })
          .where(inArray(contents.reviewId, [a, b, c]))
        const otherOrganization = randomUUID()
        await db.execute(sql`INSERT INTO organization (id, name, slug, "createdAt")
          VALUES (${otherOrganization}, 'Unlisted synthetic Organization', ${otherOrganization}, ${now})`)
        const outside = [
          await seedOutsideSource(db, scope.organizationId, now),
          await seedOutsideSource(db, otherOrganization, now),
        ]
        const read = () =>
          db
            .select()
            .from(contents)
            .where(inArray(contents.reviewId, [a, b, c]))
            .orderBy(contents.reviewId)
        const readOutside = () =>
          db
            .select()
            .from(contents)
            .where(inArray(contents.reviewId, outside))
            .orderBy(contents.reviewId)
        const before = await read()
        const outsideBefore = await readOutside()
        expect(before).toHaveLength(3)
        expect(before.every((row) => row.replyInputVersion === null)).toBe(true)
        expect(outsideBefore).toHaveLength(2)
        expect(outsideBefore.every((row) => row.replyInputVersion === null)).toBe(true)
        await expect(
          backfillReplyInputs(db, { ...scope, apply: true, limit: 10 }),
        ).rejects.toThrow('Unsupported reply input journal')
        await migrateThrough(entries.length)
        await expect(
          backfillReplyInputs(db, {
            ...scope,
            organizationId: otherOrganization,
            apply: true,
            limit: 1,
          }),
        ).rejects.toThrow('Invalid reply input property scope')
        await db.execute(
          sql`ALTER TABLE review_source_contents DISABLE TRIGGER review_source_contents_reply_input_version`,
        )
        await expect(
          backfillReplyInputs(db, { ...scope, apply: true, limit: 1 }),
        ).rejects.toThrow('checkpoint')
        expect(await read()).toEqual(before)
        await db.execute(
          sql`ALTER TABLE review_source_contents ENABLE TRIGGER review_source_contents_reply_input_version`,
        )
        expect(
          await backfillReplyInputs(db, { ...scope, apply: false, limit: 100 }),
        ).toMatchObject({
          scanned: 3,
          changed: 0,
          remaining: true,
          ready: true,
        })
        expect(await read()).toEqual(before)
        expect(
          await backfillReplyInputs(db, { ...scope, apply: true, limit: 1 }),
        ).toMatchObject({
          scanned: 1,
          changed: 1,
          failed: 0,
          remaining: true,
        })
        const first = await read()
        expect(first[0]?.replyInputVersion).toEqual(expect.any(String))
        expect(first[0]).toEqual({
          ...before[0],
          replyInputVersion: first[0]?.replyInputVersion,
        })
        // Even a no-op update versions an old source, and a second no-op keeps it.
        const touch = () =>
          client.query(
            'UPDATE review_source_contents SET rating = rating WHERE review_id = $1',
            [first[1]!.reviewId],
          )
        await touch()
        const [winner] = await db
          .select()
          .from(contents)
          .where(eq(contents.reviewId, first[1]!.reviewId))
        expect(winner?.replyInputVersion).toEqual(expect.any(String))
        expect(winner).toEqual({
          ...first[1],
          replyInputVersion: winner?.replyInputVersion,
        })
        await touch()
        expect(
          await backfillReplyInputs(db, { ...scope, apply: true, limit: 100 }),
        ).toMatchObject({
          scanned: 1,
          changed: 1,
          failed: 0,
          remaining: false,
        })
        const complete = await read()
        expect(complete.slice(0, 2)).toEqual([first[0], winner])
        expect(complete[2]).toEqual({
          ...before[2],
          replyInputVersion: complete[2]?.replyInputVersion,
        })
        expect(new Set(complete.map((row) => row.replyInputVersion)).size).toBe(3)
        expect(complete.map((row) => row.reviewId)).toEqual([a, b, c].sort())
        for (const apply of [false, true])
          expect(
            await backfillReplyInputs(db, { ...scope, apply, limit: 100 }),
          ).toMatchObject({
            scanned: 0,
            changed: 0,
            remaining: false,
          })
        expect(await read()).toEqual(complete)
        expect(await readOutside()).toEqual(outsideBefore)
      },
    )
  }, 90_000)

  it('rejects invalid limits before reading the Property queue', async () => {
    const { db, rollBack } = await holdTransaction()
    try {
      for (const limit of [0, 1.1, 101, NaN])
        await expect(
          backfillReplyInputs(db, {
            organizationId: randomUUID(),
            propertyId: randomUUID(),
            apply: false,
            limit,
          }),
        ).rejects.toThrow('limit')
    } finally {
      await rollBack()
    }
  })
})
