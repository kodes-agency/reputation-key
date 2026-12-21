import { replyScopeEffects } from '#/contexts/reputation/public-api'
// The AI draft purge against real PostgreSQL, for replies nobody has
// confirmed and for replies back in draft after a cancelled publication cycle.
// The confirmed and dispatched replies are in ai-draft-purge.integration.test.ts.
//
// A reply nobody confirmed is deleted by the purge, and a re-observation of the
// unchanged Review must not take it away; the binding also ends by time alone,
// and the next observation is what withdraws a reply whose time has run out. A
// draft that came back from a cancelled cycle is emptied, not deleted, because
// its publication authorization still references it.
//
// Every reply here is adopted through the real AI draft store and confirmed
// through the real reply command store, so the rows are the ones production
// writes.

import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { getDb, type Database } from '#/shared/db'
import { purgeAiDraftsForAuthorization } from '#/shared/db/ai/ai-draft-purge'
import {
  createAiReplyAdoptionSeeder,
  DAY_MS,
  LEGACY_V4_PROOF,
  SUGGESTION,
  WITHDRAWN,
  type SeededReply,
} from './ai-reply-adoption-seeder.test-fixtures'
import { organizationId, userId } from '#/shared/domain/ids'
import { createAiControlAdapter } from '#/contexts/ai/infrastructure/adapters/ai-control.adapter'
import { createPropertyProcessingProfileAdapter } from '#/contexts/ai/analysis/property-processing-profile.adapter.server'
import { reviewReplyPublicationCancelled } from '../domain/review-events'
import { createAiSuggestedDraftStore } from './ai-suggested-draft-store.server'
import { createAtomicReplyCommandStore } from './reply-command-store.server'
import type { ReplyCommandStore } from './reply-command-store.port.server'
import { createReplyRepository } from './reply-repository.server'
import {
  holdReviewedPublication,
  reviewedBy,
  type ReviewedPublicationHold,
} from './reviewed-publication-hold.test-fixtures'
import { createReviewRepository } from '../reviews/review-repository.server'
import { createAtomicReviewCommandStore } from '../reviews/review-command-store.server'

const ORG = organizationId('ai-draft-purge-unconfirmed-org')
const SUBMITTER = userId('ai-draft-purge-submitter')
const APPROVER = userId('ai-draft-purge-approver')
const OPERATOR = 'ai-draft-purge-operator'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')

const db = getDb()

/**
 * The real stores on `database`, and a seeder that adopts through them. The
 * suite seeds on the shared database; the cutover case seeds inside a held
 * transaction with reviewed publication on.
 */
function wireSeeder(
  database: Database,
  replyCommandStore: ReplyCommandStore,
  naming: Readonly<{ label: string; idPrefix: string }>,
) {
  const replyRepository = createReplyRepository(database, () => new Date())
  const draftStore = createAiSuggestedDraftStore(
    database,
    new Map([['provenance-v1', publicKey]]),
    { isCurrentAiReplyBrandProfile: async () => true },
    {
      resolveSavedFrame: async () => null,
      resolveV2Frame: async () => null,
      resolveLocalFrame: async () => null,
      isCurrentVoice: async () => true,
    },
  )
  const seeder = createAiReplyAdoptionSeeder({
    db: database,
    organizationId: ORG,
    submitter: SUBMITTER,
    approver: APPROVER,
    operator: OPERATOR,
    ...naming,
    privateKey,
    reviewRepository: createReviewRepository(
      database,
      () => new Date(),
      undefined,
      replyScopeEffects,
    ),
    reviewCommandStore: createAtomicReviewCommandStore(
      database,
      () => new Date(),
      undefined,
      undefined,
      replyScopeEffects,
    ),
    replyRepository,
    draftStore,
    replyCommandStore,
    profiles: createPropertyProcessingProfileAdapter(
      database,
      () => new Date(),
      replyScopeEffects,
    ),
    control: createAiControlAdapter(database, replyScopeEffects),
  })
  return { replyRepository, draftStore, seeder }
}

const replyCommandStore = createAtomicReplyCommandStore(
  db,
  () => new Date(),
  async () => true,
  replyScopeEffects,
)
const { draftStore, seeder } = wireSeeder(db, replyCommandStore, {
  label: 'ai-draft-purge-unconfirmed',
  idPrefix: '75000001',
})
const {
  clean,
  controlHead,
  setReplyDrafting,
  seedAiReply,
  submitForApproval,
  storedReply,
  replyRows,
  authorizationCount,
  cancellationFacts,
  adoptionDisposition,
  withdrawalFact,
  expireAiDraft,
  observeUnchanged,
  observeGuestEdit,
} = seeder

const purgeProperty = (seeded: Pick<SeededReply, 'property'>): Promise<void> =>
  db.transaction((tx) =>
    purgeAiDraftsForAuthorization(
      tx,
      { organizationId: ORG, propertyId: seeded.property },
      replyScopeEffects,
    ),
  )

let initialReplyDrafting: 'enabled' | 'killed'

beforeAll(async () => {
  const head = await controlHead('capability:reply_drafting')
  initialReplyDrafting = head.executionState === 'enabled' ? 'enabled' : 'killed'
  await setReplyDrafting('enabled')
})

afterAll(async () => {
  await clean()
  await setReplyDrafting(initialReplyDrafting)
})

beforeEach(async () => {
  await clean()
  await db.execute(sql`
    INSERT INTO organization (id, name, slug, "createdAt")
    VALUES (${ORG}, 'AI draft purge test', ${ORG}, now())
  `)
})

describe.sequential('AI draft purge (real PostgreSQL)', () => {
  describe('an AI-assisted reply nobody has confirmed', () => {
    it.each(['draft', 'pending_approval'] as const)(
      'survives another observation of the unchanged Review (%s)',
      async (stage) => {
        const seeded = await seedAiReply(stage, LEGACY_V4_PROOF)

        await observeUnchanged(seeded)

        expect(await replyRows(seeded.review.id)).toMatchObject([
          { status: stage, text: SUGGESTION, authorship: 'ai_assisted' },
        ])
        expect(await adoptionDisposition(seeded.operationId)).toBe('adopted')
        await expect(
          draftStore.assertCurrentBinding({
            organizationId: ORG,
            replyId: seeded.reply.id,
          }),
        ).resolves.toBe('current')
      },
    )

    // The binding also ends by time alone, and no transaction marks that
    // moment. Once it has, nobody can approve, reject or rewrite the reply, and
    // a Review holds one internal reply, so the Review could not be answered
    // from RepKey. The next observation is what takes it away.
    it.each([
      ['draft', 0],
      ['pending_approval', 1],
    ] as const)(
      'is withdrawn by the next observation once its time has run out (%s)',
      async (stage, expectedFacts) => {
        const seeded = await seedAiReply(stage, LEGACY_V4_PROOF)
        await expireAiDraft(seeded)
        await expect(
          draftStore.assertCurrentBinding({
            organizationId: ORG,
            replyId: seeded.reply.id,
          }),
        ).resolves.toBe('stale')

        await observeUnchanged(seeded)

        expect(await replyRows(seeded.review.id)).toEqual([])
        expect(await cancellationFacts()).toEqual(
          Array.from({ length: expectedFacts }, () => withdrawalFact(seeded)),
        )
      },
    )

    // Older provider evidence is recorded and never applied, but it is still
    // sync seeing the Review, and a Review Google keeps answering with an old
    // version would otherwise never release the reply.
    it('is withdrawn once its time has run out even by an out-of-order observation', async () => {
      const seeded = await seedAiReply('pending_approval', LEGACY_V4_PROOF)
      await expireAiDraft(seeded)

      await observeUnchanged(seeded, {
        sourceUpdatedAt: new Date(seeded.review.sourceUpdatedAt!.getTime() - DAY_MS),
      })

      const latest = await db.execute(sql`
        SELECT comparison_result
        FROM review_source_observations
        WHERE review_id = ${seeded.review.id}::uuid AND organization_id = ${ORG}
        ORDER BY observation_sequence DESC
        LIMIT 1
      `)
      expect(latest.rows).toEqual([{ comparison_result: 'out_of_order_ignored' }])
      expect(await replyRows(seeded.review.id)).toEqual([])
      expect(await cancellationFacts()).toEqual([withdrawalFact(seeded)])
    })

    // The edit is its own record: `review.updated` carries the new revision and
    // reopens the Inbox item. Only a reply someone was waiting on needs a fact
    // of its own.
    it.each([
      ['draft', 0],
      ['pending_approval', 1],
    ] as const)(
      'is withdrawn when the guest edits the Review (%s)',
      async (stage, expectedFacts) => {
        const seeded = await seedAiReply(stage, LEGACY_V4_PROOF)

        const saved = await observeGuestEdit(seeded)

        expect(saved).toMatchObject({ sourceRevision: 2 })
        expect(await replyRows(seeded.review.id)).toEqual([])
        expect(await cancellationFacts()).toEqual(
          Array.from({ length: expectedFacts }, () => withdrawalFact(seeded)),
        )
        expect(await adoptionDisposition(seeded.operationId)).toBe('invalidated')
      },
    )

    it('is deleted without a notice while it is still a draft', async () => {
      const seeded = await seedAiReply('draft', LEGACY_V4_PROOF)

      await purgeProperty(seeded)

      expect(await replyRows(seeded.review.id)).toEqual([])
      expect(await cancellationFacts()).toEqual([])
      expect(await adoptionDisposition(seeded.operationId)).toBe('invalidated')
    })

    it('is deleted, and the people waiting on it are told, once it was submitted', async () => {
      const seeded = await seedAiReply('pending_approval', LEGACY_V4_PROOF)

      await purgeProperty(seeded)

      expect(await replyRows(seeded.review.id)).toEqual([])
      expect(await cancellationFacts()).toEqual([withdrawalFact(seeded)])
    })
  })

  describe('an AI-assisted reply back in draft after a cancelled cycle', () => {
    /** Confirm a reply, then stop its cycle the way a policy stop does. */
    async function seedCancelledAiReply(): Promise<SeededReply> {
      const seeded = await seedAiReply('authorized', LEGACY_V4_PROOF)
      const now = new Date()
      const cancelled = await replyCommandStore.cancelPublications([
        {
          reply: seeded.reply,
          event: reviewReplyPublicationCancelled({
            replyId: seeded.reply.id,
            reviewId: seeded.review.id,
            propertyId: seeded.property,
            organizationId: ORG,
            authorId: SUBMITTER,
            cause: 'policy',
            occurredAt: now,
          }),
          now,
        },
      ])
      if (cancelled !== 1) throw new Error('The publication cycle was not cancelled')
      return seeded
    }

    const policyFact = (seeded: SeededReply) => ({
      ...withdrawalFact(seeded),
      cause: 'policy',
    })

    it('is emptied, not deleted, because its authorization still references it', async () => {
      const seeded = await seedCancelledAiReply()
      expect(await replyRows(seeded.review.id)).toMatchObject([
        { status: 'draft', publication_state: 'cancelled', text: SUGGESTION },
      ])

      await purgeProperty(seeded)

      expect(await replyRows(seeded.review.id)).toEqual([WITHDRAWN])
      expect(await authorizationCount(seeded.reply)).toBe(1)
      expect(await cancellationFacts()).toEqual([policyFact(seeded)])
    })

    // The emptying leaves the draft a draft, in the same cancelled cycle. A
    // Submit that read the AI text before the purge names the reply it read,
    // state revision included, so it does not hand an approver a reply with
    // no text.
    it('is not submitted, blank, by a Submit that read it before the purge', async () => {
      const seeded = await seedCancelledAiReply()
      const readBySubmit = await storedReply(seeded)
      await purgeProperty(seeded)

      const submitted = await submitForApproval(
        readBySubmit,
        seeded.property,
        new Date(),
        LEGACY_V4_PROOF,
      )

      expect(submitted).toBeNull()
      expect(await replyRows(seeded.review.id)).toEqual([WITHDRAWN])
    })

    it('tells the people waiting on it when it had been submitted again', async () => {
      const seeded = await seedCancelledAiReply()
      const now = new Date()
      const resubmitted = await submitForApproval(
        await storedReply(seeded),
        seeded.property,
        now,
        LEGACY_V4_PROOF,
      )
      expect(resubmitted).toMatchObject({ status: 'pending_approval' })

      await purgeProperty(seeded)

      expect(await replyRows(seeded.review.id)).toEqual([WITHDRAWN])
      expect(await cancellationFacts()).toEqual([
        withdrawalFact(seeded),
        policyFact(seeded),
      ])
    })
  })

  // After the reviewed-publication cutover a Submit carries the named manager,
  // the reply pair their screen acknowledged and the input UUID it displayed.
  // Everything above is the legacy v4 lifecycle on a store without those
  // checks. A v4 adoption has no v5 writer origin, so a reviewed Submit refuses
  // it even with a real proof; real v5 adoptions are in
  // src/composition/writer-delivery.integration.test.ts. The same reply, once a
  // manager rewrites it, is refused without a proof and submitted with one, so
  // the refusal is the adoption's and not the scaffold's.
  describe('after the reviewed-publication cutover', () => {
    const HAND_WRITTEN = 'Thank you for taking the time to let us know.'
    const manager = {
      organizationId: ORG,
      userId: SUBMITTER,
      role: 'AccountAdmin',
    } as const

    async function submission(hold: ReviewedPublicationHold, seeded: SeededReply) {
      const result = await hold.db.execute(sql`
        SELECT r.status::text AS status, r.authorship::text AS authorship,
               r.submitted_input_version,
               (SELECT count(*)::int FROM outbox_events o
                WHERE o.organization_id = ${ORG}
                  AND o.event_type = 'review.reply.submitted'
                  AND o.payload->>'replyId' = ${seeded.reply.id}) AS submitted_facts
        FROM replies r
        WHERE r.id = ${seeded.reply.id}::uuid AND r.organization_id = ${ORG}
      `)
      return result.rows
    }

    it('refuses a v4 adoption with a real proof and a rewrite without one, and submits the rewrite with one', async () => {
      const hold = await holdReviewedPublication()
      try {
        const held = wireSeeder(hold.db, hold.store, {
          label: 'ai-draft-purge-cutover',
          idPrefix: '75000011',
        })
        const seeded = await held.seeder.seedAiReply('draft', LEGACY_V4_PROOF)
        const displayed = await hold.displayedInput(ORG, seeded.review.id)

        const adopted = await held.seeder.submitForApproval(
          seeded.reply,
          seeded.property,
          new Date(),
          reviewedBy(manager, seeded.reply, displayed),
        )

        expect(adopted).toBeNull()
        expect(await submission(hold, seeded)).toEqual([
          {
            status: 'draft',
            authorship: 'ai_assisted',
            submitted_input_version: null,
            submitted_facts: 0,
          },
        ])

        const rewritten = await held.replyRepository.saveDraft(
          seeded.reply,
          { text: HAND_WRITTEN },
          new Date(),
        )
        if (!rewritten) throw new Error('The manager could not rewrite the AI draft')

        const unproved = await held.seeder.submitForApproval(
          rewritten,
          seeded.property,
          new Date(),
          LEGACY_V4_PROOF,
        )

        expect(unproved).toBeNull()
        expect(await submission(hold, seeded)).toEqual([
          {
            status: 'draft',
            authorship: 'human',
            submitted_input_version: null,
            submitted_facts: 0,
          },
        ])

        const submitted = await held.seeder.submitForApproval(
          rewritten,
          seeded.property,
          new Date(),
          reviewedBy(manager, rewritten, displayed),
        )

        expect(submitted).toMatchObject({
          status: 'pending_approval',
          text: HAND_WRITTEN,
          aiGenerated: false,
        })
        expect(await submission(hold, seeded)).toEqual([
          {
            status: 'pending_approval',
            authorship: 'human',
            submitted_input_version: displayed,
            submitted_facts: 1,
          },
        ])
      } finally {
        await hold.rollBack()
      }
    })
  })
})
