// Test-only: the draft save decision on PostgreSQL.
//
// What the reply workflow model test (reply-workflow.model.integration.test.ts)
// checks of a draft save beyond the reply's state, and the scripted steps it
// walks on purpose: the counters a save may move, and the same words, an
// unchanged reopen, a retried success, competing saves and a real edit through
// the real use case, store, triggers and AI binding. Every expected row and
// counter is written out here from the save rule
// (reputation/domain/reply-ai-text.ts, `compare_draft`) and the hand-written
// workflow, never read back from production first.

import { describe, expect, it } from 'vitest'
import type { Pool } from 'pg'
import type { Reply } from '../domain/review-types'
import { isReviewError } from '../domain/review-errors'
import type { OracleState } from '../domain/reply-workflow-oracle.test-fixtures'
import {
  WORKFLOW_ORG,
  WORKFLOW_REVIEW,
  type ReplyEvidence,
  type ReplyWorkflowHarness,
} from './reply-workflow-harness.test-fixtures'

const DECISION_TIMEOUT_MS = 60_000

/** What a draft save may move beside the reply row. */
export type DraftCounters = Readonly<{
  /** The parent Review's reply state revision. */
  reviewReplyStateRevision: number
  /** The Review's AI reply operations, by adoption disposition. */
  adopted: number
  invalidated: number
}>

async function readDraftCounters(pool: Pool): Promise<DraftCounters> {
  const review = await pool.query<{ revision: number }>(
    `SELECT reply_state_revision::int AS revision FROM reviews
      WHERE organization_id = $1 AND id = $2`,
    [WORKFLOW_ORG, WORKFLOW_REVIEW],
  )
  const operations = await pool.query<{ disposition: string; n: number }>(
    `SELECT reply_adoption_disposition AS disposition, count(*)::int AS n
       FROM ai_operations
      WHERE organization_id = $1 AND review_id = $2 AND command = 'reply'
      GROUP BY reply_adoption_disposition`,
    [WORKFLOW_ORG, WORKFLOW_REVIEW],
  )
  const count = (disposition: string): number =>
    operations.rows.find((row) => row.disposition === disposition)?.n ?? 0
  return {
    reviewReplyStateRevision: review.rows[0]?.revision ?? 0,
    adopted: count('adopted'),
    invalidated: count('invalidated'),
  }
}

export type DraftSaveObservation = Readonly<{
  /** The reply before the save, and the workflow's move for it. */
  state: OracleState
  next: OracleState
  before: ReplyEvidence
  after: ReplyEvidence
  countersBefore: DraftCounters
  countersAfter: DraftCounters
  /** The history so far, for the assertion messages. */
  trace: string
}>

/**
 * An accepted draft save moved the counters as the workflow's move says: the
 * same words on a draft change nothing at all; any other save advances the
 * reply and its Review once, and invalidates the adopted AI operation exactly
 * when it ends the adoption. Returns the coverage label of the decision it saw.
 */
function expectDraftSaveCounters(observed: DraftSaveObservation): string | null {
  const { state, next, before, after, countersBefore, countersAfter, trace } = observed
  if (state === null || next === null || before.reply === null) {
    expect(after.reply?.stateRevision, trace).toBe(1)
    return null
  }
  // The workflow answers a same-words save on a draft with the very state.
  const moved = next !== state
  if (!moved) expect(after, `a same-words save wrote${trace}`).toEqual(before)
  const endedAdoption = state.authorship === 'ai_assisted' && next.authorship === 'human'
  // Only an adoption still recorded as adopted can be invalidated: a lapsed
  // window, for one, has already invalidated it.
  const invalidates = endedAdoption && countersBefore.adopted > 0 ? 1 : 0
  expect(
    {
      replyStateRevision: after.reply?.stateRevision,
      reviewReplyStateRevision: countersAfter.reviewReplyStateRevision,
      adopted: countersAfter.adopted,
      invalidated: countersAfter.invalidated,
    },
    trace,
  ).toEqual({
    replyStateRevision: before.reply.stateRevision + (moved ? 1 : 0),
    reviewReplyStateRevision: countersBefore.reviewReplyStateRevision + (moved ? 1 : 0),
    adopted: countersBefore.adopted - invalidates,
    invalidated: countersBefore.invalidated + invalidates,
  })
  if (!moved) return 'draft save: same words changed nothing'
  return state.status === 'rejected' &&
    state.authorship === 'ai_assisted' &&
    !endedAdoption
    ? 'draft save: rejected AI text reopened unchanged'
    : null
}

/** Counts before a manager step that may be a draft save, settled after it. */
export type DraftSaveWatch = Readonly<{
  /** The save was accepted: hold what it moved to the workflow's move. */
  settle: (
    state: OracleState,
    next: OracleState,
    before: ReplyEvidence,
    after: ReplyEvidence,
    trace: string,
  ) => Promise<void>
}>

/** Reads the counters now; `settle` checks them and records the decision seen. */
export async function watch(pool: Pool, covered: Set<string>): Promise<DraftSaveWatch> {
  const countersBefore = await readDraftCounters(pool)
  return {
    settle: async (state, next, before, after, trace) => {
      const countersAfter = await readDraftCounters(pool)
      const decision = expectDraftSaveCounters({
        ...{ state, next, before, after, trace },
        ...{ countersBefore, countersAfter },
      })
      if (decision !== null) covered.add(decision)
    },
  }
}

const screenOf = (reply: Reply | null) => {
  if (reply === null) throw new Error('The workflow review has no reply')
  return { id: reply.id, stateRevision: reply.stateRevision }
}

const refusalOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => null,
    (error: unknown) => error,
  )

const codeOf = (error: unknown): string | null =>
  isReviewError(error) ? error.code : null

/**
 * The draft save decision walked step by step. Registered by the model test,
 * whose hooks seed and remove the harness these steps share.
 */
export function describeDecision(
  setup: () => Readonly<{ harness: ReplyWorkflowHarness; pool: Pool }>,
  /** The suggestion's words, a manager's, and another manager's. */
  words: readonly [string, string, string],
): void {
  const [suggested, typed, other] = words

  async function adoptedDraft() {
    const { harness, pool } = setup()
    await harness.reset()
    await harness.commands.adoptAiSuggestion(suggested)
    const before = await harness.evidence()
    const counters = await readDraftCounters(pool)
    return { harness, pool, before, counters }
  }

  /** An adopted suggestion, submitted and rejected: the rejected AI text. */
  async function rejectedAiText(harness: ReplyWorkflowHarness): Promise<Reply> {
    await harness.reset()
    await harness.commands.adoptAiSuggestion(suggested)
    await harness.commands.submit()
    await harness.commands.reject()
    const rejected = await harness.currentReply()
    expect(rejected).toMatchObject({
      status: 'rejected',
      aiGenerated: true,
      text: suggested,
    })
    return rejected!
  }

  describe.sequential('draft save decision (PostgreSQL)', () => {
    it(
      'changes nothing when a draft is saved with the same words, padded or not',
      async () => {
        const { harness, pool, before, counters } = await adoptedDraft()
        expect(counters).toMatchObject({ adopted: 1, invalidated: 0 })

        for (const text of [suggested, `  ${suggested}`, `${suggested}\n`]) {
          await harness.commands.draftAs({ expectedReply: screenOf(before.reply), text })
          expect(await harness.evidence()).toEqual(before)
          expect(await readDraftCounters(pool)).toEqual(counters)
        }
        expect(await harness.ai.bindingOf(before.reply!.id)).toBe('current')
      },
      DECISION_TIMEOUT_MS,
    )

    it(
      'reopens unchanged rejected text once, refuses its lost-acknowledgement retry, then ends the adoption on a real edit',
      async () => {
        const { harness, pool } = setup()
        const rejected = await rejectedAiText(harness)
        const counters = await readDraftCounters(pool)
        expect(counters).toMatchObject({ adopted: 1, invalidated: 0 })

        // Reopen: one status change and one Review change, no invalidation.
        await harness.commands.draftAs({
          expectedReply: screenOf(rejected),
          text: suggested,
        })
        const reopened = await harness.currentReply()
        expect(reopened).toEqual({
          ...rejected,
          status: 'draft',
          rejectedBy: null,
          rejectionReason: null,
          stateRevision: rejected.stateRevision + 1,
          updatedAt: reopened!.updatedAt,
        })
        expect(await readDraftCounters(pool)).toEqual({
          reviewReplyStateRevision: counters.reviewReplyStateRevision + 1,
          adopted: 1,
          invalidated: 0,
        })
        expect(await harness.ai.bindingOf(rejected.id)).toBe('current')

        // The acknowledgement was lost: the retry names the rejected revision.
        const afterReopen = await harness.evidence()
        const retry = refusalOf(
          harness.commands.draftAs({
            expectedReply: screenOf(rejected),
            text: suggested,
          }),
        )
        expect(codeOf(await retry)).toBe('invalid_transition')
        // Re-read, the same words on the reopened draft are a no-op.
        await harness.commands.draftAs({
          expectedReply: screenOf(reopened),
          text: suggested,
        })
        expect(await harness.evidence()).toEqual(afterReopen)

        // A real edit: one further change and a single invalidation.
        await harness.commands.draftAs({ expectedReply: screenOf(reopened), text: typed })
        expect(await harness.currentReply()).toMatchObject({
          status: 'draft',
          text: typed,
          aiGenerated: false,
          stateRevision: rejected.stateRevision + 2,
        })
        expect(await readDraftCounters(pool)).toEqual({
          reviewReplyStateRevision: counters.reviewReplyStateRevision + 2,
          adopted: 0,
          invalidated: 1,
        })
      },
      DECISION_TIMEOUT_MS,
    )

    it(
      'reopens stale rejected AI text for editing, and it still cannot advance',
      async () => {
        const { harness } = setup()
        await rejectedAiText(harness)
        // Moving the fixture deadline is itself a material write. Open the
        // rejected reply after arranging that state, before issuing the save.
        await harness.ai.letWindowPass()
        const rejected = await harness.currentReply()
        if (!rejected) throw Error('Expected the expired rejected reply')

        await harness.commands.draftAs({
          expectedReply: screenOf(rejected),
          text: suggested,
        })
        expect(await harness.currentReply()).toMatchObject({
          status: 'draft',
          aiGenerated: true,
          text: suggested,
          stateRevision: rejected.stateRevision + 1,
        })
        expect(await harness.ai.bindingOf(rejected.id)).toBe('stale')

        const before = await harness.evidence()
        expect(codeOf(await refusalOf(harness.commands.submit()))).toBe(
          'ai_suggestion_stale',
        )
        expect(await harness.evidence()).toEqual(before)
      },
      DECISION_TIMEOUT_MS,
    )

    it(
      'lets one of two saves from the same base win and refuses the other',
      async () => {
        const { harness, pool } = setup()
        await harness.reset()
        await harness.commands.adoptAiSuggestion(suggested)
        const base = screenOf(await harness.currentReply())
        const counters = await readDraftCounters(pool)

        const results = await Promise.allSettled([
          harness.commands.draftAs({ expectedReply: base, text: typed }),
          harness.commands.draftAs({ expectedReply: base, text: other }),
        ])

        const refused = results.filter(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        )
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        expect(refused.map((result) => codeOf(result.reason))).toEqual([
          'invalid_transition',
        ])
        expect(await harness.currentReply()).toMatchObject({
          aiGenerated: false,
          stateRevision: base.stateRevision + 1,
        })
        expect(await readDraftCounters(pool)).toEqual({
          reviewReplyStateRevision: counters.reviewReplyStateRevision + 1,
          adopted: 0,
          invalidated: 1,
        })
      },
      DECISION_TIMEOUT_MS,
    )

    it(
      'refuses a language substitution on unchanged words and keeps the row',
      async () => {
        const { harness, pool, before, counters } = await adoptedDraft()
        const language = before.reply?.replyLanguageTag === 'de-DE' ? 'fr-FR' : 'de-DE'

        const refusal = await refusalOf(
          harness.commands.draftAs({
            expectedReply: screenOf(before.reply),
            text: suggested,
            replyLanguageTag: language,
          }),
        )

        expect(isReviewError(refusal)).toBe(true)
        expect(await harness.evidence()).toEqual(before)
        expect(await readDraftCounters(pool)).toEqual(counters)
      },
      DECISION_TIMEOUT_MS,
    )
  })
}
