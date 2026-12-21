// The reply server functions after the reviewed-publication cutover, called
// as signed-in members through the server-function harness.
//
// Production leaves the reviewed engine uninstalled, so this fixture installs
// it for the test only: the real Review API reply commands (submit, approve,
// retry, delete and the versioned save) built with `reviewedPublication` on,
// over one held transaction that always rolls back with the pending protected
// triggers installed (reviewed-publication-hold.test-fixtures.ts does the
// same). The harness's container keeps its tenant resolution and execution
// policy; only `reviewPublicApi.reply` is swapped, and `rollBack` restores it.
//
// The Organization, members and Property are committed by the harness, so the
// session and policy reads on the pool see them. Everything a command writes
// lives in the held transaction. Manager and publication-actor authority are
// the Identity decisions production wires, read inside that transaction, so a
// grant revoked there is what the guarded mutation sees.
//
// A `Screen` is what a manager last saw: the reply pair and guest input UUID
// of an explicit `look` or of their own acknowledged command. No helper reads
// the current reply or input on a command's behalf.

import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { decideCurrentManagerPropertyAuthorities } from '#/contexts/identity/members/member-property-authority.server'
import { decidePublicationActorAuthority } from '#/contexts/identity/members/member-property-authority.server'
import type { Container } from '#/composition'
import { replies, reviews } from '#/shared/db/schema/review.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { propertyAccessGrant } from '#/shared/db/schema/policy.schema'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import {
  organizationId,
  propertyId,
  replyId,
  reviewId,
  userId,
  type ReplyId,
  type ReviewId,
} from '#/shared/domain/ids'
import type {
  ServerFunctionHarness,
  TestMember,
  TestProperty,
} from '#/shared/testing/server-function-harness'
import type { ScenarioVoiceAuthority } from '../library/reply-library-repository.port.server'
import { createGoogleReplyObservationStore } from '../publication/google-reply-observation-store.server'
import { createReplyPublicationDispatchEvidence } from '../publication/reply-publication-dispatch-evidence.server'
import type { PublishReplyJobData } from '../publication/reply-queue.port.server'
import { createDraftDelivery } from '../replies/draft-delivery.server'
import { createAtomicReplyCommandStore } from '../replies/reply-command-store.server'
import { replyFromRow } from '../replies/reply-mapper.server'
import {
  approveReply,
  deleteReply,
  draftReply,
  retryPublish,
  submitReply,
  type ReplyDeps,
} from '../replies/reply-operations.server'
import { createReplyRepository } from '../replies/reply-repository.server'
import { LEGACY_REPLY_SEED, seedReply } from '../replies/reply-seed.test-fixtures'
import { publicationFixture } from '../replies/reviewed-publication.test-fixtures'
import { replyScopeEffects } from '../replies/scope-effects.server'
import { createReviewRepository } from '../reviews/review-repository.server'
import { storedAiReviewSourceProvenance } from '../reviews/ai-review-source.server'
import type { Reply, ReplyStatus } from '../domain/review-types'

const CONTAINER_KEY = Symbol.for('repkey.composition.container')
type ContainerSlot = { [CONTAINER_KEY]?: Container }

/** What one manager's screen holds. Never refreshed behind their back. */
export type Screen = Readonly<{
  expectedReply: Readonly<{ id: ReplyId; stateRevision: number }> | null
  expectedInputVersion: string
}>

/** The screen after its own command was acknowledged: only the pair moves. */
export function acknowledged(
  screen: Screen,
  reply: Readonly<{ id: string; stateRevision: number }>,
): Screen {
  return {
    ...screen,
    expectedReply: { id: replyId(reply.id), stateRevision: reply.stateRevision },
  }
}

/** The reviewed references a Submit, Confirm & Publish or Retry body carries. */
export function reviewedBody(reviewOf: ReviewId, screen: Screen) {
  return {
    reviewId: reviewOf,
    ...(screen.expectedReply ? { expectedReply: { ...screen.expectedReply } } : {}),
    expectedInputVersion: screen.expectedInputVersion,
  }
}

async function seedReviewRow(
  db: Awaited<ReturnType<typeof holdTransaction>>['db'],
  property: TestProperty,
  sourceEpoch: number,
  text: string,
): Promise<ReviewId> {
  const id = reviewId(randomUUID())
  const now = new Date()
  const provenance = storedAiReviewSourceProvenance({
    text,
    rating: 2,
    languageCode: 'en',
    reviewedAtEpochMillis: now.getTime(),
    reviewerDisplayName: 'Ana',
  })
  await db.insert(reviews).values({
    id,
    organizationId: property.organizationId,
    propertyId: property.id,
    platform: 'google',
    externalId: `reviewed-fn-${id}`,
    externalLocationId: 'locations/reviewed-fn',
    firstFetchedAt: now,
    sourceEpoch,
    sourceRevision: 1,
    analysisSequence: 1,
  })
  await db.insert(contents).values({
    reviewId: id,
    organizationId: property.organizationId,
    propertyId: property.id,
    platform: 'google',
    externalId: `reviewed-fn-${id}`,
    externalLocationId: 'locations/reviewed-fn',
    reviewerName: 'Ana',
    rating: 2,
    text,
    languageCode: 'en',
    reviewedAt: now,
    firstFetchedAt: now,
    lastFetchedAt: now,
    contentExpiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000),
    sourceEpoch,
    sourceRevision: 1,
    aiSourceByteLength: provenance.byteLength,
    aiSourceDigest: provenance.digest,
  })
  return id
}

/** Identity's manager decision, as review-wiring.ts gives an installed release. */
const managerAuthority: ScenarioVoiceAuthority['authorize'] = async (
  tx,
  { organizationId: org, propertyId: property, actorId },
  at,
  permission = 'reply_library.manage',
) => {
  const result = await decideCurrentManagerPropertyAuthorities(tx, {
    organizationId: org,
    at,
    requirements: [
      {
        propertyId: property,
        userId: actorId,
        permissions:
          permission === 'reply.manage'
            ? ['inbox.read', 'review.read', permission]
            : [permission],
      },
    ],
  })
  return (
    result.allowed &&
    (permission === 'reply.manage' || result.decisions[0]?.role === 'AccountAdmin')
  )
}

/**
 * Seeds a committed Organization, AccountAdmin and Property (and, on request,
 * a PropertyManager granted that Property), holds the
 * transaction, seeds the review there and installs the reviewed reply commands
 * in the harness's container. Call inside a test; always call `rollBack`.
 */
export async function reviewedReplyFunctions(
  harness: ServerFunctionHarness,
  options: Readonly<{ withPropertyManager?: boolean }> = {},
) {
  const organization = await harness.seedOrganization()
  const admin = await harness.seedMember(organization, 'AccountAdmin')
  const property = await harness.seedProperty(organization)
  // Committed before the hold, as an accepted invitation leaves it.
  const manager = options.withPropertyManager
    ? await harness.seedMember(organization, 'PropertyManager')
    : null
  if (manager) await harness.grantProperty(manager, property)
  const { rows } = await harness
    .pool()
    .query<{ source_epoch: number }>(
      `SELECT source_epoch FROM properties WHERE id = $1`,
      [property.id],
    )
  const sourceEpoch = Number(rows[0]?.source_epoch ?? 1)

  const held = await holdTransaction()
  const slot = globalThis as ContainerSlot
  const base = harness.container()
  const rollBack = async () => {
    if (slot[CONTAINER_KEY] !== base) slot[CONTAINER_KEY] = base
    await held.rollBack()
  }
  try {
    const { db } = held
    const clock = () => new Date()
    const review = await seedReviewRow(db, property, sourceEpoch, 'The room was cold.')
    const otherReview = await seedReviewRow(db, property, sourceEpoch, 'Slow check-in.')
    const ctx = {
      organizationId: organizationId(organization.id),
      userId: userId(admin.userId),
      role: 'AccountAdmin',
    } as const
    // The worker's claim and failure, and the cycle and attempt reads. Its
    // material revision is the one the publication fence anchors to.
    const checks = {
      clock,
      authority: {
        authorize: managerAuthority,
        readBrand: async () => null,
        confirmationKey: randomBytes(32),
      },
    }
    const worker = await publicationFixture(
      db,
      ctx,
      propertyId(property.id),
      review,
      checks,
      sourceEpoch,
    )
    const commandStore = createAtomicReplyCommandStore(
      db,
      clock,
      async (tx, input) => (await decidePublicationActorAuthority(tx, input)).allowed,
      replyScopeEffects,
      checks,
    )
    let queued: readonly PublishReplyJobData[] = []
    const deps: ReplyDeps = {
      reviewedPublication: true,
      replyRepo: createReplyRepository(db, clock),
      reviewRepo: createReviewRepository(db, clock, undefined, replyScopeEffects),
      queue: {
        addPublishJob: async (data) => {
          queued = [...queued, data]
        },
      },
      commandStore,
      replyLibrary: { loadSnapshot: async () => null },
      dispatchEvidence: createReplyPublicationDispatchEvidence(db),
      googleReplyObservationStore: createGoogleReplyObservationStore(db, checks),
      propertyPublicationScope: {
        getPublicationScope: async () => ({ lifecycleState: 'active', sourceEpoch }),
      },
      clock,
      idGen: () => replyId(randomUUID()),
      // The prologue's access read: Identity's people surface on the pool.
      staffPublicApi: base.identityPublicApi.people,
    }
    const delivery = createDraftDelivery({
      db,
      idGen: randomUUID,
      ...checks,
      credentials: createReplyWebCredentials({
        hmacKeys: 'k1:' + randomBytes(32).toString('hex'),
        sealKeys: 's1:' + randomBytes(32).toString('hex'),
        now: clock,
      }),
    })
    slot[CONTAINER_KEY] = {
      ...base,
      reviewPublicApi: {
        ...base.reviewPublicApi,
        reply: {
          ...base.reviewPublicApi.reply,
          draft: draftReply(deps),
          deliver: delivery.command,
          submit: submitReply(deps),
          approve: approveReply(deps),
          retryPublish: retryPublish(deps),
          delete: deleteReply(deps),
        },
      },
    }

    /** The stored row, with the reviewed columns the Reply model omits. */
    const read = async (ofReview: ReviewId = review) => {
      const [row] = await db
        .select()
        .from(replies)
        .where(and(eq(replies.reviewId, ofReview), eq(replies.source, 'internal')))
      return row ?? null
    }
    /** The reply as it is now, for the worker's claim. */
    const current = async (): Promise<Reply> => {
      const row = await read()
      if (!row) throw Error('The reply is gone')
      return replyFromRow(row)
    }

    /** An explicit read of the detail: the only way a screen learns anything. */
    async function look(ofReview: ReviewId = review): Promise<Screen> {
      const reply = await read(ofReview)
      const [source] = await db
        .select({ version: contents.replyInputVersion })
        .from(contents)
        .where(eq(contents.reviewId, ofReview))
      if (!source?.version) throw Error('The review shows no reply input version')
      return {
        expectedReply: reply
          ? { id: replyId(reply.id), stateRevision: reply.stateRevision }
          : null,
        expectedInputVersion: source.version,
      }
    }

    /** The versioned manual-save body the editor sends from this screen. */
    const manualSave = (screen: Screen, text: string, ofReview: ReviewId = review) => ({
      kind: 'text' as const,
      reviewId: ofReview,
      propertyId: property.id,
      replyInputVersion: screen.expectedInputVersion,
      expectedReply: screen.expectedReply ? { ...screen.expectedReply } : null,
      text,
      replyLanguageTag: null,
    })

    /** Google restates the review: a new guest input UUID, same reply. */
    async function restate(patch: Partial<typeof contents.$inferInsert>) {
      const [row] = await db
        .update(contents)
        .set(patch)
        .where(eq(contents.reviewId, review))
        .returning({ version: contents.replyInputVersion })
      if (!row?.version) throw Error('The source lost its reply input version')
      return row.version
    }

    /** A row written before the cutover: no reviewed input, no cycle proof. */
    async function legacyReply(
      status: Extract<ReplyStatus, 'pending_approval' | 'publish_failed'>,
    ): Promise<Reply> {
      const now = clock()
      const failed = status === 'publish_failed'
      return seedReply(
        db,
        {
          id: replyId(randomUUID()),
          reviewId: review,
          organizationId: ctx.organizationId,
          text: 'We are sorry the room was cold.',
          replyLanguageTag: null,
          templateLayer: null,
          templateRef: null,
          templateRevision: null,
          templateWordingKey: null,
          voiceDigest: null,
          voiceChoices: null,
          status,
          source: 'internal',
          createdBy: ctx.userId,
          approvedBy: failed ? ctx.userId : null,
          rejectedBy: null,
          rejectionReason: null,
          aiGenerated: false,
          stateRevision: 1,
          submittedAt: now,
          approvedAt: failed ? now : null,
          publishedAt: null,
          publicationState: failed ? 'terminal' : null,
          publicationCycle: failed ? 1 : 0,
          publicationAttempts: failed ? 1 : 0,
          publicationLastErrorClass: failed ? 'retryable' : null,
          reconcileDueAt: null,
        },
        now,
        LEGACY_REPLY_SEED,
      )
    }

    /** Revokes a manager's Property grant inside the held transaction only. */
    async function revoke(member: TestMember) {
      await db
        .delete(propertyAccessGrant)
        .where(
          and(
            eq(propertyAccessGrant.propertyId, property.id),
            eq(propertyAccessGrant.userId, member.userId),
          ),
        )
    }

    /** Everything a refused command must leave as it was. */
    async function witness() {
      const outbox = await db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM outbox_events
         WHERE organization_id = ${organization.id}`)
      const measured = await db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM ai_draft_measurement_links l
          JOIN replies r ON r.id = l.reply_id
         WHERE r.review_id = ${review}`)
      return {
        reply: await read(),
        jobs: [...queued],
        cycles: await worker.cycles(),
        attempts: await worker.attempts(),
        outbox: Number(outbox.rows[0]?.n ?? 0),
        measurements: Number(measured.rows[0]?.n ?? 0),
      }
    }

    return {
      db,
      organization,
      admin,
      manager,
      property,
      review,
      otherReview,
      ctx,
      worker,
      jobs: () => queued,
      read,
      current,
      look,
      manualSave,
      restate,
      legacyReply,
      revoke,
      witness,
      rollBack,
    }
  } catch (error) {
    await rollBack()
    throw error
  }
}

export type ReviewedReplyFunctions = Awaited<ReturnType<typeof reviewedReplyFunctions>>
