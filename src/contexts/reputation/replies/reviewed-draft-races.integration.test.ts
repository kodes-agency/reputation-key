// Reviewed reply pairs raced at Submit, Confirm & Publish and Try publishing
// again, each beside an unchanged control that succeeds from the same setup.
//
// reviewed-publication.integration.test.ts drives the command store directly
// (revision 1 to 2 and an old reply ID, no measurement), and
// guest-edit-reviewed-fence.integration.test.ts covers the guest edit and
// screens left behind by another confirmation or retry. Here the real use
// cases of guest-edit-fence.test-fixtures.ts take what one simulated screen
// holds: the pair and guest input UUID from its own explicit read (`look`) or
// from the acknowledgement of its own command, each kept in a separately named
// constant. No command reads the latest reply or input.
//
// Every refusal must leave the reply row, the reply facts in the outbox, the
// draft measurements, the queued jobs, authorized cycles and claimed attempts
// exactly as they were. Everything rolls back with the held transaction.

import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { replyId } from '#/shared/domain/ids'
import type { DraftEditMetric } from '#/shared/domain/draft-measurement'
import { reviewReplyRejected } from '../domain/review-events'
import {
  CHANGED_CONCURRENTLY,
  acknowledged,
  reviewedGuestEditFence,
  type ReviewedGuestEditFence,
  type Screen,
} from './guest-edit-fence.test-fixtures'
import { replyFromRow } from './reply-mapper.server'

const APOLOGY = 'We are sorry the room was not clean. Please give us another chance.'
const OTHER_WORDS = 'Thank you for telling us. We have spoken to housekeeping.'

let t: ReviewedGuestEditFence

beforeEach(async () => {
  t = await reviewedGuestEditFence()
})
afterEach(async () => {
  await t?.rollBack()
})

const pairOf = (screen: Screen) => {
  if (!screen.expectedReply) throw Error('The screen shows no reply')
  return screen.expectedReply
}

/** A measurement for the draft on this screen. Its generation is unknown, so
 * a successful submit stays available and records nothing. */
const metric = (screen: Screen): DraftEditMetric => ({
  generationId: randomUUID(),
  replyId: pairOf(screen).id,
  replyRevision: pairOf(screen).stateRevision,
  distance: 4,
})

/** Saves on one screen until its acknowledged revision is `revision`. */
async function saveUntil(screen: Screen, revision: number): Promise<Screen> {
  let current = screen
  for (let save = 1; (current.expectedReply?.stateRevision ?? 0) < revision; save++)
    current = await t.manager.save(current, `${APOLOGY} Draft ${save}.`)
  expect(pairOf(current).stateRevision).toBe(revision)
  return current
}

/** Everything a refused command must leave untouched. */
async function sideEffects() {
  const facts = await t.f.db.execute<{ type: string; n: number }>(sql`
    SELECT event_type AS type, count(*)::int AS n FROM outbox_events
    WHERE organization_id = ${t.f.org} AND event_type LIKE 'review.reply.%'
    GROUP BY event_type ORDER BY event_type`)
  const measurements = await t.f.db.execute(sql`
    SELECT * FROM ai_draft_measurements WHERE review_id = ${t.f.review} ORDER BY id`)
  const links = await t.f.db.execute(sql`
    SELECT l.* FROM ai_draft_measurement_links l
    JOIN replies r ON r.id = l.reply_id
    WHERE r.review_id = ${t.f.review}
    ORDER BY l.reply_id, l.reply_revision`)
  return {
    reply: await t.f.read(),
    facts: facts.rows,
    measurements: measurements.rows,
    links: links.rows,
    ...(await t.witness()),
  }
}

/** How many times a reply fact of this type was recorded. */
const factCount = (effects: Awaited<ReturnType<typeof sideEffects>>, type: string) =>
  effects.facts.find((fact) => fact.type === type)?.n ?? 0

/** The guest input as one explicit read of the source shows it. */
async function guestOnSource() {
  const [row] = await t.f.db
    .select({ reviewerName: contents.reviewerName, rating: contents.rating })
    .from(contents)
    .where(eq(contents.reviewId, t.f.review))
  if (!row) throw Error('The review has no source')
  return row
}

/** A colleague rejects the reply they read, in the background. */
async function colleagueRejects(colleague: Screen): Promise<Screen> {
  const row = await t.f.read()
  if (!row) throw Error('The reply is gone')
  const reply = replyFromRow(row)
  expect({ id: reply.id, stateRevision: reply.stateRevision }).toEqual(pairOf(colleague))
  const now = t.f.clock()
  const rejected = await t.p.store.rejectReply(
    reply,
    { status: 'rejected', rejectedBy: t.f.ctx.userId, rejectionReason: null },
    reviewReplyRejected({
      replyId: reply.id,
      reviewId: reply.reviewId,
      propertyId: t.f.property,
      organizationId: reply.organizationId,
      userId: t.f.ctx.userId,
      authorId: t.f.ctx.userId,
      reason: null,
      occurredAt: now,
    }),
    now,
  )
  if (!rejected) throw Error('The colleague could not reject the reply')
  return acknowledged(colleague, rejected)
}

describe.sequential('reviewed reply pairs raced by another screen (PostgreSQL)', () => {
  describe('Submit from screen A, acknowledged at revision 7', () => {
    const races = [
      'nobody else writes',
      'B saves revision 8',
      'B recreates revision 7',
    ] as const
    const cases = [false, true].flatMap((measured) =>
      races.map((race) => [race, measured ? 'with' : 'without', measured] as const),
    )

    it.each(cases)('%s: a submission %s a measurement', async (race, _how, measured) => {
      const send = (screen: Screen) =>
        t.manager.submit(screen, measured ? metric(screen) : undefined)
      const screenA = await saveUntil(await t.look(), 7)
      const pairA = pairOf(screenA)

      if (race === 'nobody else writes') {
        const before = await sideEffects()
        const submittedA = await send(screenA)
        expect(submittedA).toEqual({
          expectedReply: { id: pairA.id, stateRevision: 8 },
          expectedInputVersion: screenA.expectedInputVersion,
        })
        const after = await sideEffects()
        expect(after.reply).toMatchObject({
          status: 'pending_approval',
          submittedInputVersion: screenA.expectedInputVersion,
        })
        expect(factCount(after, 'review.reply.submitted')).toBe(
          factCount(before, 'review.reply.submitted') + 1,
        )
        expect({ m: after.measurements, l: after.links }).toEqual({
          m: before.measurements,
          l: before.links,
        })
        return
      }

      const screenB = await t.manager.save(await t.look(), 'Screen B wording.')
      expect(pairOf(screenB)).toEqual({ id: pairA.id, stateRevision: 8 })
      let otherScreen = screenB
      if (race === 'B recreates revision 7') {
        await t.manager.delete(screenB)
        otherScreen = await saveUntil(await t.look(), 7)
        expect(pairOf(otherScreen).stateRevision).toBe(pairA.stateRevision)
        expect(pairOf(otherScreen).id).not.toBe(pairA.id)
      }
      const before = await sideEffects()

      await expect(send(screenA)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

      expect(await sideEffects()).toEqual(before)
      expect(await t.measurementLinks([pairA.id, pairOf(otherScreen).id])).toBe(0)

      // The screen holding the current pair submits from the same state.
      const submittedOther = await send(otherScreen)
      expect(pairOf(submittedOther)).toEqual({
        id: pairOf(otherScreen).id,
        stateRevision: pairOf(otherScreen).stateRevision + 1,
      })
      expect(await t.f.read()).toMatchObject({
        id: pairOf(otherScreen).id,
        status: 'pending_approval',
        submittedInputVersion: otherScreen.expectedInputVersion,
      })
      await expect(send(screenA)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
    })
  })

  describe('the reply pair fixed while only the guest input changes', () => {
    it.each([
      ['without', false],
      ['with', true],
    ] as const)(
      'refuses a submission %s a measurement on the frozen input, even after the guest restores the words',
      async (_how, measured) => {
        const send = (screen: Screen) =>
          t.manager.submit(screen, measured ? metric(screen) : undefined)
        const screenA = await t.manager.save(await t.look(), APOLOGY)
        const original = await guestOnSource()
        const restated = await t.restates({ reviewerName: 'Another guest' })
        const restored = await t.restates({ reviewerName: original.reviewerName })
        expect(await guestOnSource()).toEqual(original)
        expect(new Set([screenA.expectedInputVersion, restated, restored]).size).toBe(3)
        const screenRead = await t.look()
        expect(screenRead).toEqual({
          expectedReply: screenA.expectedReply,
          expectedInputVersion: restored,
        })
        const before = await sideEffects()

        for (const frozen of [screenA, { ...screenRead, expectedInputVersion: restated }])
          await expect(send(frozen)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

        expect(await sideEffects()).toEqual(before)
        expect(await send(screenRead)).toEqual({
          expectedReply: {
            ...pairOf(screenA),
            stateRevision: pairOf(screenA).stateRevision + 1,
          },
          expectedInputVersion: restored,
        })
        expect(await t.f.read()).toMatchObject({
          status: 'pending_approval',
          submittedInputVersion: restored,
        })
      },
    )

    it('refuses a confirmation of the frozen pair after the guest restores the words', async () => {
      const screenA = await t.manager.submit(await saveUntil(await t.look(), 6))
      const original = await guestOnSource()
      await t.restates({ reviewerName: 'Another guest' })
      const restored = await t.restates({ reviewerName: original.reviewerName })
      const screenRead = await t.look()
      expect(screenRead.expectedReply).toEqual(screenA.expectedReply)
      const before = await sideEffects()

      // Neither the input A submitted nor the one now shown was reviewed for
      // this submission: both wait for an explicit return to draft.
      await expect(t.manager.approve(screenA)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      await expect(t.manager.approve(screenRead)).rejects.toMatchObject(
        CHANGED_CONCURRENTLY,
      )

      expect(await sideEffects()).toEqual(before)
      expect(before).toMatchObject({
        reply: {
          status: 'pending_approval',
          submittedInputVersion: screenA.expectedInputVersion,
        },
        jobs: [],
        cycles: [],
        attempts: [],
      })
      expect(restored).not.toBe(screenA.expectedInputVersion)
    })
  })

  describe('Confirm & Publish held by screen A at revision 7', () => {
    it.each([
      'nobody else acts',
      'B rejects it at revision 8',
      'B rejects and deletes it and a new reply reaches revision 7',
    ] as const)('%s', async (race) => {
      const screenA = await t.manager.submit(await saveUntil(await t.look(), 6))
      const pairA = pairOf(screenA)
      expect(pairA.stateRevision).toBe(7)

      if (race === 'nobody else acts') {
        const approvedA = await t.manager.approve(screenA)
        expect(pairOf(approvedA)).toEqual({ id: pairA.id, stateRevision: 8 })
        expect(t.jobs()).toHaveLength(1)
        expect(await t.p.cycles()).toMatchObject([
          {
            replyId: pairA.id,
            publicationCycle: 1,
            replyStateRevision: 8,
            reviewedInputVersion: screenA.expectedInputVersion,
          },
        ])
        return
      }

      const screenB = await colleagueRejects(await t.look())
      expect(pairOf(screenB)).toEqual({ id: pairA.id, stateRevision: 8 })
      let screenC: Screen | null = null
      if (race !== 'B rejects it at revision 8') {
        await t.manager.delete(screenB)
        screenC = await t.manager.submit(await saveUntil(await t.look(), 6))
        expect(pairOf(screenC).stateRevision).toBe(pairA.stateRevision)
        expect(pairOf(screenC).id).not.toBe(pairA.id)
        expect(screenC.expectedInputVersion).toBe(screenA.expectedInputVersion)
      }
      const before = await sideEffects()

      // The pair is compared before eligibility: never "not awaiting approval".
      await expect(t.manager.approve(screenA)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

      expect(await sideEffects()).toEqual(before)
      expect(before).toMatchObject({ jobs: [], cycles: [], attempts: [] })
      if (!screenC) return

      const approvedC = await t.manager.approve(screenC)
      await expect(t.manager.approve(screenA)).rejects.toMatchObject(CHANGED_CONCURRENTLY)
      expect(t.jobs()).toHaveLength(1)
      expect(await t.p.cycles()).toMatchObject([
        {
          replyId: pairOf(screenC).id,
          publicationCycle: 1,
          replyStateRevision: pairOf(approvedC).stateRevision,
          reviewedInputVersion: screenC.expectedInputVersion,
        },
      ])
      expect(await t.worker.claim(0)).toMatchObject({
        id: pairOf(screenC).id,
        publicationState: 'sending',
      })
    })
  })

  describe('Try publishing again held by screen A on a failed reply', () => {
    /** A confirmed reply whose one attempt failed, read as failed by A. */
    async function failedScreen(): Promise<Screen> {
      await t.manager.approve(await t.manager.submit(await saveUntil(await t.look(), 6)))
      const sending = await t.worker.claim(0)
      if (!sending) throw Error('The worker could not claim the approved reply')
      await t.worker.fail(sending)
      const screenA = await t.look()
      expect(await t.f.read()).toMatchObject({
        status: 'publish_failed',
        publicationState: 'terminal',
        stateRevision: pairOf(screenA).stateRevision,
      })
      return screenA
    }

    it.each([
      'nobody else acts',
      'B starts it over as a draft',
      'B starts it over, then submits and confirms it again',
    ] as const)('%s', async (race) => {
      const screenA = await failedScreen()
      const pairA = pairOf(screenA)

      if (race === 'nobody else acts') {
        const retriedA = await t.manager.retry(screenA)
        expect(pairOf(retriedA)).toEqual({
          id: pairA.id,
          stateRevision: pairA.stateRevision + 1,
        })
        expect(t.jobs()).toHaveLength(2)
        expect(await t.p.cycles()).toMatchObject([
          { publicationCycle: 1, reviewedInputVersion: screenA.expectedInputVersion },
          {
            publicationCycle: 2,
            replyStateRevision: pairOf(retriedA).stateRevision,
            reviewedInputVersion: screenA.expectedInputVersion,
          },
        ])
        expect(await t.p.attempts()).toMatchObject([{ outcome: 'retryable_failure' }])
        return
      }

      // A failed reply starts over in its own row, keeping its attempt: a new
      // reply ID at the same revision cannot arise here.
      const screenB = await t.look()
      await t.manager.delete(screenB)
      const restarted = await t.look()
      expect(pairOf(restarted)).toEqual({
        id: pairA.id,
        stateRevision: pairA.stateRevision + 1,
      })
      let approvedB: Screen | null = null
      if (race !== 'B starts it over as a draft') {
        const savedB = await t.manager.save(restarted, OTHER_WORDS)
        approvedB = await t.manager.approve(await t.manager.submit(savedB))
      }
      const before = await sideEffects()

      await expect(t.manager.retry(screenA)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

      expect(await sideEffects()).toEqual(before)
      expect(before.attempts).toMatchObject([
        { publicationCycle: 1, outcome: 'retryable_failure' },
      ])
      if (!approvedB) {
        expect(before).toMatchObject({
          reply: {
            status: 'draft',
            text: '',
            originKind: null,
            detailBlocks: null,
            submittedInputVersion: null,
          },
        })
        expect(before.cycles).toHaveLength(1)
        return
      }
      expect(before.cycles).toMatchObject([
        // Approved from revision 7: the confirmation's own revision.
        { publicationCycle: 1, replyStateRevision: 8 },
        {
          publicationCycle: 2,
          replyStateRevision: pairOf(approvedB).stateRevision,
          reviewedInputVersion: approvedB.expectedInputVersion,
        },
      ])
      expect(await t.worker.claim(1)).toMatchObject({ text: OTHER_WORDS })
    })

    it('discards the selected wording and its manager with the failed words, preserving the attempt', async () => {
      await t.f.setSigner()
      const { accept } = await t.f.preview()
      const saved = await t.f.perform(accept)
      const submitted = await t.manager.submit({
        expectedReply: { ...saved.expectedReply, id: replyId(saved.expectedReply.id) },
        expectedInputVersion: accept.replyInputVersion,
      })
      await t.manager.approve(submitted)
      const sending = await t.worker.claim(0)
      if (!sending) throw Error('The approved selection was not claimed')
      await t.worker.fail(sending)
      const failed = await t.look()
      expect(await t.f.selections()).toHaveLength(1)
      expect(await t.f.read()).toMatchObject({
        text: expect.stringContaining('Maya'),
        originKind: 'local',
        detailBlocks: expect.any(Array),
      })
      await t.manager.delete(failed)
      expect(await t.f.read()).toMatchObject({
        id: pairOf(failed).id,
        status: 'draft',
        publicationState: 'cancelled',
        text: '',
        originKind: null,
        detailBlocks: null,
        originSelectionId: null,
        originInputVersion: null,
        replyLanguageTag: null,
      })
      expect(await t.f.selections()).toHaveLength(0)
      expect(await t.p.attempts()).toMatchObject([{ outcome: 'retryable_failure' }])
    })

    it('refuses the frozen pair after the guest restores the words', async () => {
      const screenA = await failedScreen()
      const original = await guestOnSource()
      await t.restates({ reviewerName: 'Another guest' })
      await t.restates({ reviewerName: original.reviewerName })
      const screenRead = await t.look()
      expect(screenRead.expectedReply).toEqual(screenA.expectedReply)
      const before = await sideEffects()

      // The confirmed cycle reviewed A's input; the restored words carry a new
      // UUID, so neither screen authorizes another send without a new review.
      for (const screen of [screenA, screenRead])
        await expect(t.manager.retry(screen)).rejects.toMatchObject(CHANGED_CONCURRENTLY)

      expect(await sideEffects()).toEqual(before)
      expect(before.cycles).toHaveLength(1)
      expect(before.jobs).toHaveLength(1)
    })
  })
})
