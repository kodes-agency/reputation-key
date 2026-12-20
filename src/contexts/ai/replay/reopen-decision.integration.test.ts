// The retry decision Guest voice asks after its locked read, against PostgreSQL: one
// statement per Property, compared case by case with the rules it mirrors — the worker's
// reopen sweep above the authorization's start sequence, the first-enablement replay at
// or below it, and an enrollment's wait for the reviews it pinned. The Property and its
// cases come from reopen-decision.test-fixtures.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq, sql, type SQL } from 'drizzle-orm'
import { getEnv } from '#/shared/config/env'
import { getDb, type Database } from '#/shared/db'
import {
  aiReviewAnalysisBacklog,
  aiReviewAnalysisEnrollments,
  merchantAiEnablement,
  reviews,
} from '#/shared/db/schema'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { insertOutboxRow } from '#/shared/outbox/commit'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import {
  AI_INSIGHTS_READ_BUDGET_MS,
  withStatementTimeout,
} from '../analysis/ai-read-timeout.server'
import { aiReviewAnalysisBackfillRequested } from '../domain/events'
import { isReplayCandidate } from './enrollment-candidates.server'
import {
  ABOVE_START,
  CASE,
  candidateOf,
  clearDecisionScope,
  correlationIdOf,
  ENDED_STATES,
  enrollmentRow,
  envelopeIdOf,
  FENCE,
  LATER,
  NOW,
  ORGANIZATION_ID,
  PROPERTY_ID,
  REPLAYING_STATES,
  reviewIdOf,
  SCOPE,
  seedDecisionProperty,
  uuid,
  type DecisionProperty,
  type Seeded,
} from './reopen-decision.test-fixtures'
import {
  createAiReviewAnalysisReopenAdapter,
  decideReviewAnalysisRetries,
  enrollmentOwesAnalysis,
  listSpentReviewAnalyses,
  MAX_REVIEW_ANALYSIS_RETRY_CANDIDATES,
  type ReviewAnalysisRetryCandidate,
  type ReviewAnalysisRetryDecision,
} from './reopen-store.server'

type Decisions = Readonly<Record<number, ReviewAnalysisRetryDecision | undefined>>

const db: Database = getDb()

async function decide(
  seeded: readonly Seeded[],
  executor: Pick<Database, 'execute'> = db,
): Promise<Decisions> {
  const result = await decideReviewAnalysisRetries(executor, {
    ...SCOPE,
    candidates: seeded.map(candidateOf),
  })
  if (result.status !== 'decided') throw new Error(`expected decisions: ${result.status}`)
  return Object.fromEntries(
    seeded.map((review): [number, ReviewAnalysisRetryDecision | undefined] => [
      review.index,
      result.decisions.get(reviewIdOf(review.index)),
    ]),
  )
}

/** A rolled-back transaction for what must not stay: a sweep, events, a staged change. */
async function rolledBack(work: (inside: Database) => Promise<void>): Promise<void> {
  const held = await holdTransaction()
  try {
    await work(held.db)
  } finally {
    await held.rollBack()
  }
}

describe('Review Analysis retry decision (real PostgreSQL)', () => {
  let lease: TestLease
  let above: DecisionProperty['above']
  let below: DecisionProperty['below']
  let otherRevision: DecisionProperty['otherRevision']

  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL)
    const property = await seedDecisionProperty()
    above = property.above
    below = property.below
    otherRevision = property.otherRevision
  })

  afterAll(async () => {
    await clearDecisionScope()
    await lease?.release()
  })

  it('decides every code and attempt above the start sequence, in one statement', async () => {
    await expect(decide(above.cases)).resolves.toEqual(ABOVE_START)
  })

  it('owes exactly the give-ups the worker reopens, once a backlog entry stops delaying it', async () => {
    const decisions = await decide(above.retries)
    const seeded = new Map(
      [...above.cases, ...below].map((review) => [reviewIdOf(review.index), review]),
    )
    /** One worker sweep; the seeded reviews it has given a fresh sequence so far. */
    const sweep = async (inside: Database) => {
      await createAiReviewAnalysisReopenAdapter(inside).reopenAbandoned({
        limit: 1_000,
        occurredAt: LATER,
      })
      const rows = await inside
        .select({ id: reviews.id, analysisSequence: reviews.analysisSequence })
        .from(reviews)
        .where(eq(reviews.propertyId, PROPERTY_ID))
      return rows
        .flatMap((row) => {
          const review = seeded.get(row.id)
          return review !== undefined && row.analysisSequence !== review.analysisSequence
            ? [review.index]
            : []
        })
        .sort((left, right) => left - right)
    }

    let beforeBacklogDrained: readonly number[] = []
    let reopened: readonly number[] = []
    await rolledBack(async (inside) => {
      beforeBacklogDrained = await sweep(inside)
      await inside
        .delete(aiReviewAnalysisBacklog)
        .where(
          eq(
            aiReviewAnalysisBacklog.eventEnvelopeId,
            envelopeIdOf(CASE.delayedByBacklog),
          ),
        )
      reopened = await sweep(inside)
    })

    const owed = above.retries
      .map((review) => review.index)
      .filter((index) => decisions[index] === 'owed')
      .sort((left, right) => left - right)
    expect(reopened).toEqual(owed)
    expect(beforeBacklogDrained).toEqual(
      owed.filter((index) => index !== CASE.delayedByBacklog),
    )
    // Never the history at or below the start, whatever its operation gave up on.
    expect(reopened).not.toContain(CASE.earlierGrantFailure)
    expect(owed).toContain(CASE.delayedByBacklog)

    const spent = await listSpentReviewAnalyses(db, {
      propertyId: PROPERTY_ID,
      limit: 100,
    })
    expect(spent.map((review) => review.reviewId)).toEqual([reviewIdOf(CASE.spent)])
    expect(decisions[CASE.spent]).toBe('final')
  })

  it('agrees with an enrollment’s wait for each review it pinned above the start', async () => {
    await rolledBack(async (inside) => {
      await inside.transaction(async (tx) => {
        for (const review of above.cases) {
          await insertOutboxRow(
            tx,
            aiReviewAnalysisBackfillRequested({
              organizationId: organizationId(ORGANIZATION_ID),
              propertyId: propertyId(PROPERTY_ID),
              reviewId: reviewId(reviewIdOf(review.index)),
              sourceEpoch: 0,
              sourceRevision: review.sourceRevision,
              analysisSequence: review.analysisSequence,
              occurredAt: NOW,
              correlationId: correlationIdOf(review.index),
            }),
            { recordedAt: NOW },
          )
        }
      })
      const decisions = await decide(above.cases, inside)
      for (const review of above.cases) {
        const outstanding = await enrollmentOwesAnalysis(inside, {
          organizationId: ORGANIZATION_ID,
          propertyId: PROPERTY_ID,
          enrollmentId: correlationIdOf(review.index),
          fence: { sourceEpoch: 0, reviewAnalysisEpoch: 1 },
        })
        expect({
          review: review.index,
          owed: decisions[review.index] === 'owed',
        }).toEqual({
          review: review.index,
          owed: outstanding,
        })
      }
    })
  })

  it('owes at or below the start exactly what a replay still to come would pin', async () => {
    const expected = {
      [CASE.analysableAtStart]: 'owed',
      [CASE.withoutText]: 'final',
      [CASE.expired]: 'final',
      [CASE.earlierGrantFailure]: 'owed',
      [CASE.queuedAtStart]: 'owed',
      [CASE.unnumberedAtStart]: 'owed',
    }
    for (const state of REPLAYING_STATES) {
      await rolledBack(async (inside) => {
        await inside.insert(aiReviewAnalysisEnrollments).values(enrollmentRow(state))
        const decisions = await decide(below, inside)

        expect({ state, decisions }).toEqual({ state, decisions: expected })
        for (const review of below) {
          const eligible = await isReplayCandidate(inside, {
            scope: { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_ID },
            fence: FENCE,
            reviewId: reviewIdOf(review.index),
          })
          expect({
            review: review.index,
            owed: decisions[review.index] === 'owed',
          }).toEqual({
            review: review.index,
            owed: eligible,
          })
        }
      })
    }
  })

  it('proves nothing at or below the start once no replay is to come, but a queued identity', async () => {
    const expected = {
      [CASE.analysableAtStart]: 'unknown',
      [CASE.withoutText]: 'final',
      [CASE.expired]: 'final',
      [CASE.earlierGrantFailure]: 'unknown',
      [CASE.queuedAtStart]: 'owed',
      [CASE.unnumberedAtStart]: 'unknown',
    }

    await expect(decide(below)).resolves.toEqual(expected)
    for (const state of ENDED_STATES) {
      await rolledBack(async (inside) => {
        await inside.insert(aiReviewAnalysisEnrollments).values(enrollmentRow(state))
        const decisions = await decide(below, inside)

        expect({ state, decisions }).toEqual({ state, decisions: expected })
      })
    }
  })

  // The worker and the enrollment find a review's operation and result by sequence alone.
  // A settled identity must not read as owed, or as resulted, from another revision's rows,
  // and the sound cases beside them decide as before, by the worker's rule.
  it('owes nothing on another revision’s rows at the same sequence, but still owes its own open work', async () => {
    await expect(decide([...above.cases, ...otherRevision])).resolves.toEqual({
      ...ABOVE_START,
      [CASE.otherRevisionGaveUp]: 'unknown',
      [CASE.otherRevisionOpen]: 'unknown',
      [CASE.otherRevisionResult]: 'unknown',
      [CASE.ownOpenBesideOtherRevision]: 'owed',
    })
  })

  it('tells a review that moved on from one that proves nothing', async () => {
    const [first, second, third] = above.cases
    if (!first || !second || !third) throw new Error('the seed has no cases')
    const result = await decideReviewAnalysisRetries(db, {
      ...SCOPE,
      candidates: [
        { ...candidateOf(first), analysisSequence: first.analysisSequence - 1 },
        { ...candidateOf(second), sourceRevision: 2 },
        { ...candidateOf(third), analysisSequence: third.analysisSequence + 50 },
        { reviewId: uuid(1, 999), sourceRevision: 1, analysisSequence: 1 },
      ],
    })

    expect(result).toEqual({
      status: 'decided',
      decisions: new Map([
        [reviewIdOf(first.index), 'moved'],
        [reviewIdOf(second.index), 'unknown'],
        [reviewIdOf(third.index), 'unknown'],
        [uuid(1, 999), 'unknown'],
      ]),
    })
  })

  it('reports a changed scope rather than deciding under it', async () => {
    const candidates = above.cases.map(candidateOf)
    for (const other of [
      { sourceEpoch: 1 },
      { reviewAnalysisEpoch: 2 },
      { organizationId: 'another-organization' },
    ]) {
      await expect(
        decideReviewAnalysisRetries(db, { ...SCOPE, ...other, candidates }),
      ).resolves.toEqual({ status: 'scope_changed' })
    }

    // Switched off at the same epochs, or disabled: staged with guard triggers off.
    const changes: ReadonlyArray<Partial<typeof merchantAiEnablement.$inferInsert>> = [
      {
        capabilities: ['reply_drafting'],
        capabilityRuntimeProfileVersions: { reply_drafting: 'reply-drafting-runtime-v1' },
      },
      { state: 'disabled', capabilities: [], capabilityRuntimeProfileVersions: {} },
    ]
    for (const change of changes) {
      await rolledBack(async (inside) => {
        await inside.execute(sql`SET LOCAL session_replication_role = replica`)
        await inside
          .update(merchantAiEnablement)
          .set(change)
          .where(eq(merchantAiEnablement.propertyId, PROPERTY_ID))

        await expect(
          decideReviewAnalysisRetries(inside, { ...SCOPE, candidates }),
        ).resolves.toEqual({ status: 'scope_changed' })
      })
    }
  })

  it('refuses an invalid list before reading, and reads nothing for none', async () => {
    const unread = {
      execute: () => Promise.reject(new Error('an empty list must not be read')),
    } as unknown as Pick<Database, 'execute'>
    await expect(
      decideReviewAnalysisRetries(unread, { ...SCOPE, candidates: [] }),
    ).resolves.toEqual({ status: 'decided', decisions: new Map() })

    const [first] = above.cases
    if (!first) throw new Error('the seed has no cases')
    for (const candidates of [
      [candidateOf(first), { ...candidateOf(first), analysisSequence: 1 }],
      [{ ...candidateOf(first), reviewId: 'not-a-review' }],
      [{ ...candidateOf(first), analysisSequence: -1 }],
      Array.from({ length: MAX_REVIEW_ANALYSIS_RETRY_CANDIDATES + 1 }, (_, offset) => ({
        reviewId: uuid(9, offset + 1),
        sourceRevision: 1,
        analysisSequence: 1,
      })),
    ]) {
      await expect(
        decideReviewAnalysisRetries(unread, { ...SCOPE, candidates }),
      ).rejects.toThrow(TypeError)
    }
  })

  it('stops at the read budget when the decision cannot be read in time', async () => {
    const locker = await lease.pool.connect()
    try {
      await locker.query('BEGIN')
      await locker.query('LOCK TABLE ai_review_analysis_backlog IN ACCESS EXCLUSIVE MODE')

      await expect(
        withStatementTimeout(db, 200, (tx) =>
          decideReviewAnalysisRetries(tx, {
            ...SCOPE,
            candidates: above.cases.map(candidateOf),
          }),
        ),
      ).rejects.toMatchObject({ _tag: 'AiInsightsReadTimeout', budgetMs: 200 })
    } finally {
      await locker.query('ROLLBACK')
      locker.release()
    }
  })

  describe('its plan', () => {
    type PlanNode = Readonly<{
      'Node Type': string
      'Relation Name'?: string
      'Parallel Aware'?: boolean
      'Actual Loops': number
      Plans?: readonly PlanNode[]
    }>
    type ExplainedPlan = Readonly<{ Plan: PlanNode; 'Execution Time': number }>
    const nodesOf = (node: PlanNode): readonly PlanNode[] => [
      node,
      ...(node.Plans ?? []).flatMap(nodesOf),
    ]

    /** The decision's statement, as it would be sent for these candidates. */
    async function statementFor(
      candidates: readonly ReviewAnalysisRetryCandidate[],
    ): Promise<SQL> {
      let statement: SQL | undefined
      const capture = {
        execute: (query: SQL) => {
          statement = query
          return Promise.resolve({ rows: [] })
        },
      } as unknown as Pick<Database, 'execute'>
      await decideReviewAnalysisRetries(capture, { ...SCOPE, candidates })
      if (statement === undefined) throw new Error('the decision sent no statement')
      return statement
    }

    async function explain(size: number): Promise<ExplainedPlan> {
      const seeded = [...above.cases, ...below, ...otherRevision].map(candidateOf)
      const candidates = [
        ...seeded,
        ...Array.from({ length: size - seeded.length }, (_, offset) => ({
          reviewId: `74199999-0000-4000-8000-${String(offset + 1).padStart(12, '0')}`,
          sourceRevision: 1,
          analysisSequence: 1,
        })),
      ]
      const result = await db.execute(
        sql`EXPLAIN (ANALYZE, FORMAT JSON) ${await statementFor(candidates)}`,
      )
      const row = result.rows[0] as Readonly<Record<string, unknown>> | undefined
      const plans = row?.['QUERY PLAN'] as readonly ExplainedPlan[] | undefined
      const plan = plans?.[0]
      if (plan === undefined) throw new Error('the statement has no plan')
      return plan
    }

    it.each([60, MAX_REVIEW_ANALYSIS_RETRY_CANDIDATES])(
      'reads the Property’s operations once for %i candidates, within the read budget',
      async (size) => {
        const plan = await explain(size)
        const operations = nodesOf(plan.Plan).filter(
          (node) => node['Relation Name'] === 'ai_operations',
        )

        expect(operations.length).toBeGreaterThan(0)
        // A parallel scan runs once per worker; it is still one read of the table.
        expect(
          operations.filter(
            (node) => node['Parallel Aware'] !== true && node['Actual Loops'] !== 1,
          ),
        ).toEqual([])
        expect(plan['Execution Time']).toBeLessThan(AI_INSIGHTS_READ_BUDGET_MS)
      },
    )
  })
})
