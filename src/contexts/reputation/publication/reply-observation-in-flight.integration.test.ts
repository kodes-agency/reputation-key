// A read of Google while an edit-and-republish is in flight, on PostgreSQL.
//
// A published reply is edited and the worker sends the edit. Until Google
// shows it, a read of the review answers with the reply that was there before:
// RepKey's own earlier publication. That happens in two orders. The read was
// taken before the write landed and is recorded after the claim (a sync
// fetches a page, then applies it review by review): that needs nothing of
// Google, only the two transactions in that order. Or the read is made after
// Google accepted the write, and Google's read path is still behind it. The
// first sweep read comes one to five minutes after the write, and a first
// reply is known to take minutes to show; whether an edit does too has not
// been measured against Google, so the stand-in is told to be behind.
//
// Either way the earlier reply is no competing reply, and it says nothing
// about the edit. These tests run the real use cases, command store,
// observation store, publish worker and reconciliation sweep
// (testing/reply-workflow-harness.ts) through each order and each reader of
// Google, and compare what RepKey records with what the stand-in Google holds.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Pool } from 'pg'
import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import { contentExpiresAtFromFetch } from '#/shared/domain/source-content-policy'
import { createMockLogger } from '#/shared/testing/mock-logger'
import { replyScopeEffects } from '#/contexts/reputation/public-api'
import { eraseReviewSourceContent } from '../content/store.server'
import type { Reply } from '../domain/review-types'
import { createReviewRepository } from '../reviews/review-repository.server'
import { createGoogleReplyObservationStore } from './google-reply-observation-store.server'
import {
  createReplyWorkflowHarness,
  WORKFLOW_HOOK_TIMEOUT_MS,
  WORKFLOW_ORG,
  WORKFLOW_REVIEW,
  type ReplyWorkflowHarness,
} from '../replies/reply-workflow-harness.test-fixtures'

const FIRST_TEXT = 'Thanks!'
const EDITED_TEXT = 'Thank you, Anna!'
const OTHER_TEXT = 'A reply someone posted directly on Google.'
/** A published reply and the text it is edited to. */
type EditedReply = Readonly<{ first: string; edited: string }>
const REWORDED: EditedReply = { first: FIRST_TEXT, edited: EDITED_TEXT }
/** An edit that changes line breaks only: with whitespace collapsed the two
 * texts are equal, which is how a reformatted echo of the edit looks too. */
const REFLOWED: EditedReply = {
  first: 'Thank you, Anna! We hope to see you again.',
  edited: 'Thank you, Anna!\n\nWe hope to see you again.',
}
const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
/** Review CONTEXT, Invariant 9: the propagation grace is fifteen minutes. */
const PAST_THE_GRACE_MINUTES = 16
/** Past the last rung of the 72-hour read ladder of an uncertain attempt. */
const LADDER_END_MINUTES = 4_800
/** The publish job of the edit: the first one published the reply. */
const EDIT_JOB = 1

let pool: Pool
let harness: ReplyWorkflowHarness

beforeAll(async () => {
  pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 5 })
  harness = await createReplyWorkflowHarness({
    pool,
    locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
    logger: createMockLogger(),
  })
  await harness.seed()
}, WORKFLOW_HOOK_TIMEOUT_MS)

afterAll(async () => {
  await harness.remove()
  await pool.end()
}, WORKFLOW_HOOK_TIMEOUT_MS)

beforeEach(async () => {
  await harness.reset()
})

async function storedReply(): Promise<Reply> {
  const reply = await harness.currentReply()
  if (!reply) throw new Error('The reply is gone')
  return reply
}

/** A reply that is published and confirmed, then edited: the edit is
 * authorized as cycle 2 and its job is queued. */
async function editPublishedReply(texts: EditedReply = REWORDED): Promise<void> {
  await harness.commands.draft(texts.first)
  await harness.commands.submit()
  await harness.commands.approve()
  await harness.runPublishJob(0, 'accepted')
  await harness.observeGoogle()
  expect(await storedReply()).toMatchObject({ status: 'published', text: texts.first })
  harness.advance(60 * MINUTE_MS)
  await harness.commands.editPublished(texts.edited)
}

/** What the Inbox reads to decide whose reply Google shows: the head
 * observation, and the reply it was matched to. */
async function googleReplyOnRecord() {
  const head = await pool.query<{
    text: string | null
    provenance: string
    matched_reply_id: string | null
  }>(
    `SELECT observation.normalized_text AS text, head.provenance,
            observation.matched_reply_id
       FROM google_reply_observation_heads AS head
       JOIN google_reply_observations AS observation
         ON observation.id = head.observation_id
      WHERE head.review_id = $1`,
    [WORKFLOW_REVIEW],
  )
  return head.rows[0]
}

/** The content clock and last fetch of the observation the head points at. */
async function headClock() {
  const head = await pool.query<{ content_expires_at: Date; updated_at: Date }>(
    `SELECT observation.content_expires_at, observation.updated_at
       FROM google_reply_observation_heads AS head
       JOIN google_reply_observations AS observation
         ON observation.id = head.observation_id
      WHERE head.review_id = $1`,
    [WORKFLOW_REVIEW],
  )
  const row = head.rows[0]
  if (!row) throw new Error('The review has no Google reply head')
  return row
}

/** The first review sync, before any reply: Google showed none (the harness
 * records it for every history, as production's first sync does). */
const FIRST_SYNC_OBSERVATIONS = 1

async function observationsOnRecord(): Promise<number> {
  const observations = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM google_reply_observations WHERE review_id = $1`,
    [WORKFLOW_REVIEW],
  )
  return observations.rows[0]?.n ?? 0
}

async function cancellationCauses(): Promise<ReadonlyArray<string>> {
  const facts = await pool.query<{ cause: string }>(
    `SELECT payload->>'cause' AS cause FROM outbox_events
      WHERE organization_id = $1
        AND event_type = 'review.reply.publication_cancelled'`,
    [WORKFLOW_ORG],
  )
  return facts.rows.map((row) => row.cause)
}

/**
 * The edit is still on its way and nothing was decided about it: the reply is
 * the manager's confirmed edit, its attempt is open, nobody was told it was
 * cancelled, and the reply on record for Google is still RepKey's own earlier
 * one (so the Inbox goes on showing the manager their reply, not a read-only
 * copy of "someone else's").
 */
async function expectEditStillInFlight(
  publicationState: 'sending' | 'pending_observation',
  texts: EditedReply = REWORDED,
): Promise<void> {
  const reply = await storedReply()
  expect(reply).toMatchObject({
    status: 'approved',
    publicationState,
    publicationCycle: 2,
    text: texts.edited,
  })
  expect(reply.reconcileDueAt).not.toBeNull()
  expect((await harness.evidence()).attempts).toMatchObject([
    { publicationCycle: 1, outcome: 'confirmed' },
    {
      publicationCycle: 2,
      outcome: publicationState === 'sending' ? 'sending' : 'provider_outcome_pending',
    },
  ])
  expect(await cancellationCauses()).toEqual([])
  expect(await googleReplyOnRecord()).toEqual({
    text: texts.first,
    provenance: 'repkey_confirmed',
    matched_reply_id: reply.id,
  })
  // The read restated what was on record, so it added nothing to it: what is
  // on record is the first sync's, and the first reply's confirmation with its
  // one fact. That includes the worker's own read of Google before it claimed.
  expect(await observationsOnRecord()).toBe(FIRST_SYNC_OBSERVATIONS + 1)
  expect((await harness.evidence()).facts['review.reply.observed']).toBe(1)
}

/** RepKey records what Google shows: the edit, published, and its own. */
async function expectEditPublished(texts: EditedReply = REWORDED): Promise<void> {
  const reply = await storedReply()
  expect(harness.google.live?.text).toBe(texts.edited)
  expect(reply).toMatchObject({
    status: 'published',
    publicationState: 'published',
    publicationCycle: 2,
    text: texts.edited,
    reconcileDueAt: null,
  })
  expect((await harness.evidence()).attempts).toMatchObject([
    { publicationCycle: 1, outcome: 'confirmed' },
    { publicationCycle: 2, outcome: 'confirmed' },
  ])
  expect(await cancellationCauses()).toEqual([])
  expect(await googleReplyOnRecord()).toEqual({
    text: texts.edited,
    provenance: 'repkey_confirmed',
    matched_reply_id: reply.id,
  })
  // One request for the first reply, one for the edit: nothing was sent twice.
  expect(harness.google.sent.map((sent) => sent.text)).toEqual([
    texts.first,
    texts.edited,
  ])
}

describe.sequential('a read of Google while an edit is in flight (PostgreSQL)', () => {
  describe('a read made after Google accepted the edit, that still shows the earlier reply', () => {
    it('keeps the edit waiting at the sweep, and publishes it once Google shows it', async () => {
      await editPublishedReply()
      const reads = harness.holdGoogleReads()
      await harness.runPublishJob(EDIT_JOB, 'accepted')

      harness.advance(2 * MINUTE_MS)
      await harness.runSweep()

      await expectEditStillInFlight('pending_observation')

      reads.release()
      harness.advance(5 * MINUTE_MS)
      await harness.runSweep()

      await expectEditPublished()
    })

    it('answers Check Google again with "not showing yet" and leaves the edit in flight', async () => {
      await editPublishedReply()
      const reads = harness.holdGoogleReads()
      await harness.runPublishJob(EDIT_JOB, 'accepted')

      const checked = await harness.commands.checkGoogle()

      expect(checked.outcome).toBe('not_on_google')
      expect(checked.nextAutomaticCheckAt).not.toBeNull()
      await expectEditStillInFlight('pending_observation')

      reads.release()
      await expect(harness.commands.checkGoogle()).resolves.toMatchObject({
        outcome: 'live_on_google',
      })
      await expectEditPublished()
    })

    it('keeps an edit whose answer never came back uncertain at the worker’s read-back', async () => {
      await editPublishedReply()
      const reads = harness.holdGoogleReads()
      // The request left and Google took it; no answer reached the worker.
      await harness.runPublishJob(EDIT_JOB, 'timeout_landed')
      expect(await storedReply()).toMatchObject({ publicationState: 'sending' })

      // The job's next execution reads back only.
      await harness.runPublishJob(EDIT_JOB, 'accepted')

      expect(harness.google.calls).toBe(2)
      await expectEditStillInFlight('sending')

      reads.release()
      harness.advance(2 * MINUTE_MS)
      await harness.runSweep()

      await expectEditPublished()
    })

    it('calls an edit that does not show within the grace unconfirmed, never cancelled, and still publishes it when it shows', async () => {
      await editPublishedReply()
      const reads = harness.holdGoogleReads()
      await harness.runPublishJob(EDIT_JOB, 'accepted')

      harness.advance(PAST_THE_GRACE_MINUTES * MINUTE_MS)
      await harness.runSweep()

      const unconfirmed = await storedReply()
      expect(unconfirmed).toMatchObject({
        status: 'publish_failed',
        publicationState: 'ambiguous',
        text: EDITED_TEXT,
      })
      expect(unconfirmed.reconcileDueAt).not.toBeNull()
      expect(await cancellationCauses()).toEqual([])
      expect((await harness.evidence()).facts['review.reply.publish_failed']).toBe(1)

      reads.release()
      harness.advance(30 * MINUTE_MS)
      await harness.runSweep()

      await expectEditPublished()
    })

    // The earlier reply is still what Google shows, so each read that finds it
    // there is a fetch of it, and its 30-day content clock follows. An edit
    // Google never confirms can stay in flight for longer than the clock runs.
    it('keeps the earlier reply’s content clock alive while the edit waits', async () => {
      await editPublishedReply()
      harness.holdGoogleReads()
      await harness.runPublishJob(EDIT_JOB, 'accepted')
      const before = await headClock()

      harness.advance(6 * DAY_MS)
      await harness.observeGoogle()

      await expectEditStillInFlight('pending_observation')
      const after = await headClock()
      expect(after.content_expires_at.getTime()).toBeGreaterThan(
        before.content_expires_at.getTime(),
      )
      expect(after.updated_at).toEqual(harness.clock())
    })

    // Collapsed, the earlier reply equals this edit, as a reformatted echo of
    // the edit would. Read as that echo, a targeted read recorded it, and the
    // reply on record stopped being RepKey's own until the edit showed.
    it('reads the earlier reply as the earlier reply when the edit changes only line breaks: nothing is recorded by any reader', async () => {
      await editPublishedReply(REFLOWED)
      const reads = harness.holdGoogleReads()
      await harness.runPublishJob(EDIT_JOB, 'accepted')

      harness.advance(2 * MINUTE_MS)
      await harness.runSweep()
      await expectEditStillInFlight('pending_observation', REFLOWED)

      await expect(harness.commands.checkGoogle()).resolves.toMatchObject({
        outcome: 'not_on_google',
      })
      await harness.observeGoogle()
      await expectEditStillInFlight('pending_observation', REFLOWED)

      reads.release()
      harness.advance(5 * MINUTE_MS)
      await harness.runSweep()

      await expectEditPublished(REFLOWED)
    })
  })

  describe('a read taken before the edit reached Google, recorded after the claim', () => {
    it('does not cancel the edit Google has accepted since', async () => {
      await editPublishedReply()
      const page = await harness.fetchGoogleSnapshot()
      await harness.runPublishJob(EDIT_JOB, 'accepted')

      await page.apply()

      await expectEditStillInFlight('pending_observation')

      await harness.observeGoogle()
      await expectEditPublished()
    })

    it('does not cancel the edit while its request is on the wire, and the worker’s acknowledgement still lands', async () => {
      await editPublishedReply()
      const page = await harness.fetchGoogleSnapshot()
      const write = harness.holdNextWrite()
      const job = harness.runPublishJob(EDIT_JOB, 'accepted')
      await write.reached

      await page.apply()

      await expectEditStillInFlight('sending')

      write.release()
      await job
      await expectEditStillInFlight('pending_observation')

      await harness.observeGoogle()
      await expectEditPublished()
    })
  })

  describe('a reply the observation head no longer attributes to RepKey', () => {
    it('does not reclaim words deleted then retyped on Google before a guest edit', async () => {
      await harness.commands.draft(FIRST_TEXT)
      await harness.commands.submit()
      await harness.commands.approve()
      await harness.runPublishJob(0, 'accepted')
      await harness.observeGoogle()
      harness.google.live = null
      await harness.observeGoogle()
      expect(await googleReplyOnRecord()).toMatchObject({ provenance: 'none' })
      harness.writeOnGoogle(FIRST_TEXT)
      await harness.observeGoogle()
      await harness.observeGuestEdit({ rating: 4, text: 'They resolved our issue.' })
      await harness.observeGoogle()

      const lookup = createGoogleReplyObservationStore(getDb())
      expect(
        await lookup.findCurrentByReviewId(WORKFLOW_REVIEW, WORKFLOW_ORG),
      ).toMatchObject({
        matchedReplyId: null,
        carriedReplyId: null,
        normalizedText: FIRST_TEXT,
      })
      await expect(harness.commands.editPublished(EDITED_TEXT)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
      expect(harness.jobs).toHaveLength(1)
    })

    it('does not reclaim earlier words after a recorded replacement on Google', async () => {
      await harness.commands.draft(FIRST_TEXT)
      await harness.commands.submit()
      await harness.commands.approve()
      await harness.runPublishJob(0, 'accepted')
      await harness.observeGoogle()
      harness.writeOnGoogle(OTHER_TEXT)
      await harness.observeGoogle()
      harness.writeOnGoogle(FIRST_TEXT)
      await harness.observeGoogle()
      await harness.observeGuestEdit({
        rating: 2,
        text: 'The service charge was a surprise.',
      })
      await harness.observeGoogle()

      await expect(harness.commands.editPublished(EDITED_TEXT)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
      expect(harness.jobs).toHaveLength(1)
      expect(harness.google.live?.text).toBe(FIRST_TEXT)
    })

    it('is still known as RepKey’s own by its confirmed attempt: an edit after a guest edit is not cancelled by it', async () => {
      await harness.commands.draft(FIRST_TEXT)
      await harness.commands.submit()
      await harness.commands.approve()
      await harness.runPublishJob(0, 'accepted')
      await harness.observeGoogle()
      // The guest rewrites the review. The reply that answered the earlier
      // one is carried over: recorded again for the new revision, as a reply
      // Google shows, no longer as the one RepKey confirmed.
      await harness.observeGuestEdit({ rating: 3, text: 'On second thought, average.' })
      await harness.observeGoogle()
      const lookup = createGoogleReplyObservationStore(getDb())
      expect(
        await lookup.findCurrentByReviewId(WORKFLOW_REVIEW, WORKFLOW_ORG),
      ).toMatchObject({
        matchedReplyId: null,
        carriedReplyId: (await storedReply()).id,
      })
      expect(await googleReplyOnRecord()).toEqual({
        text: FIRST_TEXT,
        provenance: 'external_or_unknown',
        matched_reply_id: null,
      })

      await harness.commands.editPublished(EDITED_TEXT)
      const reads = harness.holdGoogleReads()
      await harness.runPublishJob(EDIT_JOB, 'accepted')
      harness.advance(2 * MINUTE_MS)
      await harness.runSweep()

      expect(await storedReply()).toMatchObject({
        status: 'approved',
        publicationState: 'pending_observation',
        text: EDITED_TEXT,
      })
      expect(await cancellationCauses()).toEqual([])

      reads.release()
      harness.advance(5 * MINUTE_MS)
      await harness.runSweep()

      const published = await storedReply()
      expect(published).toMatchObject({ status: 'published', text: EDITED_TEXT })
      expect(await googleReplyOnRecord()).toEqual({
        text: EDITED_TEXT,
        provenance: 'repkey_confirmed',
        matched_reply_id: published.id,
      })
    })

    it('does not reclaim identical words after expiry erased the confirming observation', async () => {
      await harness.commands.draft(FIRST_TEXT)
      await harness.commands.submit()
      await harness.commands.approve()
      await harness.runPublishJob(0, 'accepted')
      await harness.observeGoogle()
      expect(await googleReplyOnRecord()).toMatchObject({
        provenance: 'repkey_confirmed',
        matched_reply_id: (await storedReply()).id,
      })

      const db = getDb()
      const reviews = createReviewRepository(
        db,
        harness.clock,
        undefined,
        replyScopeEffects,
      )
      const review = await reviews.findById(WORKFLOW_REVIEW, WORKFLOW_ORG)
      if (!review) throw new Error('The review is missing')
      harness.advance(31 * DAY_MS)
      // The workflow clock runs ahead of PostgreSQL. Apply the same erasure
      // as the expiry batch without asking it to scan a future window.
      const expired = await db.transaction((tx) =>
        eraseReviewSourceContent(
          tx,
          {
            reviewId: review.id,
            organizationId: review.organizationId,
            propertyId: review.propertyId,
            sourceEpoch: review.sourceEpoch,
            expectedSourceRevision: review.sourceRevision,
            state: 'source_expired',
          },
          replyScopeEffects,
        ),
      )
      expect(expired).toBe(true)
      expect(await googleReplyOnRecord()).toMatchObject({ text: null })

      // The next fetch restores changed review material and the same answer.
      // No intervening reply observation can witness the gap in ownership.
      const restored = await reviews.upsert({
        ...review,
        rating: 4,
        text: 'The service improved on our return visit.',
        sourceUpdatedAt: harness.clock(),
        lastFetchedAt: harness.clock(),
        contentExpiresAt: contentExpiresAtFromFetch(harness.clock()),
      })
      expect(restored.sourceRevision).toBeGreaterThan(review.sourceRevision)
      await harness.observeGoogle()
      expect(await observationsOnRecord()).toBe(FIRST_SYNC_OBSERVATIONS + 2)
      expect(await googleReplyOnRecord()).toEqual({
        text: FIRST_TEXT,
        provenance: 'external_or_unknown',
        matched_reply_id: null,
      })

      await expect(harness.commands.editPublished(EDITED_TEXT)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
      expect(harness.jobs).toHaveLength(1)
      expect(harness.google.live?.text).toBe(FIRST_TEXT)
    })
  })

  describe('what still ends an edit in flight', () => {
    it('is stopped by a reply that is neither the edit nor the earlier one', async () => {
      await editPublishedReply()
      await harness.runPublishJob(EDIT_JOB, 'accepted')
      // Somebody replaces the reply on Google itself.
      harness.google.live = { text: OTHER_TEXT, updatedAt: harness.clock() }

      await harness.observeGoogle()

      expect(await storedReply()).toMatchObject({
        status: 'draft',
        publicationState: 'cancelled',
        text: EDITED_TEXT,
        reconcileDueAt: null,
      })
      expect((await harness.evidence()).attempts).toMatchObject([
        { publicationCycle: 1, outcome: 'confirmed' },
        { publicationCycle: 2, outcome: 'superseded' },
      ])
      expect(await cancellationCauses()).toEqual(['provider_truth'])
      expect(await googleReplyOnRecord()).toEqual({
        text: OTHER_TEXT,
        provenance: 'external_or_unknown',
        matched_reply_id: null,
      })
    })

    it('ends as unconfirmed when the edit never reached Google: nothing is sent twice, and the earlier reply stays RepKey’s own', async () => {
      await editPublishedReply()
      // The request left and no answer came back; Google never took it.
      await harness.runPublishJob(EDIT_JOB, 'timeout_lost')
      await harness.runPublishJob(EDIT_JOB, 'accepted')
      await expectEditStillInFlight('sending')

      // Past the grace the send is ambiguous; past the ladder the checks end.
      harness.advance(LADDER_END_MINUTES * MINUTE_MS)
      await harness.runSweep()
      harness.advance(30 * MINUTE_MS)
      await harness.runSweep()

      const reply = await storedReply()
      expect(reply).toMatchObject({
        status: 'publish_failed',
        publicationState: 'terminal',
        publicationLastErrorClass: 'ambiguous',
        text: EDITED_TEXT,
        reconcileDueAt: null,
      })
      expect(await cancellationCauses()).toEqual([])
      expect(harness.google.live?.text).toBe(FIRST_TEXT)
      expect(harness.google.sent.map((sent) => sent.landed)).toEqual([true, false])
      expect(await googleReplyOnRecord()).toEqual({
        text: FIRST_TEXT,
        provenance: 'repkey_confirmed',
        matched_reply_id: reply.id,
      })
      await expect(harness.commands.retry()).rejects.toMatchObject({
        _tag: 'ReviewError',
        code: 'invalid_transition',
      })
    })

    // Review CONTEXT, Invariant 9: what an edit Google never applied ends as.
    it('leaves a lost edit where no reply command moves it: Check Google again reads and changes nothing, the rest refuse', async () => {
      await editPublishedReply()
      await harness.runPublishJob(EDIT_JOB, 'timeout_lost')
      harness.advance(LADDER_END_MINUTES * MINUTE_MS)
      await harness.runSweep()
      harness.advance(30 * MINUTE_MS)
      await harness.runSweep()
      const ended = await storedReply()
      expect(ended).toMatchObject({
        status: 'publish_failed',
        publicationState: 'terminal',
        publicationLastErrorClass: 'ambiguous',
      })

      const checked = await harness.commands.checkGoogle()
      expect(checked).toMatchObject({
        outcome: 'not_on_google',
        nextAutomaticCheckAt: null,
      })
      for (const command of [
        () => harness.commands.retry(),
        () => harness.commands.editPublished(OTHER_TEXT),
        () => harness.commands.draft(OTHER_TEXT),
        () => harness.commands.submit(),
        () => harness.commands.approve(),
        () => harness.commands.delete(),
      ]) {
        await expect(command()).rejects.toMatchObject({
          _tag: 'ReviewError',
          code: 'invalid_transition',
        })
      }

      expect(await storedReply()).toEqual(ended)
      expect(await cancellationCauses()).toEqual([])
      expect(harness.google.live?.text).toBe(FIRST_TEXT)
      expect(harness.google.sent.map((sent) => sent.landed)).toEqual([true, false])
      expect(await observationsOnRecord()).toBe(FIRST_SYNC_OBSERVATIONS + 1)
    })
  })
})
