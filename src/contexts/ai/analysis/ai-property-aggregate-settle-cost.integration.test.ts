// What one AI result costs the Property aggregate: the statements it issues
// and the head it leaves. The settlement ledger of an epoch grows with every
// review the Property settles, so a result must not read it as a whole once the
// head has counted something.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { getPool } from '#/shared/db/pool'
import { getDb } from '#/shared/db'
import {
  aiOperations,
  aiPropertyAggregateContributions,
  aiPropertyAggregateHeads,
  aiPropertyAggregateSettlements,
  aiReviewAnalyses,
  outboxEvents,
  reviews,
  reviewAiAnalysisHeads,
} from '#/shared/db/schema'
import {
  COMPLETED_AT,
  ORGANIZATION_ID,
  PROPERTY_ID,
  REVIEW_A_ID,
  REVIEW_B_ID,
  SOURCE_EPOCH,
  createReviewAnalysisStoreFixture,
} from './review-analysis-store.test-fixtures'
import type { AiOperationId } from '../domain/types'
import { createAiPropertyAggregateStoreAdapter } from './ai-property-aggregate-store.adapter.server'
import {
  commitAggregateHead,
  lockAggregateHead,
} from './ai-property-aggregate-head.server'
import type { AggregateIdentityInput } from './ai-property-aggregate-contributions.server'

const LEDGER_COUNT = /count\(\*\)[\s\S]*ai_property_aggregate_settlements/i

const identity = (propertyProfileVersion: number, analysisSequence = 0) =>
  ({
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    sourceEpoch: SOURCE_EPOCH,
    reviewAnalysisEpoch: 1,
    propertyProfileVersion,
    analysisSequence,
  }) satisfies AggregateIdentityInput

/** A database whose every statement is recorded, in the order it was sent. */
function createRecordingDatabase() {
  const statements: string[] = []
  const db = drizzle(getPool(), {
    logger: {
      logQuery(query: string) {
        statements.push(query)
      },
    },
  })
  return { db, statements }
}

describe.sequential(
  'the cost of one AI result on the Property aggregate (real PostgreSQL)',
  () => {
    const plainDb = getDb()
    const fixture = createReviewAnalysisStoreFixture(plainDb)
    const recording = createRecordingDatabase()
    const aggregates = createAiPropertyAggregateStoreAdapter(recording.db)

    beforeAll(fixture.install)
    beforeEach(async () => {
      await fixture.resetBetweenTests()
      await plainDb
        .delete(aiPropertyAggregateContributions)
        .where(eq(aiPropertyAggregateContributions.propertyId, PROPERTY_ID))
      recording.statements.length = 0
    })
    afterEach(async () => {
      await plainDb
        .delete(aiReviewAnalyses)
        .where(eq(aiReviewAnalyses.propertyId, PROPERTY_ID))
      if (seededOperationIds.length > 0) {
        await plainDb
          .delete(aiOperations)
          .where(inArray(aiOperations.id, seededOperationIds.splice(0)))
      }
      await plainDb
        .update(reviews)
        .set({ analysisSequence: 2 })
        .where(eq(reviews.id, REVIEW_B_ID))
      await plainDb
        .update(reviewAiAnalysisHeads)
        .set({ headSequence: 2 })
        .where(eq(reviewAiAnalysisHeads.propertyId, PROPERTY_ID))
      await plainDb
        .delete(outboxEvents)
        .where(eq(outboxEvents.organizationId, ORGANIZATION_ID))
    })
    afterAll(fixture.remove)

    const seededOperationIds: AiOperationId[] = []

    const operationIdFor = (sequence: number) =>
      `75600000-0000-4000-8000-${String(sequence).padStart(12, '0')}` as AiOperationId

    const seedAnalysis = async (review: typeof REVIEW_A_ID, sequence: number) => {
      const operationId = operationIdFor(sequence)
      await fixture.cloneOperation({
        id: operationId,
        originEventId: `75700000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
        reviewId: review,
        analysisSequence: sequence,
        state: 'succeeded_pending_delivery',
      })
      seededOperationIds.push(operationId)
      await fixture.insertAnalyses([
        { reviewId: review, analysisSequence: sequence, operationId },
      ])
    }

    const setSequences = async (
      current: Readonly<{ review: typeof REVIEW_A_ID; sequence: number }>,
      headSequence: number,
    ) => {
      await plainDb
        .update(reviews)
        .set({ analysisSequence: current.sequence })
        .where(eq(reviews.id, current.review))
      await plainDb
        .update(reviewAiAnalysisHeads)
        .set({ headSequence })
        .where(eq(reviewAiAnalysisHeads.propertyId, PROPERTY_ID))
    }

    const apply = (review: typeof REVIEW_A_ID, analysisSequence: number) =>
      aggregates.applyReviewAnalysis({
        ...identity(1, analysisSequence),
        reviewId: review,
        sourceRevision: 1,
      })

    const readHead = async (propertyProfileVersion = 1) => {
      const [head] = await plainDb
        .select()
        .from(aiPropertyAggregateHeads)
        .where(
          and(
            eq(aiPropertyAggregateHeads.propertyId, PROPERTY_ID),
            eq(aiPropertyAggregateHeads.propertyProfileVersion, propertyProfileVersion),
          ),
        )
      return head
    }

    const seedUncountedSettlement = (review: typeof REVIEW_A_ID, sequence: number) =>
      plainDb.insert(aiPropertyAggregateSettlements).values({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_ID,
        reviewId: review,
        sourceEpoch: SOURCE_EPOCH,
        reviewAnalysisEpoch: 1,
        analysisSequence: sequence,
        settledAt: COMPLETED_AT,
      })

    describe('sequential results on one Property', () => {
      it('count the ledger for none after the first', async () => {
        await seedAnalysis(REVIEW_A_ID, 1)
        await seedAnalysis(REVIEW_B_ID, 2)
        await setSequences({ review: REVIEW_A_ID, sequence: 1 }, 2)
        await setSequences({ review: REVIEW_B_ID, sequence: 2 }, 2)

        await expect(apply(REVIEW_A_ID, 1)).resolves.toMatchObject({ status: 'applied' })
        recording.statements.length = 0

        await expect(apply(REVIEW_B_ID, 2)).resolves.toMatchObject({ status: 'applied' })

        expect(recording.statements.length).toBeGreaterThan(0)
        expect(recording.statements.filter((sql) => LEDGER_COUNT.test(sql))).toEqual([])
        expect((await readHead())?.settledAnalysisCount).toBe(2)
      })

      it('read it no more for a stale sequence than for an applied one', async () => {
        await seedAnalysis(REVIEW_A_ID, 1)
        await seedAnalysis(REVIEW_A_ID, 2)
        await setSequences({ review: REVIEW_A_ID, sequence: 2 }, 2)
        await apply(REVIEW_A_ID, 2)
        recording.statements.length = 0

        await expect(apply(REVIEW_A_ID, 1)).resolves.toEqual({ status: 'stale' })

        expect(recording.statements.filter((sql) => LEDGER_COUNT.test(sql))).toEqual([])
        expect((await readHead())?.settledAnalysisCount).toBe(2)
      })
    })

    describe('lockAggregateHead', () => {
      it('is one locked read when the head exists, and leaves it untouched', async () => {
        await recording.db.transaction((tx) => lockAggregateHead(tx, identity(1)))
        const before = await readHead()
        recording.statements.length = 0

        const head = await recording.db.transaction((tx) =>
          lockAggregateHead(tx, identity(1)),
        )

        const inside = recording.statements.filter(
          (sql) => !/^(begin|commit|rollback)$/i.test(sql.trim()),
        )
        expect(inside).toHaveLength(1)
        expect(inside[0]).toMatch(/^select\b[\s\S]*\bfor update\b/i)
        expect(head).toEqual(before)
      })

      it('opens a rolled generation at the epoch watermark with nothing counted', async () => {
        await recording.db.transaction(async (tx) => {
          const first = await lockAggregateHead(tx, identity(1))
          await commitAggregateHead(tx, identity(1, 7), first, 1, COMPLETED_AT)
        })

        const rolled = await recording.db.transaction((tx) =>
          lockAggregateHead(tx, identity(2)),
        )

        expect(rolled).toMatchObject({
          propertyProfileVersion: 2,
          terminalAnalysisSequence: 7,
          settledAnalysisCount: 0,
          aggregateRevision: 0,
        })
      })

      it('opens the first generation of an epoch at 0 and reads no ledger', async () => {
        await seedUncountedSettlement(REVIEW_A_ID, 1)
        recording.statements.length = 0

        const head = await recording.db.transaction((tx) =>
          lockAggregateHead(tx, identity(1)),
        )

        expect(head).toMatchObject({
          terminalAnalysisSequence: 0,
          settledAnalysisCount: 0,
        })
        expect(recording.statements.filter((sql) => LEDGER_COUNT.test(sql))).toEqual([])
      })
    })

    describe('a settlement counted by a head that already counts', () => {
      it('adds one, whatever the ledger holds, and does not bump the revision', async () => {
        await seedAnalysis(REVIEW_A_ID, 3)
        await setSequences({ review: REVIEW_A_ID, sequence: 3 }, 3)
        await apply(REVIEW_A_ID, 3)
        await seedUncountedSettlement(REVIEW_A_ID, 1)
        const before = await readHead()

        const stale = await aggregates.advanceWithoutAnalysis({
          ...identity(1, 2),
          reviewId: REVIEW_A_ID,
          dispositionCode: 'provider_deleted',
        })

        expect(stale).toEqual({ status: 'stale' })
        const after = await readHead()
        expect(after?.settledAnalysisCount).toBe((before?.settledAnalysisCount ?? 0) + 1)
        expect(after?.aggregateRevision).toBe(before?.aggregateRevision)
      })

      it('keeps the revision guard on the commit', async () => {
        await expect(
          recording.db.transaction(async (tx) => {
            const head = await lockAggregateHead(tx, identity(1))
            await commitAggregateHead(
              tx,
              identity(1, 1),
              { ...head, aggregateRevision: head.aggregateRevision + 5 },
              1,
              COMPLETED_AT,
            )
          }),
        ).rejects.toThrow('Property aggregate head update failed')
      })
    })
  },
)
