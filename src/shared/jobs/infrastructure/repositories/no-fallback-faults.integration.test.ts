import {
  LEGACY_REPLY_SEED,
  reviewedReplySeed,
  seedReply,
} from '../../../../contexts/reputation/replies/reply-seed.test-fixtures'
import {
  holdReviewedPublication,
  reviewedBy,
  type ReviewedPublicationHold,
} from '../../../../contexts/reputation/replies/reviewed-publication-hold.test-fixtures'
import { replyScopeEffects } from '#/contexts/reputation/public-api'
// BQC-4.6 — no-fallback fault proof (real PostgreSQL + real Redis/BullMQ).
//
// fallow-ignore-file boundary-violation
// Architecture proof (BQC-4.6) — deliberate, no expiry. This cross-context
// end-to-end proof BY DESIGN wires review command stores, the outbox relay,
// gated dispatch, and BullMQ workers the same way worker composition does
// (src/worker/index.ts); no single context's zone can own it, and the
// integration project discovers it via the infrastructure/repositories glob.
//
// The surviving fault conditions prove that transport and provider failures
// never select an alternate queue or provider:
//   (a) QUEUE UNAVAILABLE AT PUBLISH — the relay's BullMQ add fails against a
//       dead-port connection; pending delivery stays durable without spending
//       an attempt; reconciliation enqueues on the SAME queue after recovery.
//   (c) PROVIDER (GBP) DOWN — a 5xx leaves the single provider write
//       ambiguous. The retry performs one targeted read; absence remains
//       ambiguous, schedules bounded reconciliation, and never authorizes a
//       second write or alternate provider. The job then finishes because the
//       recurring reconciler owns the durable state. The same route runs twice:
//       once with legacy publication (no reviewed input), once after the
//       reviewed-publication cutover, where the pending reply carries the
//       guest input UUID its manager reviewed and the approval, claim and
//       ambiguity are proved against it. The cutover case runs under the
//       protected input and delivery triggers in a transaction that always
//       rolls back; a legacy pending seed is refused there.
//   (d) AGING/VISIBILITY — health metrics read the real parked state:
//       oldestUnpublishedAgeMs > 0 for the unpublished event; quarantine
//       count/age reflect the quarantined job; failedReason is content-safe.
//   (e) RESUME/RECONCILE — a sync job whose dependency is unavailable is
//       quarantined by the worker's terminal-failure path, then redriven via
//       createRedriveJob onto its ORIGINAL queue with a fresh attempt budget;
//       after recovery its protected side effect applies exactly once.
//
// Determinism: relay polls and dispatch closures are invoked directly (never
// interval-driven); due time is simulated by backdating dispatch_after
// (never a wall-clock sleep); BullMQ worker completion is awaited via bounded
// condition polling (vi.waitFor); queue names are unique to this suite and
// obliterated up front; unavailability uses a dead-port connection — the
// shared Redis is never killed or restarted. Skips cleanly when Redis is
// unreachable (same convention as the BQC-3.6 quarantine suite).

import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from 'vitest'
import { createServer } from 'node:net'
import { Queue, type Job } from 'bullmq'
import { sql } from 'drizzle-orm'
import {
  acquireRedisTestLease,
  type RedisTestLease,
} from '#/shared/testing/redis-test-lease'
import { getDb, type Database } from '#/shared/db'
import { sha256Hex } from '#/shared/domain/sha256'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { createOutboxRepository } from '#/shared/outbox/infrastructure/outbox-repository'
import { createOutboxRelay } from '#/shared/outbox/relay'
import { reconcileWorkItems } from '#/shared/jobs/work-items.server'
import { createGatedJobHandler } from '#/shared/jobs/delayed-execution-gate'
import { createJobRegistry } from '#/shared/jobs/registry'
import { createJobWorker } from '#/shared/jobs/worker'
import { createRedriveJob, listQuarantinedJobs } from '#/shared/jobs/failure-quarantine'
import { quarantineExhaustedJob } from '#/shared/jobs/failure-quarantine.test-fixtures'
import { createHealthChecker } from '#/shared/observability/health-metrics'
import {
  initDelayedExecutionPolicy,
  resetDelayedExecutionPolicy,
  type DelayedDecision,
} from '#/shared/auth/system-execution-policy'
import {
  organizationId,
  propertyId,
  reviewId,
  replyId,
  userId,
  googleConnectionId,
} from '#/shared/domain/ids'
import type { Reply, Review } from '#/contexts/reputation/domain/review-types'
import type { GoogleReviewApiPort } from '#/contexts/reputation/sync/google-review-api.port.server'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { PublishReplyJobData } from '#/contexts/reputation/publication/reply-queue.port.server'
import { createReviewRepository } from '#/contexts/reputation/reviews/review-repository.server'
import { createReplyRepository } from '#/contexts/reputation/replies/reply-repository.server'
import { createAtomicReplyCommandStore } from '#/contexts/reputation/replies/reply-command-store.server'
import type { ReplyCommandStore } from '#/contexts/reputation/replies/reply-command-store.port.server'
import { storedAiReviewSourceProvenance } from '#/contexts/reputation/reviews/ai-review-source.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import { createGoogleReplyObservationStore } from '#/contexts/reputation/publication/google-reply-observation-store.server'
import { createPublishReplyHandler } from '#/contexts/reputation/publication/publish-reply-job.server'
import { createReplyPreReadForTests } from '#/contexts/reputation/publication/reply-pre-read.test-fixtures'
import {
  reviewReplyApproved,
  reviewReplyPublicationRequested,
} from '#/contexts/reputation/domain/review-events'
import { AMBIGUOUS_RECONCILE_DELAY_MS } from '#/contexts/reputation/domain/reply-publication-workflow'
import { seedGoogleConnection } from '#/shared/testing/google-connection-seed'
import { drizzleSeedRunner } from '#/shared/db/testing/drizzle-seed-runner'

// Queue names are unique to this suite — the shared Redis hosts other suites'
// queues, and BullMQ cross-talk is ruled out by name.
const QUEUE_A = 'bqc46-it-a-domain-events'
const QUAR_C = 'bqc46-it-c-quarantine'
const QUAR_D = 'bqc46-it-d-quarantine'
const QUEUE_E = 'bqc46-it-e-default'
const QUAR_E = 'bqc46-it-e-quarantine'

const OUTBOX_ORG = 'org-bqc46-faults'
const EVENT_TYPE = 'test.bqc46.fault'

const db = getDb()
const repo = createOutboxRepository(db)

/** The delayed execution policy is not the fault surface under test; allow it
 * so each condition isolates the surviving transport or provider behavior. */
const POLICY_ALLOW: DelayedDecision = {
  allowed: true,
  reason: 'allowed',
  action: 'system:review.sync',
  policyVersion: 'bqc-4.6-faults',
}

let redisLease: RedisTestLease | undefined
let redisAvailable = false
const queues: Partial<Record<string, Queue>> = {}

function q(name: string): Queue {
  const queue = queues[name]
  if (!queue) throw new Error(`queue ${name} not initialized (Redis unavailable)`)
  return queue
}

async function obliterateQuietly(queue: Queue | undefined): Promise<void> {
  if (!queue) return
  try {
    await queue.obliterate({ force: true })
  } catch {
    // best-effort cleanup — the queue may not exist yet
  }
}

beforeAll(async () => {
  // BQC-6.1: lease-guarded Redis — refuses remote/managed hosts; skips cleanly
  // when the local Redis is unavailable. Obliterates suite-unique queues only.
  redisLease = await acquireRedisTestLease()
  redisAvailable = redisLease.available
  const redis = redisLease.redis
  if (!redisAvailable || !redis) return
  const connection = redis as unknown as import('bullmq').ConnectionOptions
  for (const name of [QUEUE_A, QUAR_C, QUAR_D, QUEUE_E, QUAR_E]) {
    queues[name] = new Queue(name, { connection })
  }
  for (const name of Object.keys(queues)) await obliterateQuietly(queues[name])
})

afterAll(async () => {
  for (const name of Object.keys(queues)) await obliterateQuietly(queues[name])
  for (const name of Object.keys(queues)) await queues[name]?.close()
  redisLease?.release()
  await db.execute(sql`DELETE FROM outbox_events WHERE organization_id = ${OUTBOX_ORG}`)
  await db.execute(sql`DELETE FROM work_items WHERE organization_id = ${OUTBOX_ORG}`)
})

// ── Shared helpers ───────────────────────────────────────────────────

/** A port nothing listens on: bind 0.0.0.0:0, read the assigned port, close. */
function findDeadPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('no address'))
        return
      }
      const { port } = address
      server.close(() => resolve(port))
    })
  })
}

/** Connection options whose commands fail fast — no offline queue, no retry. */
function deadConnectionOptions(port: number) {
  return {
    host: '127.0.0.1',
    port,
    lazyConnect: true,
    enableOfflineQueue: false,
    enableReadyCheck: false,
    retryStrategy: () => null,
    maxRetriesPerRequest: 0,
    connectTimeout: 300,
  }
}

async function insertOutboxEvent(createdAt: Date): Promise<string> {
  const result = await db.execute(sql`
    INSERT INTO outbox_events
      (event_type, event_version, payload, organization_id, source_context, source_aggregate_id, created_at)
    VALUES
      (${EVENT_TYPE}, 1, '{"resourceId":"r-bqc46"}'::jsonb, ${OUTBOX_ORG}, 'bqc46', 'agg-1', ${createdAt})
    RETURNING id
  `)
  return (result.rows[0] as { id: string }).id
}

/** Epoch ms of a row's lease columns, for clock-skew-proof comparisons. */
async function leaseRow(id: string): Promise<{
  leaseOwner: string | null
  leaseExpiresAtMs: number | null
  publishedAtMs: number | null
}> {
  const result = await db.execute(sql`
    SELECT lease_owner AS "leaseOwner",
           (EXTRACT(EPOCH FROM lease_expires_at) * 1000)::float8 AS "leaseExpiresAtMs",
           (EXTRACT(EPOCH FROM published_at) * 1000)::float8 AS "publishedAtMs"
    FROM outbox_events WHERE id = ${id}
  `)
  return result.rows[0] as {
    leaseOwner: string | null
    leaseExpiresAtMs: number | null
    publishedAtMs: number | null
  }
}

function syncJob(id: string, property: string, org: string): Job {
  return {
    id,
    name: 'sync-property-reviews',
    queueName: 'default',
    data: { propertyId: property, organizationId: org },
    attemptsMade: 0,
    opts: {},
  } as unknown as Job
}

const WAIT = { timeout: 15_000, interval: 50 } as const

/** (e): install the delayed execution policy allow stub around gated dispatch. */
function stubPolicyAllow(): void {
  beforeEach(() => {
    initDelayedExecutionPolicy({ decide: async () => POLICY_ALLOW })
  })
  afterEach(() => {
    resetDelayedExecutionPolicy()
  })
}

// ── (a) Queue unavailable at publish ─────────────────────────────────

describe('(a) queue unavailable at publish (BQC-4.6)', () => {
  beforeEach(async () => {
    await db.execute(sql`DELETE FROM outbox_events`)
    await db.execute(sql`DELETE FROM work_items WHERE organization_id = ${OUTBOX_ORG}`)
  })

  it('retains pending delivery without spending an attempt and recovers on the same queue', async () => {
    if (!redisAvailable) return
    const eventId = await insertOutboxEvent(new Date(Date.now() - 60_000))

    // The deployment's domain-events queue, but its Redis is unreachable
    // (dead port — the shared Redis is never touched).
    const deadQueue = new Queue(QUEUE_A, {
      connection: deadConnectionOptions(await findDeadPort()),
    })
    deadQueue.on('error', () => {}) // tolerate the refused-connection error event
    try {
      await createOutboxRelay(repo, deadQueue).poll()

      // Queue failure cannot erase the committed delivery intent or consume
      // an execution attempt. Publication records admission to the ledger.
      const admitted = await leaseRow(eventId)
      expect(admitted.publishedAtMs).not.toBeNull()
      expect(admitted.leaseOwner).toBeNull()
      const pending = (await repo.delivery.workItems.list(OUTBOX_ORG)).find(
        (work) => work.subjectId === eventId,
      )
      expect(pending).toMatchObject({
        kind: 'outbox-delivery',
        state: 'pending',
        attempts: 0,
      })
      if (!pending) throw new Error('Delivery work missing')
      await db.execute(sql`
        UPDATE work_items SET dispatch_after = NOW() - INTERVAL '1 second'
        WHERE id = ${pending.id}::uuid
      `)

      const recovered = await reconcileWorkItems({
        reserveDispatch: repo.delivery.workItems.reserveDispatch,
        enqueue: async (kind, data, jobId) => {
          expect(kind).toBe('outbox-delivery')
          return q(QUEUE_A).add(EVENT_TYPE, data, { jobId, attempts: 1 })
        },
      })

      expect(recovered).toEqual({ queued: 1, failed: 0 })
      expect(await repo.delivery.workItems.inspect(OUTBOX_ORG, pending.id)).toMatchObject(
        {
          state: 'pending',
          attempts: 0,
        },
      )
      const jobs = await q(QUEUE_A).getJobs(['waiting', 'delayed', 'prioritized'])
      expect(jobs).toHaveLength(1)
      expect(jobs[0]!.queueName).toBe(QUEUE_A)
      expect(jobs[0]!.data).toEqual({ workId: pending.id })
      expect(jobs[0]!.name).toBe(EVENT_TYPE)
    } finally {
      await deadQueue.close().catch(() => {})
    }
  })
})

// ── (c) Provider (GBP) down ──────────────────────────────────────────

const ORG_C = organizationId('org-bqc46-faults-cc000001')
const PROP_C = propertyId('46c00000-0000-4000-8000-000000000001')
const CONN_C = googleConnectionId('46c00000-0000-4000-8000-000000000002')
const REVIEW_C = reviewId('46c00000-0000-4000-8000-000000000010')
const REPLY_C = replyId('46c00000-0000-4000-8000-000000000020')
const USER_C = userId('user-bqc46-faults-cc00001')
const NOW_C = new Date('2026-07-18T12:00:00.000Z')
// Command-store attempt timestamps use the real database clock; keep the
// deterministic provider observation after them so the absence evidence is
// causally newer than every attempted send.
const PROVIDER_OBSERVED_AT_C = new Date('2027-01-18T12:00:00.000Z')

function makeReviewC(): Review {
  return {
    id: REVIEW_C,
    organizationId: ORG_C,
    propertyId: PROP_C,
    platform: 'google',
    externalId: 'ext-bqc46-c-1',
    externalLocationId: GOOGLE_LOCATION_PRIMARY_RESOURCE,
    googleConnectionId: CONN_C,
    reviewerName: 'Jane Doe',
    reviewerProfilePhotoUrl: null,
    googleReviewUrl: null,
    rating: 5,
    text: 'Great place!',
    translatedText: null,
    languageCode: 'en',
    reviewedAt: NOW_C,
    sentimentLabel: null,
    sentimentScore: null,
    sourceCreatedAt: NOW_C,
    sourceUpdatedAt: null,
    firstFetchedAt: NOW_C,
    lastFetchedAt: NOW_C,
    contentExpiresAt: new Date('2027-07-18T12:00:00.000Z'),
    contentHash: null,
    sourceSeenGeneration: null,
    sourceEpoch: 0,
    sourceRevision: 0,
    analysisSequence: 0,
    aiSourceByteLength: 1,
    aiSourceDigest: '0'.repeat(64),
    createdAt: NOW_C,
    updatedAt: NOW_C,
  }
}

function makeReplyC(): Reply {
  return {
    id: REPLY_C,
    reviewId: REVIEW_C,
    organizationId: ORG_C,
    text: 'Thank you for the kind words!',
    status: 'pending_approval',
    source: 'internal',
    createdBy: USER_C,
    approvedBy: null,
    rejectedBy: null,
    rejectionReason: null,
    aiGenerated: false,
    stateRevision: 1,
    submittedAt: NOW_C,
    approvedAt: null,
    publishedAt: null,
    publicationState: null,
    publicationCycle: 0,
    publicationAttempts: 0,
    publicationLastErrorClass: null,
    reconcileDueAt: null,
    createdAt: NOW_C,
    updatedAt: NOW_C,
  }
}

function publishJob(
  attemptsMade: number,
  baseObservationRevision: number,
): Job<PublishReplyJobData> {
  return {
    // BullMQ retries preserve one job identity across every attempt. The
    // publication workflow relies on that serialization authority.
    id: 'bqc46-c-publish',
    name: 'publish-reply',
    queueName: 'default',
    data: {
      replyId: REPLY_C,
      organizationId: ORG_C,
      publicationCycle: 1,
      propertyId: PROP_C,
      sourceEpoch: 0,
      materialReviewRevision: 1,
      baseObservationRevision,
    },
    attemptsMade,
    opts: { attempts: 3 },
  } as unknown as Job<PublishReplyJobData>
}

/** The manager who approves in the post-cutover case: a reply manager of ORG_C. */
const MANAGER_C: AuthContext = {
  organizationId: ORG_C,
  userId: USER_C,
  role: 'AccountAdmin',
}

/**
 * makeReviewC() with the AI-source provenance Google's own content produces.
 * Under the protected input trigger a stored digest the provider content does
 * not reproduce is rewritten by the pre-read, which rotates the guest input
 * and would end the cycle as source_changed before any provider write.
 */
function reviewWithProvenanceC(): Review {
  const review = makeReviewC()
  const provenance = storedAiReviewSourceProvenance({
    text: review.text,
    rating: review.rating,
    languageCode: review.languageCode,
    reviewedAtEpochMillis: review.reviewedAt.getTime(),
    reviewerDisplayName: review.reviewerName,
  })
  return {
    ...review,
    aiSourceByteLength: provenance.byteLength,
    aiSourceDigest: provenance.digest,
  }
}

/** The Review's first sync: Google showed no reply. */
async function recordFirstSyncC(
  database: Database,
  savedReview: Pick<Review, 'sourceEpoch' | 'sourceRevision'>,
) {
  const observationStore = createGoogleReplyObservationStore(database)
  return observationStore.record({
    organizationId: ORG_C,
    propertyId: PROP_C,
    reviewId: REVIEW_C,
    sourceEpoch: savedReview.sourceEpoch,
    materialReviewRevision: savedReview.sourceRevision,
    readGeneration: await observationStore.allocateReadGeneration(),
    observationKey: sha256Hex('bqc46-c-first-sync'),
    source: 'provider_snapshot',
    observedText: null,
    providerUpdatedAt: null,
    observedAt: NOW_C,
    contentExpiresAt: new Date(NOW_C.getTime() + 24 * 60 * 60 * 1000),
  })
}

/** The approved fact and publication intent of cycle 1 against that head. */
function approvalFactsC(
  savedReview: Pick<Review, 'sourceEpoch' | 'sourceRevision'>,
  baseObservationRevision: number,
) {
  const named = {
    replyId: REPLY_C,
    reviewId: REVIEW_C,
    propertyId: PROP_C,
    organizationId: ORG_C,
    userId: USER_C,
  }
  return {
    lifecycleEvent: reviewReplyApproved({
      ...named,
      authorId: USER_C,
      occurredAt: NOW_C,
    }),
    publicationIntent: reviewReplyPublicationRequested({
      ...named,
      publicationCycle: 1,
      sourceEpoch: savedReview.sourceEpoch,
      materialReviewRevision: savedReview.sourceRevision,
      baseObservationRevision,
      occurredAt: NOW_C,
    }),
  }
}

/** A 5xx is an ambiguous provider outcome: the request may have landed. */
function gbp5xxC() {
  return {
    _tag: 'IntegrationError',
    code: 'gbp_api_error',
    message: 'GBP responded 503',
    context: { status: 503 },
  }
}

/** Google: the review exists with no reply echoed; the one write is a fake. */
function googleReviewApiC(
  replyToReview: GoogleReviewApiPort['replyToReview'],
): GoogleReviewApiPort {
  return {
    listReviewsPage: async () => ({
      reviews: [],
      totalReviewCount: 0,
      averageRating: null,
      nextCursorRef: null,
    }),
    readReviewsHead: vi.fn(),
    getReview: async () => ({
      status: 'found',
      review: {
        reviewName: `${GOOGLE_LOCATION_PRIMARY_RESOURCE}/reviews/ext-bqc46-c-1`,
        externalId: 'ext-bqc46-c-1',
        externalLocationId: GOOGLE_LOCATION_PRIMARY_RESOURCE,
        reviewerName: 'Jane Doe',
        reviewerProfilePhotoUrl: null,
        googleReviewUrl: null,
        rating: 5,
        text: 'Great place!',
        translatedText: null,
        languageCode: 'en',
        reviewedAt: NOW_C,
        sourceCreatedAt: NOW_C,
        sourceUpdatedAt: null,
        replyText: null,
        replyUpdatedAt: null,
      },
    }),
    discardReviewCursors: async () => {},
    replyToReview,
  }
}

describe('(c) provider (GBP) down (BQC-4.6)', () => {
  /** Children before the parent org (FK) so a crashed previous run re-seeds cleanly. */
  async function cleanOrgC(): Promise<void> {
    await db.execute(sql`DELETE FROM outbox_events WHERE organization_id = ${ORG_C}`)
    await db.execute(
      sql`DELETE FROM google_reply_observation_heads WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(
      sql`DELETE FROM google_reply_observations WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(
      sql`DELETE FROM reply_publication_attempts WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(
      sql`DELETE FROM reply_publication_authorizations WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(sql`DELETE FROM replies WHERE organization_id = ${ORG_C}`)
    await db.execute(sql`DELETE FROM reviews WHERE organization_id = ${ORG_C}`)
    await db.execute(sql`DELETE FROM google_connections WHERE organization_id = ${ORG_C}`)
    await db.execute(sql`DELETE FROM properties WHERE organization_id = ${ORG_C}`)
    await deleteTestOrganizations(db, [ORG_C])
  }

  beforeAll(async () => {
    await cleanOrgC()
    await db.execute(sql`
      INSERT INTO organization (id, name, slug, "createdAt")
      VALUES (${ORG_C}, 'BQC46 Faults C', 'bqc46-faults-c', NOW())
    `)
    await db.execute(sql`
      INSERT INTO properties (id, organization_id, name, slug, timezone, created_at, updated_at)
      VALUES (${PROP_C}, ${ORG_C}, 'BQC46 Property C', 'bqc46-prop-c', 'UTC', NOW(), NOW())
    `)
    await seedGoogleConnection(drizzleSeedRunner(db), {
      id: CONN_C,
      organizationId: ORG_C,
      googleSubject: 'bqc46-google-subject-c',
      accessToken: 'enc-access',
      refreshToken: 'enc-refresh',
      connectedBy: USER_C,
    })
  })

  afterAll(async () => {
    await cleanOrgC()
  })

  beforeEach(async () => {
    await db.execute(sql`DELETE FROM outbox_events WHERE organization_id = ${ORG_C}`)
    await db.execute(
      sql`DELETE FROM google_reply_observation_heads WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(
      sql`DELETE FROM google_reply_observations WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(
      sql`DELETE FROM reply_publication_attempts WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(
      sql`DELETE FROM reply_publication_authorizations WHERE organization_id = ${ORG_C}`,
    )
    await db.execute(sql`DELETE FROM replies WHERE organization_id = ${ORG_C}`)
    await db.execute(sql`DELETE FROM reviews WHERE organization_id = ${ORG_C}`)
  })

  /**
   * The rows the provider-5xx route starts from. `hold` absent: legacy
   * publication on committed rows. `hold` present: after the reviewed
   * cutover, inside a transaction that always rolls back, where the committed
   * organization, Property and Google connection of this section are visible.
   */
  async function arrangeC(hold?: ReviewedPublicationHold) {
    const database = hold?.db ?? db
    // Reviewed publication compares the Review's source connection with the
    // Property's current one. The committed Property has none; the cutover
    // case binds it and the rollback takes it away again.
    if (hold)
      await hold.db.execute(sql`
        UPDATE properties SET google_connection_id = ${CONN_C}
        WHERE organization_id = ${ORG_C} AND id = ${PROP_C}
      `)
    const reviewRepo = createReviewRepository(
      database,
      () => new Date(),
      undefined,
      replyScopeEffects,
    )
    const replyRepo = createReplyRepository(database, () => new Date())
    const savedReview = await reviewRepo.upsert(
      hold ? reviewWithProvenanceC() : makeReviewC(),
      NOW_C,
    )
    expect(savedReview).toMatchObject({ sourceEpoch: 0, sourceRevision: 1 })
    // The Review's first sync: Google showed no reply. A manager's approval is
    // authorized against that head, and the worker reads Google before it
    // claims, which a Review RepKey has never observed cannot survive (a first
    // head ends an authorization made before any head existed).
    const firstSync = await recordFirstSyncC(database, savedReview)
    // The manager's screen: one explicit read of the guest input shown with
    // the review. Every later command carries this UUID; none reads a newer one.
    const reviewedInput = hold ? await hold.displayedInput(ORG_C, REVIEW_C) : null
    /** The real publish worker handler over this database handle. */
    const handlerFor = (
      replyCommandStore: ReplyCommandStore,
      replyToReview: GoogleReviewApiPort['replyToReview'],
    ) => {
      const googleReviewApi = googleReviewApiC(replyToReview)
      return createPublishReplyHandler({
        replyRepo,
        reviewRepo,
        googleReviewApi,
        googleConnectionStatus: { findStatus: async () => null },
        googleReplyObservationStore: createGoogleReplyObservationStore(database),
        readBeforePublish: createReplyPreReadForTests({
          db: database,
          googleReviewApi,
          clock: () => new Date(),
          newReviewId: () => REVIEW_C,
          sourceEpoch: () => savedReview.sourceEpoch,
        }),
        replyCommandStore,
        // A 503 is Google's answer, so the real request started a
        // `reviews.reply` permit. The fake write creates none, and the real
        // evidence reader would read that as never dispatched; this proof is
        // about the uncertain path, so the evidence says what production would.
        dispatchEvidence: { findDispatchEvidence: async () => 'possibly_dispatched' },
        clock: () => PROVIDER_OBSERVED_AT_C,
        logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
        idGen: () => replyId('4d000000-0000-0000-0000-000000000099'),
        staffPublicApi: {} as unknown as StaffPublicApi,
      })
    }
    return { database, replyRepo, savedReview, firstSync, reviewedInput, handlerFor }
  }

  /** Approve, then fail the one provider write with a 5xx and retry it. */
  async function provider5xxC(
    arranged: Awaited<ReturnType<typeof arrangeC>>,
    replyCommandStore: ReplyCommandStore,
  ) {
    const { database, replyRepo, savedReview, firstSync, reviewedInput } = arranged
    const pendingReply = await seedReply(
      database,
      makeReplyC(),
      NOW_C,
      reviewedInput ? reviewedReplySeed(reviewedInput) : LEGACY_REPLY_SEED,
    )
    const authorizedReply = await replyCommandStore.markPublicationAuthorized(
      pendingReply,
      { status: 'approved', approvedBy: USER_C, approvedAt: NOW_C },
      approvalFactsC(savedReview, firstSync.observationRevision),
      NOW_C,
      reviewedInput ? reviewedBy(MANAGER_C, pendingReply, reviewedInput) : undefined,
    )
    expect(authorizedReply).not.toBeNull()
    const authorization = await database.execute(sql`
      SELECT publication_cycle::int AS "publicationCycle",
             source_epoch AS "sourceEpoch",
             material_review_revision::int AS "materialReviewRevision",
             base_observation_revision::int AS "baseObservationRevision",
             reviewed_input_version::text AS "reviewedInputVersion"
      FROM reply_publication_authorizations
      WHERE organization_id = ${ORG_C} AND reply_id = ${REPLY_C}
    `)
    expect(authorization.rows).toEqual([
      {
        publicationCycle: 1,
        sourceEpoch: 0,
        materialReviewRevision: 1,
        baseObservationRevision: firstSync.observationRevision,
        reviewedInputVersion: reviewedInput,
      },
    ])

    // A 5xx is an ambiguous provider outcome: the request may have landed.
    // The next BullMQ attempt may read Google but can never repeat the write.
    const gbp5xx = gbp5xxC()
    const replyToReview = vi.fn().mockRejectedValueOnce(gbp5xx)
    const handler = arranged.handlerFor(replyCommandStore, replyToReview)

    // The one provider write is ambiguous and remains `sending` until the
    // retry performs its targeted read.
    await expect(handler(publishJob(0, firstSync.observationRevision))).rejects.toBe(
      gbp5xx,
    )
    let row = await replyRepo.findById(REPLY_C, ORG_C)
    expect(row).toMatchObject({
      status: 'approved',
      publicationState: 'sending',
      publicationAttempts: 1,
    })

    // Google does not echo the reply. That is not evidence the write failed:
    // the retry records ambiguity, schedules reconciliation, and returns
    // without a second provider write.
    await expect(
      handler(publishJob(1, firstSync.observationRevision)),
    ).resolves.toBeUndefined()
    row = await replyRepo.findById(REPLY_C, ORG_C)
    expect(row).toMatchObject({
      status: 'publish_failed',
      publicationState: 'ambiguous',
      publicationAttempts: 1,
      publicationLastErrorClass: 'ambiguous',
    })
    expect(row!.reconcileDueAt).toEqual(
      new Date(PROVIDER_OBSERVED_AT_C.getTime() + AMBIGUOUS_RECONCILE_DELAY_MS),
    )

    // The publish_failed fact is persisted identifier-only (3.3/3.8 states).
    const facts = await database.execute(sql`
      SELECT payload FROM outbox_events
      WHERE organization_id = ${ORG_C} AND event_type = 'review.reply.publish_failed'
    `)
    expect(facts.rows).toHaveLength(1)
    const payload = facts.rows[0]!.payload as Record<string, unknown>
    expect(payload.replyId).toBe(REPLY_C)
    expect(payload.reviewId).toBe(REVIEW_C)
    expect(payload.propertyId).toBe(PROP_C)
    expect('text' in payload).toBe(false)

    // Exactly one provider binding received one write; the readback never
    // selected another endpoint or admitted another PUT.
    expect(replyToReview).toHaveBeenCalledOnce()
    expect(replyToReview.mock.calls[0]![0].connectionId).toBe(CONN_C)

    // The retry completed into reconciler-owned durable state, so there is no
    // exhausted publish job to quarantine.
    await expect(listQuarantinedJobs(q(QUAR_C))).resolves.toEqual([])
  }

  it('makes an ambiguous 5xx durable after readback without another provider write or fallback', async () => {
    if (!redisAvailable) return
    // Identity authority itself is outside this provider-fault proof. The
    // fixture grants the seeded manager explicitly; production composition
    // injects the real transaction-bound, fail-closed authority.
    const replyCommandStore = createAtomicReplyCommandStore(
      db,
      () => new Date(),
      async () => true,
      replyScopeEffects,
    )
    // Legacy publication: the pending row carries no reviewed guest input.
    await provider5xxC(await arrangeC(), replyCommandStore)
  })

  it('after the cutover, claims the reviewed pending input and keeps an ambiguous 5xx to one provider write', async () => {
    if (!redisAvailable) return
    const hold = await holdReviewedPublication()
    try {
      const arranged = await arrangeC(hold)
      await provider5xxC(arranged, hold.store)
      // The claim was made, against the input the manager reviewed, which
      // nothing moved since.
      const attempts = await hold.db.execute(sql`
        SELECT publication_cycle::int AS "publicationCycle",
               attempt_number::int AS "attemptNumber"
        FROM reply_publication_attempts
        WHERE organization_id = ${ORG_C} AND reply_id = ${REPLY_C}
      `)
      expect(attempts.rows).toEqual([{ publicationCycle: 1, attemptNumber: 1 }])
      await expect(hold.displayedInput(ORG_C, REVIEW_C)).resolves.toBe(
        arranged.reviewedInput,
      )
    } finally {
      await hold.rollBack()
    }
  })

  it('after the cutover, refuses a legacy pending seed with no reviewed input: no cycle, no claim, no write', async () => {
    if (!redisAvailable) return
    const hold = await holdReviewedPublication()
    try {
      const { replyRepo, savedReview, firstSync, reviewedInput, handlerFor } =
        await arrangeC(hold)
      const pending = await seedReply(hold.db, makeReplyC(), NOW_C, LEGACY_REPLY_SEED)
      // The manager's pair and input both match; only the proof is missing.
      await expect(
        hold.store.markPublicationAuthorized(
          pending,
          { status: 'approved', approvedBy: USER_C, approvedAt: NOW_C },
          approvalFactsC(savedReview, firstSync.observationRevision),
          NOW_C,
          reviewedBy(MANAGER_C, pending, reviewedInput!),
        ),
      ).resolves.toBeNull()
      expect(await replyRepo.findById(REPLY_C, ORG_C)).toMatchObject({
        status: 'pending_approval',
        stateRevision: 1,
        publicationState: null,
        publicationCycle: 0,
      })
      // A publish job naming cycle 1 finds nothing approved and sends nothing.
      const replyToReview = vi.fn()
      await expect(
        handlerFor(
          hold.store,
          replyToReview,
        )(publishJob(0, firstSync.observationRevision)),
      ).resolves.toBeUndefined()
      expect(replyToReview).not.toHaveBeenCalled()
      const witness = await hold.db.execute(sql`
        SELECT (SELECT count(*)::int FROM reply_publication_authorizations
                WHERE organization_id = ${ORG_C} AND reply_id = ${REPLY_C}) AS cycles,
               (SELECT count(*)::int FROM reply_publication_attempts
                WHERE organization_id = ${ORG_C} AND reply_id = ${REPLY_C}) AS attempts,
               (SELECT count(*)::int FROM outbox_events
                WHERE organization_id = ${ORG_C}
                  AND event_type LIKE 'review.reply.%') AS "replyFacts"
      `)
      expect(witness.rows).toEqual([{ cycles: 0, attempts: 0, replyFacts: 0 }])
    } finally {
      await hold.rollBack()
    }
  })
})

// ── (d) Aging / visibility ───────────────────────────────────────────

describe('(d) parked work is operator-visible (BQC-4.6 / 3.7 metrics)', () => {
  it('the health snapshot reports the unpublished event age and the quarantined job with a content-safe reason', async () => {
    if (!redisAvailable) return
    await db.execute(sql`DELETE FROM outbox_events`)

    // Parked outbox work: one unpublished event, five minutes old.
    await insertOutboxEvent(new Date(Date.now() - 5 * 60_000))

    // Parked queue work: one exhausted job in the dead-letter quarantine.
    const parked = syncJob('bqc46-d-1', 'prop-d', 'org-d')
    const exhausted = {
      ...parked,
      attemptsMade: 3,
      opts: { attempts: 3 },
    } as Job
    const outcome = await quarantineExhaustedJob(
      q(QUAR_D),
      exhausted,
      new Error('provider timeout'),
    )
    expect(outcome.quarantined).toBe(true)

    const snapshot = await createHealthChecker(db, repo, {
      quarantineQueue: q(QUAR_D),
    }).check()

    expect(snapshot.outbox.unpublishedCount).toBe(1)
    expect(snapshot.outbox.oldestUnpublishedAgeMs).not.toBeNull()
    expect(snapshot.outbox.oldestUnpublishedAgeMs!).toBeGreaterThanOrEqual(4 * 60_000)
    expect(snapshot.quarantine).not.toBeNull()
    expect(snapshot.quarantine!.count).toBe(1)
    expect(snapshot.quarantine!.oldestAgeMs).not.toBeNull()
    expect(snapshot.quarantine!.oldestAgeMs!).toBeGreaterThanOrEqual(0)

    // The operator-visible failure evidence carries no content and no stack.
    const [entry] = await listQuarantinedJobs(q(QUAR_D))
    expect(entry!.envelope.failedReason).toBe('Error: provider timeout')
    expect(entry!.envelope.failedReason.length).toBeLessThanOrEqual(200)
  })
})

// ── (e) Resume / reconcile ───────────────────────────────────────────

describe('(e) resume/reconcile (BQC-4.6)', () => {
  stubPolicyAllow()

  it('redrives a dependency-failed sync job onto its original queue and applies its side effect exactly once after recovery', async () => {
    if (!redisAvailable) return
    let dbUp = false
    const applySync = vi.fn(async (_job: Job) => {})
    const registry = createJobRegistry()
    registry.register('sync-property-reviews', async (job) => {
      if (!dbUp) {
        throw new Error('connect ECONNREFUSED 127.0.0.1:5432 — database unreachable')
      }
      return applySync(job)
    })
    const dispatch = createGatedJobHandler(QUEUE_E, registry)
    const worker = createJobWorker(QUEUE_E, dispatch, 1, q(QUAR_E))
    if (!worker) throw new Error('worker unavailable (queue Redis missing)')
    try {
      // Phase 1 — dependency down: one attempt, exhausted and parked through
      // the worker's terminal-failure quarantine path.
      await q(QUEUE_E).add(
        'sync-property-reviews',
        { propertyId: 'prop-e', organizationId: 'org-e' },
        { jobId: 'bqc46-e-1', attempts: 1, removeOnFail: { count: 10 } },
      )
      await vi.waitFor(async () => {
        const entries = await listQuarantinedJobs(q(QUAR_E))
        expect(entries).toHaveLength(1)
        expect(entries[0]!.publicationState).toBe('confirmed_failed')
      }, WAIT)
      expect(applySync).not.toHaveBeenCalled()

      // Phase 2 — dependency healthy; the operator redrives the quarantined job.
      dbUp = true
      const [entry] = await listQuarantinedJobs(q(QUAR_E))
      expect(entry!.envelope.policyReason).toBeUndefined()
      const redrive = createRedriveJob(q(QUAR_E), (name) =>
        name === QUEUE_E ? q(QUEUE_E) : undefined,
      )
      const redriven = await redrive(entry!.quarantineJobId)
      expect(redriven.redriven).toBe(true)
      if (!redriven.redriven) throw new Error('unreachable')
      expect(redriven.targetQueue).toBe(QUEUE_E)

      // Move semantics: quarantine is empty and recovered work applies once.
      await vi.waitFor(async () => {
        expect(await listQuarantinedJobs(q(QUAR_E))).toHaveLength(0)
      }, WAIT)
      await vi.waitFor(() => expect(applySync).toHaveBeenCalledTimes(1), WAIT)
      const received = applySync.mock.calls[0]![0]
      expect(received.data).toMatchObject({
        redriveMetadata: {
          redrivenFrom: 'quarantine',
          originalQuarantineId: entry!.quarantineJobId,
        },
      })
      expect(received.id).toBe(redriven.jobId)

      const job = await q(QUEUE_E).getJob(redriven.jobId ?? '')
      expect(job).toBeDefined()
      expect(await job!.getState()).toBe('completed')
    } finally {
      await worker.close()
    }
  })
})
