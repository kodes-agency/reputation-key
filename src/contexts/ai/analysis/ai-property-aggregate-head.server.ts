// The aggregate head of one Property profile generation: its lock, the
// watermark it inherits, and the count of sequences it has settled.
//
// The settlement ledger (`ai_property_aggregate_settlements`) is deliberately
// independent of the profile version, so an epoch's idempotency survives a
// profile rollover. Coverage is read from the head's own
// `settled_analysis_count` instead, because the daily aggregates it summarises
// are profile-scoped: a freshly rolled generation has no rows behind it and
// must report incomplete until it is rebuilt.
//
// What a result costs here is kept constant. The ledger of an epoch grows with
// every review the Property ever settles, so nothing on the per-result path may
// read it as a whole: an existing head is returned by one locked read, and its
// counter moves by one. Only a head whose counter is still 0 is brought to the
// ledger, once, while the ledger is still small.

import { and, count, eq, exists, ne, sql } from 'drizzle-orm'
import {
  aiPropertyAggregateHeads,
  aiPropertyAggregateSettlements,
} from '#/shared/db/schema'
import type {
  AggregateHead,
  AggregateIdentityInput,
  AggregateTransaction,
} from './ai-property-aggregate-contributions.server'

export function safeSequence(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0
    ? parsed
    : null
}

type InheritedWatermarkRow = Readonly<{
  terminalAnalysisSequence: number | string
}>

/**
 * The highest terminal sequence any head of the epoch holds, 0 when there is no
 * head yet. A head of a new profile generation starts from it, so the
 * generation watermark never moves backwards across a profile rollover.
 */
async function readInheritedWatermark(
  tx: Pick<AggregateTransaction, 'execute'>,
  input: Readonly<{
    organizationId: string
    propertyId: string
    sourceEpoch: number
    reviewAnalysisEpoch: number
  }>,
): Promise<number> {
  const watermark = await tx.execute<InheritedWatermarkRow>(sql`
    SELECT COALESCE(max(head.terminal_analysis_sequence), 0)::float8
             AS "terminalAnalysisSequence"
    FROM ai_property_aggregate_heads AS head
    WHERE head.organization_id = ${input.organizationId}
      AND head.property_id = ${input.propertyId}::uuid
      AND head.source_epoch = ${input.sourceEpoch}
      AND head.review_analysis_epoch = ${input.reviewAnalysisEpoch}
  `)
  const terminalAnalysisSequence = safeSequence(
    watermark.rows[0]?.terminalAnalysisSequence,
  )
  if (terminalAnalysisSequence === null) {
    throw new Error('Property aggregate progress is invalid')
  }
  return terminalAnalysisSequence
}

function headKey(input: AggregateIdentityInput) {
  return and(
    eq(aiPropertyAggregateHeads.organizationId, input.organizationId),
    eq(aiPropertyAggregateHeads.propertyId, input.propertyId),
    eq(aiPropertyAggregateHeads.sourceEpoch, input.sourceEpoch),
    eq(aiPropertyAggregateHeads.reviewAnalysisEpoch, input.reviewAnalysisEpoch),
    eq(aiPropertyAggregateHeads.propertyProfileVersion, input.propertyProfileVersion),
  )
}

/**
 * The locked head of one profile generation, created when it is not there yet.
 * Every caller holds the Property fence and the Property advisory lock, so no
 * other writer creates the head between the read and the insert, and the
 * `ON CONFLICT DO NOTHING` is only a safety net.
 *
 * An existing head, which is every call after the first of a generation, costs
 * one `SELECT ... FOR UPDATE`.
 */
export async function lockAggregateHead(
  tx: AggregateTransaction,
  input: AggregateIdentityInput,
): Promise<AggregateHead> {
  const existing = await selectLockedHead(tx, input)
  if (existing) return existing
  // The terminal sequence is generation identity and is inherited as a
  // max-watermark. `settledAnalysisCount` is deliberately NOT inherited: the
  // ledger spans profile versions, but the daily aggregates and contributions
  // this head summarises do not, so a new profile generation genuinely has zero
  // coverage until it is rebuilt. Inheriting the count reported a rolled
  // profile complete over an empty window.
  const terminalAnalysisSequence = await readInheritedWatermark(tx, input)
  await tx
    .insert(aiPropertyAggregateHeads)
    .values({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      sourceEpoch: input.sourceEpoch,
      reviewAnalysisEpoch: input.reviewAnalysisEpoch,
      propertyProfileVersion: input.propertyProfileVersion,
      aggregateRevision: 0,
      terminalAnalysisSequence,
      settledAnalysisCount: 0,
      updatedAt: new Date(),
    })
    .onConflictDoNothing()
  const head = await selectLockedHead(tx, input)
  if (!head) throw new Error('Property aggregate head is missing')
  return head
}

async function selectLockedHead(
  tx: AggregateTransaction,
  input: AggregateIdentityInput,
): Promise<AggregateHead | undefined> {
  const [head] = await tx
    .select()
    .from(aiPropertyAggregateHeads)
    .where(headKey(input))
    .limit(1)
    .for('update')
  return head
}

/**
 * The head's `settled_analysis_count` once the settlement just written to the
 * ledger is counted. Called after that ledger row exists, in its transaction,
 * with the head as `lockAggregateHead` returned it, so `head` is current.
 *
 * A counter above 0 only ever moves by one: every first-time ledger row is
 * counted exactly once, in the transaction that writes it, so a head that holds
 * every ledger row of its epoch stays equal to the ledger, and a rolled
 * generation keeps counting only its own settlements. This is a SQL increment,
 * not a number computed here, so it never overwrites an absolute recount (the
 * profile rebuild's, under the same lock).
 *
 * A counter of 0 is unproven: the head was just created, or has not counted
 * anything yet. Then the head is the only head of its epoch and holds every
 * ledger row, so its count is exactly the ledger's, and that is what it is set
 * to; with a sibling head, a rolled profile generation, the ledger spans
 * generations and cannot say which rows belong to this one, so the head counts
 * only its own settlement and a rolled generation is not reported complete over
 * an empty window. The ledger is read only in this case, once per head
 * generation, while it is still small.
 *
 * A head whose counter is above 0 but short of the ledger (a stale sequence
 * settled before the head counted it) is not repaired here; that is the
 * operator statement of docs/operations/runbooks.md §22.
 */
function settledCountAfterSettlement(
  tx: AggregateTransaction,
  input: AggregateIdentityInput,
  head: AggregateHead,
) {
  if (head.settledAnalysisCount > 0) {
    return sql`${aiPropertyAggregateHeads.settledAnalysisCount} + 1`
  }
  const siblingHeads = tx
    .select({ sibling: sql`1` })
    .from(aiPropertyAggregateHeads)
    .where(
      and(
        eq(aiPropertyAggregateHeads.organizationId, input.organizationId),
        eq(aiPropertyAggregateHeads.propertyId, input.propertyId),
        eq(aiPropertyAggregateHeads.sourceEpoch, input.sourceEpoch),
        eq(aiPropertyAggregateHeads.reviewAnalysisEpoch, input.reviewAnalysisEpoch),
        ne(aiPropertyAggregateHeads.propertyProfileVersion, input.propertyProfileVersion),
      ),
    )
  const epochLedger = tx
    .select({ settled: count() })
    .from(aiPropertyAggregateSettlements)
    .where(
      and(
        eq(aiPropertyAggregateSettlements.organizationId, input.organizationId),
        eq(aiPropertyAggregateSettlements.propertyId, input.propertyId),
        eq(aiPropertyAggregateSettlements.sourceEpoch, input.sourceEpoch),
        eq(aiPropertyAggregateSettlements.reviewAnalysisEpoch, input.reviewAnalysisEpoch),
      ),
    )
  return sql`CASE
    WHEN ${exists(siblingHeads)}
    THEN ${aiPropertyAggregateHeads.settledAnalysisCount} + 1
    ELSE ${epochLedger}
  END`
}

/**
 * Counts one sequence the ledger settled but that changes nothing in the
 * aggregate. The ledger row and the head's `settled_analysis_count` have to move
 * together, because coverage compares the count with the sequences the Property
 * allocated: a settled sequence the head never counts is awaited for good, and
 * every Trend of the Property is held back with it. No revision is bumped, for
 * no day changed.
 */
export async function countSettledSequence(
  tx: AggregateTransaction,
  input: AggregateIdentityInput,
  countedAt: Date,
): Promise<void> {
  const head = await lockAggregateHead(tx, input)
  await tx
    .update(aiPropertyAggregateHeads)
    .set({
      settledAnalysisCount: settledCountAfterSettlement(tx, input, head),
      updatedAt: countedAt,
    })
    .where(headKey(input))
}

export async function commitAggregateHead(
  tx: AggregateTransaction,
  input: AggregateIdentityInput,
  head: AggregateHead,
  aggregateRevision: number,
  appliedAt: Date,
): Promise<void> {
  const [updatedHead] = await tx
    .update(aiPropertyAggregateHeads)
    .set({
      aggregateRevision,
      terminalAnalysisSequence: sql`GREATEST(
        ${aiPropertyAggregateHeads.terminalAnalysisSequence},
        ${input.analysisSequence}
      )`,
      // Reached only for a NEW settlement: both callers return early on
      // `replayed` and `stale`, so this counts each settled sequence once for
      // this profile generation.
      settledAnalysisCount: settledCountAfterSettlement(tx, input, head),
      updatedAt: appliedAt,
    })
    .where(
      and(
        headKey(input),
        eq(aiPropertyAggregateHeads.aggregateRevision, head.aggregateRevision),
      ),
    )
    .returning({ aggregateRevision: aiPropertyAggregateHeads.aggregateRevision })
  if (updatedHead?.aggregateRevision !== aggregateRevision) {
    throw new Error('Property aggregate head update failed')
  }
}
