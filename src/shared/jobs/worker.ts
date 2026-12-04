// BullMQ worker factory — creates workers with catalogue-derived retry and logging.
// Per architecture: "Default retry policy: exponential backoff, max 3 attempts."
//
// BQC-3.6: retry behavior comes from JOB OPTIONS (queue defaults + explicit
// per-job jobEnqueueOptions), never from a worker-level backoffStrategy — a
// custom strategy would override the job-level backoff (with jitter) that the
// event/job family catalogue declares. Terminal jobs are staged in the
// dead-letter quarantine queue before leaving the active set and become
// redrivable only after BullMQ confirms the failed transition. A schedule
// firing is the exception: it is never dead-lettered (failure-quarantine.ts).

import { Worker, type Job, type Queue } from 'bullmq'
import { getEnv } from '#/shared/config/env'
import { getLogger } from '#/shared/observability/logger'
import { captureObservabilityException } from '#/shared/observability/telemetry'
import { generateRequestId, runWithContext } from '#/shared/observability/request-context'
import {
  confirmQuarantineFailure,
  isTerminalFailedEvent,
  quarantineFinalAttemptJob,
} from './failure-quarantine'
import { PrerequisiteNotReadyError } from '#/shared/outbox/prerequisite-not-ready'
import { isGateDeniedResult } from './gate-denial'
import { catalogueJobSlowAfterMs, catalogueJobTimeoutMs } from './job-policy'
import type { JobHandler } from './registry'
import { Redis } from 'ioredis'
import { getJobRedisUrl } from './redis-topology'
import type { JobRuntimeObservationSink } from './runtime-observations'
import { executionKindOf } from './schedule-firing'
import { isWorkItemJob } from './work-items.server'
import {
  JOB_OPERATIONAL_QUEUE_CONCURRENCY,
  JOB_OPERATIONAL_QUEUE_RATE_LIMIT,
  type JobQueueRateLimit,
} from './operational-catalogue'

export type { Job }
export type { JobHandler }

/**
 * BullMQ lock/stall ordering — REQUIRED INVARIANT.
 *
 * A domain claim lease (the longest today is the Google-import item claim,
 * `GOOGLE_IMPORT_ITEM_CLAIM_LEASE_MS` = 60s) MUST be strictly shorter than
 * `JOB_LOCK_DURATION_MS`:
 *
 *   longest domain claim lease (60s) < JOB_LOCK_DURATION_MS (90s)
 *                                    <= JOB_STALLED_INTERVAL_MS (90s)
 *
 * Why: a job is stalled once its lock expires, and BullMQ permits exactly one
 * stalled recovery (maxStalledCount default 1). With the library defaults
 * (30s/30s) a killed worker's job is re-dispatched while the 60s claim lease
 * is STILL VALID, so the re-run cannot claim the row — it burns the single
 * permitted recovery and the row stays 'processing' until its effect
 * deadline. Pinning the lock above the lease means the first stalled recovery
 * always finds an expired lease and can take the claim under a fresh fence.
 *
 * The lock is auto-renewed every JOB_LOCK_DURATION_MS/2 while the process
 * lives, so a legitimately long job is never falsely stalled; expiry means
 * the process died or blocked its event loop.
 */
export const JOB_LOCK_DURATION_MS = 90_000
export const JOB_STALLED_INTERVAL_MS = 90_000

/** A completed run slower than this is logged at warn; faster ones at debug. */
export const SLOW_JOB_THRESHOLD_MS = 30_000

/**
 * The duration above which a completed run of this job is slow. A job whose
 * normal run is long on purpose names its own threshold in the catalogue (the
 * backlog drain pumps for two minutes and then waits for its analyses). Another
 * job whose catalogue timeout is above the default threshold is slow only past
 * half of that timeout; every other job keeps the default.
 */
function slowJobThresholdMs(jobName: string): number {
  const slowAfterMs = catalogueJobSlowAfterMs(jobName)
  if (slowAfterMs !== undefined) return slowAfterMs
  const timeoutMs = catalogueJobTimeoutMs(jobName)
  return timeoutMs !== undefined && timeoutMs > SLOW_JOB_THRESHOLD_MS
    ? timeoutMs / 2
    : SLOW_JOB_THRESHOLD_MS
}

/**
 * Pool clients a Google-import item job holds at once: `runClaimedEffect`
 * holds a `FOR UPDATE` transaction on the item row while the nested Property
 * effect opens its own transaction, so it waits for its second client while
 * holding the first. Other default jobs read more in parallel but hold no lock
 * while they wait (src/worker/pool-budget.ts).
 */
export const WORST_CASE_POOL_CLIENTS_PER_JOB = 2

/**
 * Default-queue concurrency. The worker's pool is sized from every queue's
 * concurrency (src/worker/pool-budget.ts, pinned by its test), so these slots
 * never hold every client. Letting them do so is a deterministic deadlock:
 * every slot sits inside `runClaimedEffect` holding a client, every nested
 * acquisition then waits out `connectionTimeoutMillis`, and the items are
 * reported as spurious `temporarily_unavailable`.
 */
export const DEFAULT_QUEUE_CONCURRENCY = JOB_OPERATIONAL_QUEUE_CONCURRENCY.default

/** Background queue concurrency — single-client maintenance sweeps. */
export const BACKGROUND_QUEUE_CONCURRENCY = JOB_OPERATIONAL_QUEUE_CONCURRENCY.background

/** Domain-event dispatch concurrency: the relay's fan-out to durable consumers. */
export const DOMAIN_EVENTS_QUEUE_CONCURRENCY =
  JOB_OPERATIONAL_QUEUE_CONCURRENCY['domain-events']

/**
 * The job-start limit a worker runs under: its queue's catalogue row, or the
 * default queue's for a queue the catalogue does not name.
 */
export function jobQueueRateLimit(queueName: string): JobQueueRateLimit | null {
  return Object.hasOwn(JOB_OPERATIONAL_QUEUE_RATE_LIMIT, queueName)
    ? JOB_OPERATIONAL_QUEUE_RATE_LIMIT[
        queueName as keyof typeof JOB_OPERATIONAL_QUEUE_RATE_LIMIT
      ]
    : JOB_OPERATIONAL_QUEUE_RATE_LIMIT.default
}

function isQuarantineRedrive(data: unknown): boolean {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false
  const metadata = (data as Record<string, unknown>).redriveMetadata
  return (
    typeof metadata === 'object' &&
    metadata !== null &&
    !Array.isArray(metadata) &&
    (metadata as Record<string, unknown>).redrivenFrom === 'quarantine'
  )
}

function reportsTerminalFailure(job: Job, error: unknown): boolean {
  // A single failed queue delivery is recoverable through the ledger.
  // Its handler marks poison work and exhausted ledger budgets unrecoverable.
  return (
    !isWorkItemJob(job) || (error instanceof Error && error.name === 'UnrecoverableError')
  )
}

/**
 * Create a BullMQ worker for the given queue name.
 * Uses a dedicated Redis connection with maxRetriesPerRequest=null
 * (required by BullMQ for blocking BRPOPLPUSH operations).
 * Throws if queue Redis is not configured. Production requires
 * QUEUE_REDIS_URL; development/test may fall back to REDIS_URL.
 *
 * @param concurrency  Max jobs processed in parallel (BullMQ default: 1).
 *                     Set higher for latency-sensitive queues so a single
 *                     long-running job doesn't block everything behind it.
 * @param quarantineQueue  BQC-3.6 dead-letter queue. When provided, a job
 *                     whose attempt budget is spent is copied here (content-
 *                     safe envelope) instead of only sitting in BullMQ's
 *                     failed set under the removeOnFail cap.
 */
export function createJobWorker<T>(
  name: string,
  handler: JobHandler<T>,
  concurrency?: number,
  quarantineQueue?: Queue,
  runtimeObservations?: JobRuntimeObservationSink,
  clock: () => Date = () => new Date(),
): Worker<T> {
  const env = getEnv()
  const redisUrl = getJobRedisUrl(env)
  if (!redisUrl) throw new Error(`[WORKER] ${name} worker requires a job Redis URL`)

  const logger = getLogger()
  const rateLimit = jobQueueRateLimit(name)

  // BullMQ Worker requires maxRetriesPerRequest=null for blocking connections.
  // Cannot share the caching Redis client which uses maxRetriesPerRequest=3.
  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  })

  // Await the terminal-attempt dead-letter write while this process retains
  // the BullMQ lock. The staged copy remains non-redrivable until the `failed`
  // event (or proof-based operator reconciliation).
  const handlerWithQuarantineBarrier = async (job: Job<T>) => {
    const jobId = job.id ?? generateRequestId()
    return runWithContext(
      jobId,
      async () => {
        try {
          return await handler(job)
        } catch (err) {
          if (quarantineQueue && reportsTerminalFailure(job, err)) {
            try {
              const outcome = await quarantineFinalAttemptJob(quarantineQueue, job, err)
              if (outcome.quarantined) {
                logger.error(
                  { queue: name, jobName: job.name },
                  'terminal job failure — staged quarantine candidate',
                )
              } else if (outcome.skipped === 'schedule_firing') {
                logger.warn(
                  { queue: name, jobName: job.name },
                  'terminal schedule firing failure — not dead-lettered, the next firing repeats the pass',
                )
              }
            } catch (quarantineErr: unknown) {
              // The original failure still proceeds; report the independent
              // dead-letter transport failure without changing job semantics.
              logger.error(
                { err: quarantineErr, queue: name, jobName: job.name },
                'failed to quarantine exhausted job',
              )
            }
          }
          throw err
        }
      },
      { causationId: jobId },
    )
  }

  const worker = new Worker<T>(name, handlerWithQuarantineBarrier, {
    connection,
    concurrency,
    // Ordering invariant documented on the constants above: the domain claim
    // lease must expire before BullMQ hands the job to a stalled recovery.
    lockDuration: JOB_LOCK_DURATION_MS,
    stalledInterval: JOB_STALLED_INTERVAL_MS,
    ...(rateLimit === null ? {} : { limiter: { ...rateLimit } }),
  })

  // EventEmitter's `error` event throws when it has no listener. BullMQ also
  // re-emits dedicated and blocking Redis connection errors here, so this is
  // the single structured, centrally redacted path for runtime queue faults.
  worker.on('error', (err: Error) => {
    logger.error({ component: 'bullmq-worker', queue: name, err }, 'BullMQ worker error')
    captureObservabilityException(err, { source: 'bullmq-worker', queue: name })
  })

  const recordRuntime = (jobName: string | undefined, operation: Promise<void>): void => {
    void operation.catch((err: unknown) => {
      logger.error(
        { err, queue: name, jobName },
        'failed to persist job runtime observation',
      )
    })
  }

  worker.on('active', (job: Job<T>) => {
    if (!runtimeObservations) return
    recordRuntime(
      job.name,
      runtimeObservations.recordStarted({
        queue: name,
        jobName: job.name,
        jobId: job.id ?? 'unknown',
        at: clock(),
      }),
    )
  })

  worker.on('completed', (job: Job<T>, result: unknown) => {
    // A terminal gate denial completes the BullMQ job so it never retries, but
    // nothing ran: record it as a denial so freshness never counts it. The gate
    // already logged the denial with its reason.
    if (isGateDeniedResult(result)) {
      if (runtimeObservations) {
        recordRuntime(
          job.name,
          runtimeObservations.recordDenied({
            queue: name,
            jobName: job.name,
            jobId: job.id ?? 'unknown',
            at: clock(),
            executionKind: result.executionKind,
          }),
        )
      }
      return
    }
    const durationMs =
      job.processedOn !== undefined && job.finishedOn !== undefined
        ? job.finishedOn - job.processedOn
        : undefined
    if (durationMs !== undefined && durationMs > slowJobThresholdMs(job.name)) {
      logger.warn({ queue: name, jobName: job.name, durationMs }, 'job completed slowly')
    } else {
      logger.debug({ queue: name, jobName: job.name }, 'job completed')
    }
    if (runtimeObservations) {
      recordRuntime(
        job.name,
        runtimeObservations.recordSucceeded({
          queue: name,
          jobName: job.name,
          jobId: job.id ?? 'unknown',
          at: clock(),
          repair: isQuarantineRedrive(job.data),
        }),
      )
    }
  })

  worker.on('failed', (job: Job<T> | undefined, err: Error) => {
    // An expected ordering wait retries on its own; it is not a failure unless
    // BullMQ has spent the job's last attempt on it.
    const terminal = job
      ? reportsTerminalFailure(job, err) && isTerminalFailedEvent(job, err)
      : false
    if (err instanceof PrerequisiteNotReadyError && !terminal) {
      logger.info(
        { queue: name, jobName: job?.name, attemptsMade: job?.attemptsMade },
        'job waiting for a prerequisite — retrying',
      )
      return
    }
    logger.error(
      {
        queue: name,
        jobName: job?.name,
        attemptsMade: job?.attemptsMade,
        err,
      },
      'job failed',
    )
    if (job && terminal) {
      captureObservabilityException(err, {
        source: 'bullmq-job',
        queue: name,
        jobName: job.name,
      })
      if (runtimeObservations) {
        recordRuntime(
          job.name,
          runtimeObservations.recordTerminalFailure({
            queue: name,
            jobName: job.name,
            jobId: job.id ?? 'unknown',
            at: clock(),
            executionKind: executionKindOf(job),
          }),
        )
      }
    }
    // The payload copy was staged while this job was still active. Confirm it
    // only after BullMQ has completed moveToFailed; redrive refuses a
    // provisional copy if this confirmation never lands.
    if (quarantineQueue && job && terminal) {
      void confirmQuarantineFailure(quarantineQueue, job).catch(
        (confirmationErr: unknown) => {
          logger.error(
            { err: confirmationErr, queue: name, jobName: job.name },
            'failed to confirm terminal quarantine candidate',
          )
        },
      )
    }
  })

  worker.on('stalled', (jobId: string) => {
    if (!runtimeObservations) return
    recordRuntime(
      undefined,
      runtimeObservations.recordStalled({ queue: name, jobId, at: clock() }),
    )
  })

  return worker
}
