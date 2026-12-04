// The capacity load test for Review Analysis of imported history (ADR 0058, the
// import capacity design of 2026-12-04). Not part of CI: `pnpm test:load` runs it,
// against its own scratch PostgreSQL and Redis, in real time.
//
//   (a) one Property with 10,000 reviews analysed at once
//   (b) 100 Properties x 750 reviews in one Organization, and another
//       Organization's live review meanwhile
//   (c) the hand-out's cost with 500,000 entries queued
//   (d) an Organization whose AI policy refuses it does not slow the others
//
// Sizes are the accepted targets at LOAD_SCALE=1; see capacity-load-scale.test-fixtures.ts.
// See docs/standards.md 8.2 for how to run it and what the numbers mean.

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getDb } from '#/shared/db'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { REVIEW_ANALYSIS_STAGE_AGE_DAYS } from '../domain/review-analysis-stages'
import { getEnv } from '#/shared/config/env'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_BACKGROUND_ANALYSES_PER_MINUTE,
} from '../domain/admission-lanes'
import { createAiReviewAnalysisBacklogAdapter } from './backlog-store.server'
import { AI_BACKLOG_DRAIN_CONCURRENCY, AI_BACKLOG_CLAIM_LEASE_MILLIS } from './contracts'
import { AI_BACKLOG_REFILL_BATCH } from './drain-backlog.server'
import { readLoadScale, scaledCount } from './capacity-load-scale.test-fixtures'
import {
  analyzeLoadTables,
  clearLoadData,
  createOrganizations,
  createProperties,
  enableReviewAnalysis,
  loadOrganizationId,
  openExecutionControls,
  queueEnrollments,
  seedReviews,
  type LoadScope,
} from './capacity-seed.test-fixtures'
import {
  countPublishedAfter,
  countSettled,
  countSettledPublishedAfter,
  countStoredAnalyses,
  peakInAMinute,
  readSettlementTimes,
  settledOrStalled,
  settledPerMinuteSeries,
  sustainedPerMinute,
  waitUntil,
} from './capacity-measure.test-fixtures'
import {
  configureWorkerPool,
  createLoadRig,
  sleep,
  type LoadRig,
} from './capacity-rig.test-fixtures'
import {
  printResults,
  quantile,
  verdict,
  type ResultRow,
} from './capacity-report.test-fixtures'

const SCALE = readLoadScale(process.env)
const MINUTE = 60_000
const LATENCY_SEED = 20_261_204
/** The share of an imported history that is under a year old (stage 1); a typical Google Property's. */
const RECENT_SHARE = 0.18
/** A run that settles less than half its capacity is stopped rather than waited on. */
const STALL_GRACE_MINUTES = 5
/** A run whose settled count has not moved for this long is stuck, and is ended. */
const STALL_MINUTES = 3
/** A steady window shorter than this is mostly ramp and tail: its rate is reported, not judged. */
const MIN_JUDGED_WINDOW_MINUTES = 3

// The pool is sized as the worker sizes its own, before anything uses it.
const POOL_CONNECTIONS = configureWorkerPool()

let lease: TestLease | undefined
let restoreControls: (() => Promise<void>) | undefined

beforeAll(async () => {
  lease = await acquireTestLease(getEnv().DATABASE_URL, 2)
  await clearLoadData(getDb())
  restoreControls = (await openExecutionControls(getDb())).restore
})

afterEach(async () => {
  await clearLoadData(getDb())
})

afterAll(async () => {
  try {
    await restoreControls?.()
  } finally {
    await lease?.release()
  }
})

const DAY = 24 * 60 * MINUTE
const wholeSecondNow = () => Math.floor(Date.now() / 1_000) * 1_000

/** How long a run may take if it sustains half the background rate, plus the grace. */
const timeoutFor = (analyses: number) =>
  Math.ceil(analyses / (AI_BACKGROUND_ANALYSES_PER_MINUTE * 0.5) + STALL_GRACE_MINUTES) *
  MINUTE

/** The failure counts and drain totals every scenario prints and asserts on. */
function rigRows(rig: LoadRig, pending: number, elapsedMillis: number): ResultRow[] {
  const { counts } = rig.failures
  const stats = rig.inference.stats()
  return [
    {
      measure: 'lock timeouts (55P03)',
      value: counts.lockTimeouts,
      target: '0',
      verdict: verdict(counts.lockTimeouts === 0),
    },
    {
      measure: 'statement timeouts',
      value: counts.statementTimeouts,
      target: '0',
      verdict: verdict(counts.statementTimeouts === 0),
    },
    {
      measure: 'deadlocks',
      value: counts.deadlocks,
      target: '0',
      verdict: verdict(counts.deadlocks === 0),
    },
    {
      measure: 'other errors',
      value: counts.other,
      target: '0',
      verdict: verdict(counts.other === 0),
    },
    { measure: 'drain firings', value: rig.totals.firings, verdict: 'info' },
    { measure: 'entries claimed', value: rig.totals.claimed, verdict: 'info' },
    {
      measure: 'rescheduled / waiting for lane',
      value: `${rig.totals.rescheduled} / ${rig.totals.waitingForLane}`,
      verdict: 'info',
    },
    {
      measure: 'failed / denied / stopped',
      value: `${rig.totals.failed} / ${rig.totals.denied} / ${rig.totals.stopped}`,
      verdict: 'info',
    },
    {
      measure: 'provider calls (peak / mean in flight)',
      value: `${stats.calls} (${stats.peakInFlight} / ${(stats.latencyMillis / Math.max(1, elapsedMillis)).toFixed(1)})`,
      verdict: 'info',
    },
    { measure: 'still unsettled at the end', value: pending, verdict: 'info' },
    {
      measure: `pool (${POOL_CONNECTIONS} clients) waiting at the end`,
      value: rig.poolWaiting(),
      verdict: 'info',
    },
  ]
}

function describeErrors(rig: LoadRig): string {
  return [...rig.failures.kinds].map(([kind, count]) => `${count} x ${kind}`).join('; ')
}

describe.sequential('capacity: Review Analysis of imported history', () => {
  describe('(a) one Property, 10,000 reviews', () => {
    it(
      'settles at the background rate through the enrollment feed, without a lock timeout',
      async () => {
        const db = getDb()
        const reviews = scaledCount(10_000, SCALE, 100)
        const organization = loadOrganizationId('single-property')
        await createOrganizations(db, [organization])
        const [property] = await createProperties(db, {
          organizationId: organization,
          count: 1,
        })
        const scope: LoadScope = {
          organizationId: organization,
          propertyId: property as string,
        }
        await seedReviews(db, {
          organizationId: organization,
          propertyIds: [scope.propertyId],
          reviewsPerProperty: reviews,
          recentShare: RECENT_SHARE,
          anchorEpochMillis: wholeSecondNow(),
          provenance: 'readable',
        })
        const lineages = await enableReviewAnalysis(db, [scope])
        await analyzeLoadTables()

        const rig = await createLoadRig({ latencySeed: LATENCY_SEED })
        const progress = settledOrStalled(
          () => countSettled(db, [organization]),
          reviews,
          STALL_MINUTES * MINUTE,
        )
        const startedAt = Date.now()
        try {
          await queueEnrollments(db, [scope], lineages)
          rig.startRelay()
          rig.startDrain()
          rig.startSweep()
          await rig.openEnrollments([scope])
          await waitUntil(() => progress.done(), {
            timeoutMillis: timeoutFor(reviews),
            pollMillis: 5_000,
          })
        } finally {
          await rig.close()
        }
        const settled = progress.latest()
        const elapsedMinutes = (Date.now() - startedAt) / MINUTE
        const times = await readSettlementTimes(db, [organization])
        const sustained = sustainedPerMinute(times)
        const threshold = Math.min(500, 0.85 * AI_BACKGROUND_ANALYSES_PER_MINUTE)
        // A smoke run is over before the ramp is: it reports a rate it does not judge.
        const judged = sustained.windowMinutes >= MIN_JUDGED_WINDOW_MINUTES
        const rows: ResultRow[] = [
          { measure: 'reviews of the Property', value: reviews, verdict: 'info' },
          {
            measure: 'settled',
            value: settled,
            target: `= ${reviews}`,
            verdict: verdict(settled === reviews),
          },
          { measure: 'run time (min)', value: elapsedMinutes, verdict: 'info' },
          {
            measure: 'sustained settled / min',
            value: sustained.perMinute,
            target: `>= ${threshold}`,
            verdict: judged ? verdict(sustained.perMinute >= threshold) : 'info',
          },
          {
            measure: 'steady window (min)',
            value: sustained.windowMinutes,
            target: `>= ${MIN_JUDGED_WINDOW_MINUTES} to judge`,
            verdict: 'info',
          },
          {
            measure: 'settled in each minute',
            value: settledPerMinuteSeries(times).join(' '),
            verdict: 'info',
          },
          {
            measure: 'busiest minute',
            value: peakInAMinute(times),
            target: `<= ${Math.floor(0.9 * AI_BACKGROUND_ANALYSES_PER_MINUTE)} (property cap)`,
            verdict: 'info',
          },
          ...rigRows(rig, reviews - settled, Date.now() - startedAt),
        ]
        printResults('one property of 10,000', rows, SCALE)
        if (describeErrors(rig) !== '') console.log(`errors: ${describeErrors(rig)}`)

        expect(settled).toBe(reviews)
        if (judged) expect(sustained.perMinute).toBeGreaterThanOrEqual(threshold)
        expect(rig.failures.counts).toEqual({
          lockTimeouts: 0,
          statementTimeouts: 0,
          deadlocks: 0,
          other: 0,
        })
      },
      timeoutFor(scaledCount(10_000, SCALE, 100)) + 10 * MINUTE,
    )
  })

  describe('(b) 100 Properties x 750 reviews in one Organization', () => {
    const PROPERTIES = 100
    const LIVE_SAMPLES = 5
    const LIVE_INTERVAL_MILLIS = 30_000
    const LIVE_BUDGET_MILLIS = 30_000
    /** The rate the capacity plan aims for; the figures below say what its history would take. */
    const PLANNED_PER_MINUTE = 700

    it(
      'finishes the newest stage first at the organization rate, and a live review in another stays prompt',
      async () => {
        const db = getDb()
        const perProperty = scaledCount(750, SCALE, 10)
        const history = loadOrganizationId('history')
        const live = loadOrganizationId('live')
        await createOrganizations(db, [history, live])
        const properties = await createProperties(db, {
          organizationId: history,
          count: PROPERTIES,
        })
        const [liveProperty] = await createProperties(db, {
          organizationId: live,
          count: 1,
        })
        const anchor = wholeSecondNow()
        await seedReviews(db, {
          organizationId: history,
          propertyIds: properties,
          reviewsPerProperty: perProperty,
          recentShare: RECENT_SHARE,
          anchorEpochMillis: anchor,
          provenance: 'readable',
          queue: { origin: 'historical_onboarding' },
        })
        await seedReviews(db, {
          organizationId: live,
          propertyIds: [liveProperty as string],
          reviewsPerProperty: LIVE_SAMPLES,
          recentShare: 1,
          anchorEpochMillis: anchor,
          provenance: 'readable',
          sequenced: true,
        })
        await enableReviewAnalysis(db, [
          ...properties.map((id) => ({ organizationId: history, propertyId: id })),
          { organizationId: live, propertyId: liveProperty as string },
        ])
        await analyzeLoadTables()
        const stageOneSince = anchor - REVIEW_ANALYSIS_STAGE_AGE_DAYS.recent * DAY
        const total = PROPERTIES * perProperty
        const stageOne = await countPublishedAfter(db, history, stageOneSince)
        const liveReviews = (
          await db.execute<{ id: string; analysis_sequence: string }>(sql`
            SELECT id, analysis_sequence::text FROM reviews
            WHERE organization_id = ${live} ORDER BY analysis_sequence`)
        ).rows

        const rig = await createLoadRig({ latencySeed: LATENCY_SEED })
        const startedAt = Date.now()
        const liveSeconds: number[] = []
        const liveOutcomes: string[] = []
        let stopped = false
        const progress = settledOrStalled(
          () => countSettledPublishedAfter(db, history, stageOneSince),
          stageOne,
          STALL_MINUTES * MINUTE,
        )
        try {
          rig.startDrain()
          const sampler = (async () => {
            for (const review of liveReviews) {
              await sleep(LIVE_INTERVAL_MILLIS)
              if (stopped) return
              const arrivedAt = Date.now()
              await createAiReviewAnalysisBacklogAdapter(db).enqueue({
                eventEnvelopeId: randomUUID(),
                organizationId: organizationId(live),
                propertyId: propertyId(liveProperty as string),
                reviewId: reviewId(review.id),
                sourceEpoch: 0,
                sourceRevision: 1,
                analysisSequence: Number(review.analysis_sequence),
                origin: 'deferred_live',
                nowEpochMillis: arrivedAt,
              })
              const result = await rig.ai.worker.drainReviewAnalysisBacklog.drainReview({
                organizationId: organizationId(live),
                propertyId: propertyId(liveProperty as string),
                reviewId: reviewId(review.id),
              })
              liveSeconds.push((Date.now() - arrivedAt) / 1_000)
              liveOutcomes.push(result.status)
            }
          })()
          await waitUntil(() => progress.done(), {
            timeoutMillis: timeoutFor(stageOne),
            pollMillis: 5_000,
          })
          // Let the samples that have started finish, and start no more.
          stopped = true
          await sampler
        } finally {
          stopped = true
          await rig.close()
        }
        const settledStageOne = progress.latest()
        const elapsedMillis = Date.now() - startedAt
        const times = await readSettlementTimes(db, [history])
        const sustained = sustainedPerMinute(times)
        const organizationRate = Math.floor(0.9 * AI_BACKGROUND_ANALYSES_PER_MINUTE)
        const stored = await countStoredAnalyses(db, [history, live])
        const settledAll = await countSettled(db, [history, live])
        const rate = sustained.perMinute > 0 ? sustained.perMinute : organizationRate
        const hours = (analyses: number, perMinute: number) => analyses / perMinute / 60
        const liveMax = Math.max(0, ...liveSeconds)
        const rows: ResultRow[] = [
          {
            measure: 'reviews (stage 1 of them)',
            value: `${total} (${stageOne})`,
            verdict: 'info',
          },
          {
            measure: 'stage 1 settled',
            value: settledStageOne,
            target: `= ${stageOne}`,
            verdict: verdict(settledStageOne === stageOne),
          },
          {
            measure: 'time to finish stage 1 (min)',
            value: elapsedMillis / MINUTE,
            verdict: 'info',
          },
          {
            measure: 'sustained settled / min',
            value: sustained.perMinute,
            target: `Organization cap ${organizationRate}`,
            verdict: 'info',
          },
          {
            measure: 'steady window (min)',
            value: sustained.windowMinutes,
            verdict: 'info',
          },
          {
            measure: 'settled in each minute',
            value: settledPerMinuteSeries(times).join(' '),
            verdict: 'info',
          },
          {
            measure: 'whole history at the measured rate (h)',
            value: hours(total, rate),
            verdict: 'info',
          },
          {
            measure: `whole history at ${PLANNED_PER_MINUTE} / min (h)`,
            value: hours(total, PLANNED_PER_MINUTE),
            verdict: 'info',
          },
          {
            measure: 'live review samples (completed)',
            value: `${liveSeconds.length} (${liveOutcomes.filter((outcome) => outcome === 'completed').length})`,
            target: `= ${LIVE_SAMPLES}`,
            verdict: 'info',
          },
          {
            measure: 'live review latency max (s)',
            value: liveMax,
            target: `<= ${LIVE_BUDGET_MILLIS / 1_000}`,
            verdict: verdict(liveMax * 1_000 <= LIVE_BUDGET_MILLIS),
          },
          {
            measure: 'analyses stored / settlements',
            value: `${stored} / ${settledAll}`,
            target: 'equal',
            verdict: verdict(stored === settledAll),
          },
          ...rigRows(rig, stageOne - settledStageOne, elapsedMillis),
        ]
        printResults('100 properties x 750 and a live review', rows, SCALE)
        if (describeErrors(rig) !== '') console.log(`errors: ${describeErrors(rig)}`)

        expect(settledStageOne).toBe(stageOne)
        expect(liveOutcomes).toEqual(liveSeconds.map(() => 'completed'))
        expect(liveSeconds.length).toBeGreaterThanOrEqual(Math.min(LIVE_SAMPLES, 1))
        expect(liveMax * 1_000).toBeLessThanOrEqual(LIVE_BUDGET_MILLIS)
        expect(stored).toBe(settledAll)
        expect(rig.failures.counts).toEqual({
          lockTimeouts: 0,
          statementTimeouts: 0,
          deadlocks: 0,
          other: 0,
        })
      },
      timeoutFor(scaledCount(750, SCALE, 10) * 100 * 0.18) + 10 * MINUTE,
    )
  })

  describe('(d) an Organization whose policy refuses it', () => {
    const OTHER_ORGANIZATIONS = 4
    const PROPERTIES_PER_ORGANIZATION = 25
    const REFUSED_PROPERTIES = 100
    /** What the refused Organization may cost the others, in the time they take. */
    const SLOWDOWN_LIMIT = 1.1

    type Run = Readonly<{
      settled: number
      minutes: number
      perMinute: number
      windowMinutes: number
      refusedClaims: ReadonlyArray<number>
      counts: LoadRig['failures']['counts']
    }>

    /** The other Organizations' queue worked to the end, with or without the refused one beside it. */
    async function work(withRefused: boolean): Promise<Run> {
      const db = getDb()
      await clearLoadData(db)
      const perProperty = scaledCount(100, SCALE, 5)
      const anchor = wholeSecondNow()
      const others = Array.from({ length: OTHER_ORGANIZATIONS }, (_, index) =>
        loadOrganizationId(`others-${index}`),
      )
      const refused = loadOrganizationId('refused')
      await createOrganizations(db, withRefused ? [...others, refused] : others)
      const scopes: LoadScope[] = []
      for (const organization of others) {
        const properties = await createProperties(db, {
          organizationId: organization,
          count: PROPERTIES_PER_ORGANIZATION,
        })
        await seedReviews(db, {
          organizationId: organization,
          propertyIds: properties,
          reviewsPerProperty: perProperty,
          recentShare: RECENT_SHARE,
          anchorEpochMillis: anchor,
          provenance: 'readable',
          queue: { origin: 'historical_onboarding' },
        })
        scopes.push(
          ...properties.map((id) => ({ organizationId: organization, propertyId: id })),
        )
      }
      await enableReviewAnalysis(db, scopes)
      let refusedProperties: string[] = []
      if (withRefused) {
        refusedProperties = await createProperties(db, {
          organizationId: refused,
          count: REFUSED_PROPERTIES,
        })
        // Placeholder entries: policy turns them away before anything reads them.
        await seedReviews(db, {
          organizationId: refused,
          propertyIds: refusedProperties,
          reviewsPerProperty: scaledCount(500, SCALE, 10),
          recentShare: RECENT_SHARE,
          anchorEpochMillis: anchor,
          provenance: 'placeholder',
          queue: { origin: 'backfill' },
        })
      }
      await analyzeLoadTables()
      const expected = OTHER_ORGANIZATIONS * PROPERTIES_PER_ORGANIZATION * perProperty

      const rig = await createLoadRig({
        latencySeed: LATENCY_SEED,
        authorizeScope: async (organization) => organization !== refused,
      })
      const progress = settledOrStalled(
        () => countSettled(db, others),
        expected,
        STALL_MINUTES * MINUTE,
      )
      const startedAt = Date.now()
      try {
        rig.startDrain()
        await waitUntil(() => progress.done(), {
          timeoutMillis: timeoutFor(expected),
          pollMillis: 5_000,
        })
      } finally {
        await rig.close()
      }
      const settled = progress.latest()
      const minutes = (Date.now() - startedAt) / MINUTE
      const sustained = sustainedPerMinute(await readSettlementTimes(db, others))
      printRun(withRefused, rig, expected, settled, minutes, sustained.perMinute)
      return {
        settled,
        minutes,
        perMinute: sustained.perMinute,
        windowMinutes: sustained.windowMinutes,
        refusedClaims: refusedProperties.map((id) => rig.claims.get(id) ?? 0),
        counts: rig.failures.counts,
      }
    }

    function printRun(
      withRefused: boolean,
      rig: LoadRig,
      expected: number,
      settled: number,
      minutes: number,
      perMinute: number,
    ): void {
      printResults(
        withRefused ? 'refused organization beside others' : 'others alone',
        [
          {
            measure: 'analyses of the other organizations',
            value: expected,
            verdict: 'info',
          },
          {
            measure: 'settled',
            value: settled,
            target: `= ${expected}`,
            verdict: verdict(settled === expected),
          },
          { measure: 'time to settle them (min)', value: minutes, verdict: 'info' },
          { measure: 'sustained settled / min', value: perMinute, verdict: 'info' },
          ...rigRows(rig, expected - settled, minutes * MINUTE),
        ],
        SCALE,
      )
    }

    it(
      'leaves the others within 10% and asks policy about a refused property once a minute',
      async () => {
        const control = await work(false)
        const withRefused = await work(true)
        const slowdown = withRefused.minutes / control.minutes
        const claims = withRefused.refusedClaims
        const mostClaims = Math.max(0, ...claims)
        const totalClaims = claims.reduce((sum, count) => sum + count, 0)
        // One claim of a property hands out at most its in-flight cap, and a refusal
        // keeps it out for the hold: so a property is claimed at most that many
        // times in each minute the run lasts, and the first.
        const perPropertyBound =
          AI_ADMISSION_IN_FLIGHT.property.background *
          (Math.ceil(withRefused.minutes) + 1)
        const judged = control.windowMinutes >= MIN_JUDGED_WINDOW_MINUTES
        printResults(
          'refused organization, compared',
          [
            {
              measure: 'others settled (alone / with refused)',
              value: `${control.settled} / ${withRefused.settled}`,
              verdict: 'info',
            },
            {
              measure: 'time (min) alone / with refused',
              value: `${control.minutes.toFixed(1)} / ${withRefused.minutes.toFixed(1)}`,
              verdict: 'info',
            },
            {
              measure: 'time with refused / alone',
              value: slowdown,
              target: `<= ${SLOWDOWN_LIMIT}`,
              verdict: judged ? verdict(slowdown <= SLOWDOWN_LIMIT) : 'info',
            },
            {
              measure: 'settled / min alone / with refused',
              value: `${control.perMinute.toFixed(1)} / ${withRefused.perMinute.toFixed(1)}`,
              verdict: 'info',
            },
            {
              measure: 'claims of refused properties (all)',
              value: totalClaims,
              verdict: 'info',
            },
            {
              measure: 'claims of the busiest refused property',
              value: mostClaims,
              target: `<= ${perPropertyBound}`,
              verdict: verdict(mostClaims <= perPropertyBound),
            },
          ],
          SCALE,
        )

        expect(control.settled).toBe(withRefused.settled)
        expect(mostClaims).toBeLessThanOrEqual(perPropertyBound)
        expect(withRefused.counts).toEqual({
          lockTimeouts: 0,
          statementTimeouts: 0,
          deadlocks: 0,
          other: 0,
        })
        if (judged) expect(slowdown).toBeLessThanOrEqual(SLOWDOWN_LIMIT)
      },
      2 * (timeoutFor(scaledCount(100, SCALE, 5) * 100) + 5 * MINUTE),
    )
  })

  describe('(c) hand-out cost', () => {
    const HANDOUT_P95_BUDGET_MILLIS = 20
    const ORGANIZATIONS = 10
    const PROPERTIES_PER_ORGANIZATION = 100
    const CALLS = 60

    it(
      'hands out within 20 ms at p95 with 500,000 entries queued',
      async () => {
        const db = getDb()
        const perProperty = scaledCount(500, SCALE, 10)
        const anchor = Math.floor(Date.now() / 1_000) * 1_000
        const organizations = Array.from({ length: ORGANIZATIONS }, (_, index) =>
          loadOrganizationId(`handout-${index}`),
        )
        await createOrganizations(db, organizations)
        let queued = 0
        for (const organization of organizations) {
          const properties = await createProperties(db, {
            organizationId: organization,
            count: PROPERTIES_PER_ORGANIZATION,
          })
          queued += await seedReviews(db, {
            organizationId: organization,
            propertyIds: properties,
            reviewsPerProperty: perProperty,
            recentShare: 0.18,
            anchorEpochMillis: anchor,
            provenance: 'placeholder',
            queue: { origin: 'backfill' },
          })
        }
        await analyzeLoadTables()

        const backlog = createAiReviewAnalysisBacklogAdapter(db)
        const series = async (limit: number) => {
          const durations: number[] = []
          const organizationsSeen = new Set<string>()
          let handedOut = 0
          for (let call = 0; call < CALLS; call += 1) {
            const startedAt = performance.now()
            const entries = await backlog.claimReady({
              nowEpochMillis: Date.now(),
              leaseMillis: AI_BACKLOG_CLAIM_LEASE_MILLIS,
              perProperty: AI_ADMISSION_IN_FLIGHT.property.background,
              limit,
              excludedOrganizationIds: [],
              excludedPropertyIds: [],
              turn: call,
            })
            durations.push(performance.now() - startedAt)
            handedOut += entries.length
            for (const entry of entries) organizationsSeen.add(entry.organizationId)
          }
          return { durations, handedOut, organizationsSeen: organizationsSeen.size }
        }
        // A claim for every free slot of a full pump, then the small batch it
        // normally refills; both are one heads read, one plan and one statement.
        const full = await series(AI_BACKLOG_DRAIN_CONCURRENCY)
        const batch = await series(AI_BACKLOG_REFILL_BATCH)

        const fullP95 = quantile(full.durations, 0.95)
        const batchP95 = quantile(batch.durations, 0.95)
        printResults(
          'hand-out cost',
          [
            { measure: 'entries queued', value: queued, verdict: 'info' },
            {
              measure: 'calls per series',
              value: CALLS,
              target: '>= 50',
              verdict: verdict(CALLS >= 50),
            },
            {
              measure: `claim of ${AI_BACKLOG_DRAIN_CONCURRENCY} p50 (ms)`,
              value: quantile(full.durations, 0.5),
              verdict: 'info',
            },
            {
              measure: `claim of ${AI_BACKLOG_DRAIN_CONCURRENCY} p95 (ms)`,
              value: fullP95,
              target: `<= ${HANDOUT_P95_BUDGET_MILLIS}`,
              verdict: verdict(fullP95 <= HANDOUT_P95_BUDGET_MILLIS),
            },
            {
              measure: `claim of ${AI_BACKLOG_DRAIN_CONCURRENCY} max (ms)`,
              value: Math.max(...full.durations),
              verdict: 'info',
            },
            {
              measure: `claim of ${AI_BACKLOG_REFILL_BATCH} p50 (ms)`,
              value: quantile(batch.durations, 0.5),
              verdict: 'info',
            },
            {
              measure: `claim of ${AI_BACKLOG_REFILL_BATCH} p95 (ms)`,
              value: batchP95,
              target: `<= ${HANDOUT_P95_BUDGET_MILLIS}`,
              verdict: verdict(batchP95 <= HANDOUT_P95_BUDGET_MILLIS),
            },
            {
              measure: `claim of ${AI_BACKLOG_REFILL_BATCH} max (ms)`,
              value: Math.max(...batch.durations),
              verdict: 'info',
            },
            {
              measure: 'organizations served',
              value: `${full.organizationsSeen} of ${ORGANIZATIONS}`,
              verdict: 'info',
            },
          ],
          SCALE,
        )

        expect(CALLS).toBeGreaterThanOrEqual(50)
        // The queue is far deeper than the calls take: every call fills its limit.
        expect(full.handedOut).toBe(CALLS * AI_BACKLOG_DRAIN_CONCURRENCY)
        expect(batch.handedOut).toBe(CALLS * AI_BACKLOG_REFILL_BATCH)
        expect(full.organizationsSeen).toBe(ORGANIZATIONS)
        expect(fullP95).toBeLessThanOrEqual(HANDOUT_P95_BUDGET_MILLIS)
        expect(batchP95).toBeLessThanOrEqual(HANDOUT_P95_BUDGET_MILLIS)
      },
      60 * MINUTE,
    )
  })
})
