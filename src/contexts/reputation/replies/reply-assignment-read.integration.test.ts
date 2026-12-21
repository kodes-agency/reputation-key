// The protected detail identity of a saved Reply: the measured generation and
// its base revision come from the one assignment read, latest change first,
// over PostgreSQL inside one held transaction per test. Nothing is committed;
// every test seeds its own tenant, Property, Review and Reply.

import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { replies } from '#/shared/db/schema'
import {
  holdTransaction,
  type HeldTransaction,
} from '#/shared/db/testing/held-transaction'
import { installAiOperationFixture } from '#/shared/db/testing/ai-operation-fixture'
import { readDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import type { Tx } from '#/shared/outbox/commit'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import { createReplyRepository } from './reply-repository.server'

type Tenant = Awaited<ReturnType<typeof seedTenant>>
type Link = Readonly<{
  revision: number
  generationId: string | null
  endsBefore?: number
}>

let held: HeldTransaction
let tenant: Tenant

async function seedTenant(db: HeldTransaction['db']) {
  const org = organizationId(`assignment-read-${randomUUID().slice(0, 8)}`)
  const property = propertyId(randomUUID())
  const actor = userId(`${org}-actor`)
  const fixture = await installAiOperationFixture({
    db,
    organizationId: org,
    propertyId: property,
    actorUserId: actor,
    now: new Date(Date.now() - 1_000),
  })
  return { org, property, actor, fixture }
}

beforeEach(async () => {
  held = await holdTransaction()
  tenant = await seedTenant(held.db)
})
afterEach(async () => {
  await held?.rollBack()
})

const review = async () => reviewId(await tenant.fixture.seedReview())

async function seedReply(forReview: string, stateRevision: number): Promise<string> {
  const [reply] = await held.db
    .insert(replies)
    .values({
      organizationId: tenant.org,
      reviewId: reviewId(forReview),
      status: 'draft',
      source: 'internal',
      text: 'Saved words',
    })
    .returning({ id: replies.id })
  // The protected trigger starts every internal draft at one. Exercise
  // ordinary material edits until the requested revision is on screen.
  for (let revision = 2; revision <= stateRevision; revision++) {
    const [saved] = await held.db
      .update(replies)
      .set({ text: `Saved words ${revision}` })
      .where(eq(replies.id, reply!.id))
      .returning({ stateRevision: replies.stateRevision })
    expect(saved?.stateRevision).toBe(revision)
  }
  return reply!.id
}

/** A ready generation for `forReview`, adopted into `adoptedReplyId` (or none). */
async function seedGeneration(
  forReview: string,
  options: Readonly<{
    base: number
    adoptedReplyId: string | null
    contract?: 'v1' | 'v2'
  }>,
): Promise<string> {
  const operationId = await tenant.fixture.seedOperation({ reviewId: forReview })
  const result = await held.client.query<{ id: string }>(
    `INSERT INTO ai_draft_measurements (operation_id, organization_id, property_id,
       review_id, actor_user_id, request_key, contract, intent, trigger, tone, language,
       rating_band, provider_attempts, outcome, latency_ms, base_reply_revision, created_at,
       adopted_at, adopted_reply_id, adopted_revision)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'explicit', 'draft', 'professional', 'en',
       'positive', 1, 'ready', 900, $8, now(),
       CASE WHEN $9::uuid IS NULL THEN NULL ELSE now() END, $9::uuid,
       CASE WHEN $9::uuid IS NULL THEN NULL ELSE $8::bigint + 1 END)
     RETURNING id`,
    [
      operationId,
      tenant.org,
      tenant.property,
      forReview,
      tenant.actor,
      randomUUID(),
      options.contract ?? 'v2',
      options.base,
      options.adoptedReplyId,
    ],
  )
  return result.rows[0]!.id
}

async function link(replyId: string, links: readonly Link[]): Promise<void> {
  for (const { revision, generationId, endsBefore } of links)
    await held.client.query(
      `INSERT INTO ai_draft_measurement_links
         (reply_id, reply_revision, generation_id, ends_before_revision)
       VALUES ($1, $2, $3, $4)`,
      [replyId, revision, generationId, endsBefore ?? null],
    )
}

const eraseGeneration = (id: string) =>
  held.client.query('DELETE FROM ai_draft_measurements WHERE id = $1', [id])

/** The detail identity as the Inbox reads it for the Review. */
async function detail(forReview: string, replyId: string) {
  const repository = createReplyRepository(held.db, () => new Date())
  const rows = await repository.findByReviewId(reviewId(forReview), tenant.org)
  const reply = rows.find((row) => row.id === replyId)
  if (!reply) throw new Error('Reply missing from the detail read')
  return {
    measurementGenerationId: reply.measurementGenerationId,
    measurementBaseReplyRevision: reply.measurementBaseReplyRevision,
  }
}

/** The common primitive at the same revision: detail must agree with it. */
const assignment = (replyId: string, stateRevision: number) =>
  readDraftMeasurementAssignment(held.db as unknown as Tx, {
    id: replyId,
    stateRevision,
  })

const NONE = { measurementGenerationId: null, measurementBaseReplyRevision: null }

describe('saved Reply detail measurement identity', () => {
  it('reads the active assignment and its base revision', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 7)
    const id = await seedGeneration(forReview, { base: 3, adoptedReplyId: replyId })
    await link(replyId, [{ revision: 4, generationId: id }])

    expect(await detail(forReview, replyId)).toEqual({
      measurementGenerationId: id,
      measurementBaseReplyRevision: 3,
    })
    expect(await assignment(replyId, 7)).toBe(id)
  })

  it('reads a manual Reply with no link as no assignment', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 3)

    expect(await detail(forReview, replyId)).toEqual(NONE)
    expect(await assignment(replyId, 3)).toBeNull()
  })

  it('reads a legacy NULL change as unmeasured and never searches farther back', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 6)
    const id = await seedGeneration(forReview, { base: 1, adoptedReplyId: replyId })
    await link(replyId, [
      { revision: 2, generationId: id },
      { revision: 5, generationId: null },
    ])

    expect(await detail(forReview, replyId)).toEqual(NONE)
    expect(await assignment(replyId, 6)).toBeNull()
  })

  it('reads a closed assignment as none once its end is reached', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 5)
    const id = await seedGeneration(forReview, { base: 1, adoptedReplyId: replyId })
    await link(replyId, [{ revision: 2, generationId: id, endsBefore: 5 }])

    expect(await detail(forReview, replyId)).toEqual(NONE)
    expect(await assignment(replyId, 5)).toBeNull()
  })

  it('still reads a closed assignment before its end', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 4)
    const id = await seedGeneration(forReview, { base: 1, adoptedReplyId: replyId })
    await link(replyId, [{ revision: 2, generationId: id, endsBefore: 5 }])

    expect(await detail(forReview, replyId)).toEqual({
      measurementGenerationId: id,
      measurementBaseReplyRevision: 1,
    })
  })

  it('never falls back to the replaced generation when the newest is erased', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 8)
    const replaced = await seedGeneration(forReview, {
      base: 1,
      adoptedReplyId: replyId,
    })
    const newest = await seedGeneration(forReview, { base: 4, adoptedReplyId: replyId })
    await link(replyId, [
      { revision: 2, generationId: replaced, endsBefore: 5 },
      { revision: 5, generationId: newest },
    ])
    expect((await detail(forReview, replyId)).measurementGenerationId).toBe(newest)

    // Erasure cascades the newest link away; the earlier end stays in force.
    await eraseGeneration(newest)

    expect(await detail(forReview, replyId)).toEqual(NONE)
    expect(await assignment(replyId, 8)).toBeNull()
  })

  it('reads a link to a generation not adopted into this Reply as none', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 4)
    const other = await seedReply(await review(), 2)
    const foreign = await seedGeneration(forReview, { base: 1, adoptedReplyId: other })
    const unadopted = await seedGeneration(forReview, { base: 1, adoptedReplyId: null })
    await link(replyId, [{ revision: 2, generationId: foreign }])

    expect(await detail(forReview, replyId)).toEqual(NONE)

    await link(replyId, [{ revision: 3, generationId: unadopted }])
    expect(await detail(forReview, replyId)).toEqual(NONE)
    expect(await assignment(replyId, 4)).toBeNull()
  })

  it('reads a generation of another Review as none', async () => {
    const forReview = await review()
    const otherReview = await review()
    const replyId = await seedReply(forReview, 3)
    const mismatched = await seedGeneration(otherReview, {
      base: 1,
      adoptedReplyId: replyId,
    })
    await link(replyId, [{ revision: 2, generationId: mismatched }])

    expect(await detail(forReview, replyId)).toEqual(NONE)
    expect(await assignment(replyId, 3)).toBeNull()
  })

  it('keeps pre-cutover v1 and v2 links readable across ordinary edits', async () => {
    const forReview = await review()
    const replyId = await seedReply(forReview, 9)
    const v1 = await seedGeneration(forReview, {
      base: 1,
      adoptedReplyId: replyId,
      contract: 'v1',
    })
    const v2 = await seedGeneration(forReview, { base: 5, adoptedReplyId: replyId })
    // Legacy writers leave every end open; a later adoption is the next change.
    await link(replyId, [
      { revision: 2, generationId: v1 },
      { revision: 6, generationId: v2 },
    ])

    expect(await detail(forReview, replyId)).toEqual({
      measurementGenerationId: v2,
      measurementBaseReplyRevision: 5,
    })
    expect(await assignment(replyId, 5)).toBe(v1)
    expect(await assignment(replyId, 9)).toBe(v2)
  })

  it('reads the Reply at its own revision, not a later change', async () => {
    const forReview = await review()
    const measured = await seedReply(forReview, 3)
    const id = await seedGeneration(forReview, { base: 2, adoptedReplyId: measured })
    await link(measured, [{ revision: 3, generationId: id }])
    // A later link than the Reply's own revision is not yet in force.
    const ahead = await seedGeneration(forReview, { base: 2, adoptedReplyId: measured })
    await link(measured, [{ revision: 4, generationId: ahead }])

    expect(await detail(forReview, measured)).toEqual({
      measurementGenerationId: id,
      measurementBaseReplyRevision: 2,
    })
    expect(await assignment(measured, 4)).toBe(ahead)
  })
})
