// The in-process worker the capacity load test drives: the AI context built by
// `buildAiContext`, the function the worker composition calls, over the real
// stores, the real Redis admission script and the real backlog drain and
// enrollment feed, with one thing replaced: the provider. Real wall-clock time.
//
// What is real: the hand-out, the pump, the analysis use case (authorization,
// source read and its digest check, operation claim, output store, aggregate
// settlement), the Redis lane admission, the enrollment feed, and the consumer
// that moves a pinned review from the outbox into the backlog.
//
// What is not, and why:
//  - The provider. `createFakeInference` answers after a lognormal delay and does
//    what the in-process gateway does around a call, in the same two database
//    transactions: reserve the organization's monthly budget before the call,
//    settle it after. It does not run the connector, the egress policy or the
//    stream parser, so a result measures this process and the database, not the
//    provider.
//  - The outbox relay. A real one hands work ids to a queue that a dispatcher
//    reads; `startRelay` reads the pinned events itself and runs the registered
//    consumer handlers directly, skipping the queue and the dispatcher's policy
//    gate. Delivery here is as fast as the consumers.
//  - The scheduler. `startDrain` fires the drain every 5 s and `startSweep` the
//    enrollment sweep every 60 s, the cadence of their job definitions, from
//    timers in this process instead of a BullMQ schedule.

import { sql } from 'drizzle-orm'
import type { Redis } from 'ioredis'
import { randomUUID } from 'node:crypto'
import { buildAiContext } from '#/contexts/ai/build'
import type { AiInferencePort } from '#/contexts/ai/execution/ai-inprocess.port.server'
import type { AnalysisResult } from '#/shared/ai-gateway/ai-gateway-transport-contract'
import { createAiSubjectHmacAdapter } from '#/contexts/ai/analysis/ai-subject-hmac.adapter.server'
import { replyScopeEffects } from '#/contexts/reputation/public-api'
import { createAiReviewSource } from '#/contexts/reputation/reviews/ai-review-source.server'
import { createReviewRepository } from '#/contexts/reputation/reviews/review-repository.server'
import { getDb, type Database } from '#/shared/db'
import { configurePoolMaxConnections, getPool } from '#/shared/db/pool'
import { WORKER_POOL_MAX_CONNECTIONS } from '#/worker/pool-budget'
import { createAiBudgetControl, type AiBudgetControl } from '#/shared/db/ai/ai-budget'
import { acquireRedisTestLease } from '#/shared/testing/redis-test-lease'
import { buildConsumerEvent } from '#/shared/outbox/envelope'
import { createConsumerRegistry, type ConsumerHandler } from '#/shared/outbox'
import { createOutboxRepository } from '#/shared/outbox/infrastructure/outbox-repository'
import { DOMAIN_EVENTS_QUEUE_CONCURRENCY } from '#/shared/jobs/worker'
import type { LoggerPort } from '#/shared/domain/logger.port'
import type { PortalAiReplyBrandProfilePublicApi } from '#/contexts/portal/public-api'
import { VALID_V3_ANSWER } from '../analysis/review-analysis-steps.test-fixtures'
import { AI_REVIEW_ANALYSIS_CONSUMER } from '../analysis/outbox-consumers.server'
import type { AuthorizeReviewAnalysisScope } from './drain-backlog.server'
import { createLatencySampler } from './capacity-latency.test-fixtures'

/** The drain job fires this often (`every:5000` in job-definitions.ts). */
const DRAIN_FIRING_MILLIS = 5_000
/** The enrollment sweep job fires this often (`every:60000`). */
const SWEEP_FIRING_MILLIS = 60_000
const RELAY_POLL_MILLIS = 500
const BACKFILL_EVENT_TYPE = 'ai.review_analysis.backfill_requested'

/**
 * Sizes this process's pool as the worker sizes its own, so a run meets the
 * contention a worker would. It must run before anything uses the pool, which
 * is why the load test calls it as the module loads.
 */
export function configureWorkerPool(): number {
  configurePoolMaxConnections(WORKER_POOL_MAX_CONNECTIONS)
  return WORKER_POOL_MAX_CONNECTIONS
}

export const sleep = (millis: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, millis))

/** What went wrong, counted by kind. Only closed classes, never a message with content. */
export type ErrorCounts = {
  lockTimeouts: number
  statementTimeouts: number
  deadlocks: number
  other: number
}

function errorCode(error: unknown): string | undefined {
  for (let current: unknown = error, depth = 0; depth < 6; depth += 1) {
    if (typeof current !== 'object' || current === null) return undefined
    const { code, cause } = current as { code?: unknown; cause?: unknown }
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code
    current = cause
  }
  return undefined
}

/** A logger that counts the failures the load test must report, and prints nothing. */
export function createFailureCounter() {
  const counts: ErrorCounts = {
    lockTimeouts: 0,
    statementTimeouts: 0,
    deadlocks: 0,
    other: 0,
  }
  const kinds = new Map<string, number>()
  const note = (fields: unknown, message: unknown) => {
    const error = (fields as { err?: unknown } | undefined)?.err
    if (error === undefined) {
      // A warning without an error is not a failure, but a run should say it happened.
      const label = `warning ${typeof message === 'string' ? message : ''}`.trim()
      kinds.set(label, (kinds.get(label) ?? 0) + 1)
      return
    }
    const code = errorCode(error)
    if (code === '55P03') counts.lockTimeouts += 1
    else if (code === '57014') counts.statementTimeouts += 1
    else if (code === '40P01') counts.deadlocks += 1
    else counts.other += 1
    const reason = error instanceof Error ? error.message.slice(0, 160) : ''
    const label =
      `${code ?? 'error'} ${typeof message === 'string' ? message : ''} ${reason}`.trim()
    kinds.set(label, (kinds.get(label) ?? 0) + 1)
  }
  const logger: LoggerPort = {
    info: () => {},
    debug: () => {},
    warn: ((fields: unknown, message?: unknown) =>
      note(fields, message)) as LoggerPort['warn'],
    error: ((fields: unknown, message?: unknown) =>
      note(fields, message)) as LoggerPort['error'],
    child: () => logger,
  }
  return { logger, counts, kinds, note }
}

const SETTLEMENT_COST_MICROS = 42

type AnalysisResultAnswer = Extract<AnalysisResult, { status: 'success' }>['result']

/** The gateway's own success answer: the v3 fixture's, with no Urgent reason so no alert is raised. */
const ANALYSIS_ANSWER = Object.freeze({
  ...VALID_V3_ANSWER,
  answer: { ...VALID_V3_ANSWER.answer, urgent: null },
}) as AnalysisResultAnswer

export type FakeInferenceStats = Readonly<{
  calls: number
  /** Time the provider calls took in all, for the mean number in flight. */
  latencyMillis: number
  inFlight: number
  peakInFlight: number
  refused: number
}>

/**
 * The provider, as the analysis use case sees it. See the file header for what
 * it does and does not stand for.
 */
export function createFakeInference(
  dependencies: Readonly<{
    db: Database
    budget: AiBudgetControl
    sampleLatencyMillis: () => number
  }>,
): AiInferencePort & { stats: () => FakeInferenceStats } {
  const state = { calls: 0, latencyMillis: 0, inFlight: 0, peakInFlight: 0, refused: 0 }
  return {
    stats: () => ({ ...state }),
    generateReply: async () => {
      throw new Error('the capacity load test drafts no replies')
    },
    analyzeReview: async (request): Promise<AnalysisResult> => {
      state.calls += 1
      state.inFlight += 1
      state.peakInFlight = Math.max(state.peakInFlight, state.inFlight)
      try {
        const admitted = await dependencies.db.transaction((tx) =>
          dependencies.budget.admitAiOperation(tx, {
            organizationId: request.organizationId,
            propertyId: request.propertyId,
            operationKey: request.operationId,
            routeKey: 'review-analysis',
            operationProfileVersion: request.binding.operationProfileVersion,
            providerPayloadBytes: 1_024,
          }),
        )
        if (!admitted.ok) {
          state.refused += 1
          return {
            route: 'review-analysis' as const,
            status: 'error' as const,
            code: 'provider_unavailable' as const,
            retryAfterEpochMillis: null,
          }
        }
        const latency = dependencies.sampleLatencyMillis()
        state.latencyMillis += latency
        await sleep(latency)
        await dependencies.db.transaction((tx) =>
          dependencies.budget.settleAiOperation(
            tx,
            request.operationId,
            SETTLEMENT_COST_MICROS,
          ),
        )
        return {
          route: 'review-analysis' as const,
          status: 'success' as const,
          result: ANALYSIS_ANSWER,
          settlementReceipt: {
            version: 'ai-settlement-receipt-v1' as const,
            operationId: request.operationId,
            permitId: request.permitId,
            attemptNumber: request.attemptNumber,
            disposition: 'success' as const,
            reportedDisposition: 'success' as const,
            providerRetryable: false,
            usageKnown: true,
            inputTokens: 3_800,
            cachedInputTokens: 0,
            outputTokens: 300,
            reasoningTokens: 0,
            costMicros: SETTLEMENT_COST_MICROS,
            settledAtEpochMillis: Date.now(),
            settlementState: 'settled' as const,
          },
        }
      } finally {
        state.inFlight -= 1
      }
    },
  }
}

/** Counts per outcome, summed over every firing of the drain. */
export type DrainTotals = {
  firings: number
  claimed: number
  completed: number
  rescheduled: number
  waitingForLane: number
  failed: number
  denied: number
  stopped: number
}

/** How many entries one Property was handed to the drain, by the policy question it was asked. */
export type ClaimsByProperty = ReadonlyMap<string, number>

export type LoadRig = Awaited<ReturnType<typeof createLoadRig>>

/** Admission state the previous run left, under the namespace the AI context's adapter uses. */
async function clearAdmissionKeys(redis: Redis): Promise<void> {
  const keys = await redis.keys('ai-admission:*')
  if (keys.length > 0) await redis.del(...keys)
}

export async function createLoadRig(
  options: Readonly<{
    latencySeed: number
    /** The platform policy question the drain asks of every entry it claims. */
    authorizeScope?: AuthorizeReviewAnalysisScope
  }>,
) {
  const db = getDb()
  const lease = await acquireRedisTestLease()
  if (!lease.available || lease.redis === undefined) {
    throw new Error('the capacity load test needs a local Redis (REDIS_URL)')
  }
  const redis = lease.redis
  await clearAdmissionKeys(redis)

  const failures = createFailureCounter()
  const budget = createAiBudgetControl({ idGen: randomUUID, now: () => new Date() })
  const inference = createFakeInference({
    db,
    budget,
    sampleLatencyMillis: createLatencySampler({ seed: options.latencySeed }),
  })
  const reviewRepository = createReviewRepository(
    db,
    () => new Date(),
    failures.logger,
    replyScopeEffects,
  )
  const unusedByTheDrain = (name: string) => () => {
    throw new Error(`the capacity load test does not use ${name}`)
  }
  const outboxRepo = createOutboxRepository(db)
  const ai = buildAiContext({
    db,
    replyEffects: replyScopeEffects,
    outboxRepo,
    redis,
    reviewSources: createAiReviewSource(reviewRepository),
    propertyAccess: unusedByTheDrain('property access'),
    propertyReplyLanguages: {
      readDefaultReplyLanguage: unusedByTheDrain('reply languages'),
    },
    replyBrandProfiles: {
      isCurrentAiReplyBrandProfile: async () => true,
    } as unknown as PortalAiReplyBrandProfilePublicApi,
    replyVoices: unusedByTheDrain('reply voices') as never,
    inference,
    subjectHmac: createAiSubjectHmacAdapter(`ai-subject-hmac-v1:${'ab'.repeat(32)}`),
    authorizeReviewAnalysisScope: async () => true,
    logger: failures.logger,
    idGen: randomUUID,
    nowEpochMillis: () => Date.now(),
  })

  const handlers = new Map<string, ConsumerHandler>()
  const registry = createConsumerRegistry()
  ai.worker.registerOutboxConsumers(registry)
  for (const registration of registry.listFor(BACKFILL_EVENT_TYPE)) {
    handlers.set(registration.consumerName, registration.handler)
  }
  const analyzeConsumer = handlers.get(AI_REVIEW_ANALYSIS_CONSUMER)
  if (analyzeConsumer === undefined)
    throw new Error('the analysis consumer is not registered')
  const deliver: ConsumerHandler = analyzeConsumer

  const claims = new Map<string, number>()
  const authorizeScope: AuthorizeReviewAnalysisScope = async (organization, property) => {
    claims.set(property, (claims.get(property) ?? 0) + 1)
    return (await options.authorizeScope?.(organization, property)) ?? true
  }
  const totals: DrainTotals = {
    firings: 0,
    claimed: 0,
    completed: 0,
    rescheduled: 0,
    waitingForLane: 0,
    failed: 0,
    denied: 0,
    stopped: 0,
  }
  let closing = false
  const timers: NodeJS.Timeout[] = []
  const running = new Set<Promise<unknown>>()
  const track = <T>(work: Promise<T>): Promise<T> => {
    running.add(work)
    void work.then(
      () => running.delete(work),
      () => running.delete(work),
    )
    return work
  }

  /** The drain job, fired every 5 s; a firing that meets a running pump returns at once. */
  function startDrain(): void {
    const fire = () => {
      if (closing) return
      void track(
        ai.worker.drainReviewAnalysisBacklog
          .drain({ authorizeScope, isClosing: () => closing })
          .then((outcome) => {
            totals.firings += 1
            totals.claimed += outcome.claimed
            totals.completed += outcome.completed
            totals.rescheduled += outcome.rescheduled
            totals.waitingForLane += outcome.waitingForLane
            totals.failed += outcome.failed
            totals.denied += outcome.denied
            totals.stopped += outcome.stopped
          })
          .catch((error: unknown) =>
            failures.note({ err: error }, 'drain firing failed'),
          ),
      )
    }
    fire()
    timers.push(setInterval(fire, DRAIN_FIRING_MILLIS))
  }

  /** The enrollment sweep job, every 60 s; the drain's own top-ups advance Properties in between. */
  function startSweep(): void {
    const fire = () => {
      if (closing) return
      void track(
        ai.worker.advanceReviewAnalysisEnrollments
          .sweep()
          .catch((error: unknown) => failures.note({ err: error }, 'sweep failed')),
      )
    }
    fire()
    timers.push(setInterval(fire, SWEEP_FIRING_MILLIS))
  }

  /**
   * Delivers pinned history to the consumer that queues it, at the domain-events
   * queue's concurrency. Each event is delivered once: the consumer's receipt
   * is the record, as in production.
   */
  function startRelay(): void {
    let polling = false
    const poll = async () => {
      if (closing || polling) return
      polling = true
      try {
        for (;;) {
          const pending = await db.execute<{ id: string; organization_id: string }>(sql`
            SELECT event.id, event.organization_id
            FROM outbox_events AS event
            WHERE event.event_type = ${BACKFILL_EVENT_TYPE}
              AND event.organization_id LIKE 'ai-load-%'
              AND NOT EXISTS (
                SELECT 1 FROM event_consumer_receipts AS receipt
                WHERE receipt.event_id = event.id
                  AND receipt.consumer_name = ${AI_REVIEW_ANALYSIS_CONSUMER}
              )
            ORDER BY event.created_at
            LIMIT 200
          `)
          if (pending.rows.length === 0 || closing) return
          let next = 0
          let delivered = 0
          const worker = async () => {
            while (next < pending.rows.length && !closing) {
              const row = pending.rows[next]
              next += 1
              if (row === undefined) return
              try {
                const event = await outboxRepo.delivery.readEvent(
                  row.organization_id,
                  row.id,
                )
                if (event) await deliver(buildConsumerEvent(event))
                delivered += 1
              } catch (error) {
                failures.note({ err: error }, 'event delivery failed')
              }
            }
          }
          await Promise.all(
            Array.from({ length: DOMAIN_EVENTS_QUEUE_CONCURRENCY }, () => worker()),
          )
          // A page that delivered nothing would be read again at once: wait for the next poll.
          if (delivered === 0) return
        }
      } finally {
        polling = false
      }
    }
    timers.push(setInterval(() => void track(poll()), RELAY_POLL_MILLIS))
  }

  return {
    ai,
    db,
    failures,
    inference,
    totals,
    claims: claims as ClaimsByProperty,
    startDrain,
    startSweep,
    startRelay,
    /** Every Property's enrollment advanced once now, as the delivery of its enabling does. */
    async openEnrollments(
      scopes: ReadonlyArray<Readonly<{ organizationId: string; propertyId: string }>>,
    ): Promise<void> {
      let next = 0
      const worker = async () => {
        while (next < scopes.length) {
          const scope = scopes[next]
          next += 1
          if (scope === undefined) return
          try {
            await ai.worker.advanceReviewAnalysisEnrollments.advanceProperty({
              organizationId: scope.organizationId as never,
              propertyId: scope.propertyId as never,
            })
          } catch (error) {
            failures.note({ err: error }, 'enrollment advance failed')
          }
        }
      }
      await Promise.all(Array.from({ length: 5 }, () => worker()))
    },
    poolWaiting: () => getPool().waitingCount,
    /** Stops every timer, lets what is running finish, and releases Redis. */
    async close(): Promise<void> {
      closing = true
      for (const timer of timers) clearInterval(timer)
      while (running.size > 0) await Promise.allSettled([...running])
      await clearAdmissionKeys(redis)
      lease.release()
    },
  }
}
