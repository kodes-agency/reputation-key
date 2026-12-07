// The fairness rule of the bulk Reviews lane, against a real Redis with a clock
// that moves: once imports are under way, connections importing at once do not
// leave other organisations' head checks refused (in the first minutes after
// several imports start together, a few can be). A head check does not retry a refusal; it
// waits for its next look, so one refusal costs a whole look interval.
//
// The rule is sized for at most four connections importing at once
// (quota-coordinator.ts, BULK_CONNECTIONS_AT_ONCE). Nothing enforces that
// number, so the last test shows what more importers do instead of claiming
// otherwise.

import { describe, expect, it } from 'vitest'
import { useGoogleCoordinationRedis } from '#/shared/testing/google-coordination-redis'
import {
  GOOGLE_QUOTA_POLICIES,
  createGoogleCoordinationLookup,
} from './quota-coordinator'
import { reviewConnectionKey } from './quota-coordinator.test-fixtures'
import { GOOGLE_RETRY_MIN_MS } from './retry-floor'

const START_MS = 1_790_000_000_000
const STEP_MS = 100
const MINUTE_MS = 60_000
const IDLE_CONNECTIONS = 20
const BULK_POLICY = 'google-reviews-v1'

const testRedis = useGoogleCoordinationRedis()

/** When importers start (the gap between one and the next) and where head checks fall. */
type Arrangement = Readonly<{ staggerMs: number; offsetSeed: number }>

type Outcome = Readonly<{
  /** Calls the importers got through, per minute of the run. */
  importerAdmittedPerMinute: readonly number[]
  idleRefused: number
  idleAdmitted: number
  /** The bucket that refused each head check that was refused. */
  idleRefusedBy: readonly (string | undefined)[]
  /** The minute of the run (0-based) in which each refused head check fell. */
  idleRefusedMinutes: readonly number[]
}>

type BulkQuota = NonNullable<
  ReturnType<ReturnType<typeof createGoogleCoordinationLookup>['quotaForPolicy']>
>

/**
 * Where each idle connection's one head check a minute falls, in ms into the
 * minute. The seed shifts the whole pattern, so a result cannot depend on one
 * lucky arrangement of look times.
 */
const idleOffsets = (seed: number): readonly number[] =>
  Array.from(
    { length: IDLE_CONNECTIONS },
    (_, index) => Math.floor(((index * 2_917 + seed) % MINUTE_MS) / STEP_MS) * STEP_MS,
  )

/** An importer takes every token it can, as a queue worker retrying at the floor does. */
async function drainImporter(
  bulk: BulkQuota,
  importer: number,
  nowMs: number,
): Promise<number> {
  let admitted = 0
  for (;;) {
    const result = await bulk.acquire(reviewConnectionKey(importer), 1, nowMs + 5_000)
    if (!result.ok) return admitted
    admitted += 1
  }
}

/**
 * Importers take everything they can, then wait the retry floor (5 s) after a
 * refusal, as the import queue does; each idle connection makes one head check
 * a minute at its own offset. At a tie in time the importers go first, the
 * worse order for the head check.
 */
async function simulate(
  importers: number,
  minutes: number,
  { staggerMs, offsetSeed }: Arrangement,
): Promise<Outcome> {
  let nowMs = START_MS
  const coordination = createGoogleCoordinationLookup({
    redis: testRedis.create(),
    nowMs: () => nowMs,
    leaseId: () => 'lease-identifier-0001',
  })
  const bulk = coordination.quotaForPolicy(BULK_POLICY)
  if (!bulk) throw new Error('the bulk lane is not defined')

  const wakeAt = Array.from(
    { length: importers },
    (_, index) => START_MS + index * staggerMs,
  )
  const importerAdmittedPerMinute = Array.from({ length: minutes }, () => 0)
  const idleRefusedBy: (string | undefined)[] = []
  const idleRefusedMinutes: number[] = []
  const offsets = idleOffsets(offsetSeed)
  let idleAdmitted = 0

  for (let elapsed = 0; elapsed < minutes * MINUTE_MS; elapsed += STEP_MS) {
    nowMs = START_MS + elapsed
    const minute = Math.floor(elapsed / MINUTE_MS)
    for (let importer = 0; importer < importers; importer += 1) {
      if ((wakeAt[importer] ?? 0) > nowMs) continue
      importerAdmittedPerMinute[minute] =
        (importerAdmittedPerMinute[minute] ?? 0) +
        (await drainImporter(bulk, importer, nowMs))
      wakeAt[importer] = nowMs + GOOGLE_RETRY_MIN_MS
    }
    for (const [idle, offset] of offsets.entries()) {
      if (elapsed % MINUTE_MS !== offset) continue
      const result = await bulk.acquire(
        reviewConnectionKey(1_000 + idle),
        1,
        nowMs + 5_000,
      )
      if (result.ok) idleAdmitted += 1
      else {
        idleRefusedBy.push(result.refusedBucket)
        idleRefusedMinutes.push(minute)
      }
    }
  }
  return {
    importerAdmittedPerMinute,
    idleRefused: idleRefusedBy.length,
    idleAdmitted,
    idleRefusedBy,
    idleRefusedMinutes,
  }
}

/** The most the bulk project bucket can admit in one minute: its burst, then a minute of refill. */
const BULK_PROJECT = GOOGLE_QUOTA_POLICIES[BULK_POLICY].buckets.find(
  (entry) => entry.scope === 'project',
)
const BULK_PROJECT_WORST_MINUTE = BULK_PROJECT
  ? BULK_PROJECT.capacity + BULK_PROJECT.refillTokens
  : 0

/** The arrangement the eight-importer case runs under. */
const DEFAULT_ARRANGEMENT: Arrangement = { staggerMs: 1_250, offsetSeed: 411 }

/**
 * Importers start together, and each one's new 60-token connection bucket can
 * draw the 60-token project burst down before the project refill catches up.
 * Swept over many arrangements (stagger 0-4 s, many offsets) the head checks
 * refused for that reason all fell in the first three minutes; none fell later
 * in any run. So the fairness rule is stated in two parts: a small bound on
 * start-up refusals, and none once the importers are under way.
 */
const START_UP_MINUTES = 3
const RUN_MINUTES = 6
/** Of the 20 x 3 = 60 head checks in the start-up window, at most this many are refused in any one run. */
const MAX_START_UP_REFUSALS = 10
const ARRANGEMENTS: readonly Arrangement[] = [1_000, 1_250, 2_000].flatMap((staggerMs) =>
  [137, 411, 31_007].map((offsetSeed) => ({ staggerMs, offsetSeed })),
)

describe('the bulk Reviews lane under importers, with time moving', () => {
  it.each(ARRANGEMENTS)(
    'refuses no idle head check after the start-up minutes while four importers run, and few before (stagger $staggerMs ms, offset $offsetSeed)',
    async (arrangement) => {
      const outcome = await simulate(4, RUN_MINUTES, arrangement)

      expect(
        outcome.importerAdmittedPerMinute.every((n) => n <= BULK_PROJECT_WORST_MINUTE),
      ).toBe(true)
      expect(outcome.idleAdmitted + outcome.idleRefused).toBe(
        RUN_MINUTES * IDLE_CONNECTIONS,
      )
      // Once imports are under way every idle connection's head check gets through.
      expect(outcome.idleRefusedMinutes.filter((m) => m >= START_UP_MINUTES)).toEqual([])
      // While they start, a few are refused, always by the project bucket
      // (they wait for their next look).
      expect(outcome.idleRefused).toBeLessThanOrEqual(MAX_START_UP_REFUSALS)
      expect(outcome.idleRefusedBy.every((bucket) => bucket === 'project-minute')).toBe(
        true,
      )
      // The importers still got a real share once started: close to 60 a minute each.
      expect(
        outcome.importerAdmittedPerMinute
          .slice(START_UP_MINUTES)
          .every((n) => n >= 4 * 50),
      ).toBe(true)
    },
    60_000,
  )

  it('shows what more than four importers do: the bulk project bucket stays empty and head checks are refused', async () => {
    const outcome = await simulate(8, 3, DEFAULT_ARRANGEMENT)

    // Eight importers ask for 480 a minute, more than the 330 the bucket
    // refills, and are held to what the bucket can admit.
    expect(
      outcome.importerAdmittedPerMinute.every((n) => n <= BULK_PROJECT_WORST_MINUTE),
    ).toBe(true)
    expect(outcome.idleRefused).toBeGreaterThan(0)
    expect(outcome.idleRefusedBy.every((bucket) => bucket === 'project-minute')).toBe(
      true,
    )
  }, 60_000)
})
