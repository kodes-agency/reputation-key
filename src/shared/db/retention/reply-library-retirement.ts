// The bounded, one-time retirement pass for legacy reply library links
// (Property reply voice, "Retire legacy library links").
//
// Shared retention opens the evidence, runs the preflight, selects candidates,
// supplies each transaction and verifies the independent count. It never updates
// a Reply: the Reputation writer behind ReplyLibraryRetirementEffects locks and
// rechecks one scope at a time and clears that scope's links or says why not.
//
// Order of a run:
//   1. Open a labelled evidence run (scheduled and restore apart, and apart from
//      daily expiry). Nothing has been read or written yet.
//   2. Preflight. A refusal closes the run as failed with its own code, so it is
//      never mistaken for a successful zero; no transaction is opened.
//   3. At most `maxPages` pages of at most `pageSize` IDs, each read in its own
//      transaction, then one transaction per scope. Every transaction re-checks
//      the admission first; a lost admission stops the run at once. An error or
//      unexpected writer result rolls that scope back and the run carries on.
//   4. The independent count over the whole primary, in its own guarded
//      transaction. Only zero remaining, no cap, no unresolved scope and no error
//      certify the run. A retry always starts at the beginning.

import type { Database } from '#/shared/db'
import type { Tx } from '#/shared/outbox/commit'
import type {
  ReplyLibraryRetirementResult,
  ReplyLibraryRetirementScope,
} from '#/shared/db/reply-scope-effects'
import { closeRetentionRun, openRetentionRun } from './evidence'
import {
  REPLY_LIBRARY_RETIREMENT_PAGE_SIZE,
  preflightReplyLibraryRetirement,
  replyLibraryRetirementLabel,
  replyLibraryRetirementSubject,
  type ReplyLibraryRetirementGuard,
  type ReplyLibraryRetirementPreflightInput,
  type ReplyLibraryRetirementRefusal,
} from './reply-library-retirement-approval'
import {
  inspectReplyLibraryRetirement,
  listReplyLibraryRetirementCandidates,
  type ReplyLibraryRetirementCursor,
  type ReplyLibraryRetirementInspection,
} from './reply-library-retirement-inspection'

export type ReplyLibraryRetirementEvidenceClose = Readonly<{
  finishedAt: Date
  batches: number
  rowsDeleted: number
  rowsRedacted: number
  outcome: 'completed' | 'failed'
  errorCode?: string
}>

/** Content-free run evidence: a subject, counts, an outcome and a bounded code. */
export type ReplyLibraryRetirementEvidence = Readonly<{
  open(subject: string, batchSize: number, startedAt: Date): Promise<string>
  close(runId: string, patch: ReplyLibraryRetirementEvidenceClose): Promise<void>
}>

/** The primary database's transaction; a Database satisfies it. */
export type ReplyLibraryRetirementTransactions = Readonly<{
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>
}>

export type ReplyLibraryRetirementPassDeps = ReplyLibraryRetirementPreflightInput &
  Readonly<{
    evidence: ReplyLibraryRetirementEvidence
    transactions: ReplyLibraryRetirementTransactions
    clock: () => Date
  }>

export type ReplyLibraryRetirementFailure =
  | 'retirement_admission_lost'
  | 'retirement_failed'
  | 'retirement_writer_error'
  | 'retirement_capped'
  | 'retirement_unresolved'
  | 'retirement_residual'

export type ReplyLibraryRetirementCounts = Readonly<{
  pages: number
  visited: number
  changed: number
  alreadyClear: number
  blocked: number
  held: number
  stale: number
  errors: number
  capped: boolean
}>

export type ReplyLibraryRetirementRun = ReplyLibraryRetirementCounts &
  Readonly<{
    subject: string
    outcome: 'certified' | 'refused' | 'failed'
    code: ReplyLibraryRetirementRefusal | ReplyLibraryRetirementFailure | null
    /** The independent count; null when the run stopped before it. */
    residual: ReplyLibraryRetirementInspection | null
  }>

const RESULTS: ReadonlySet<string> = new Set<ReplyLibraryRetirementResult>([
  'changed',
  'already_clear',
  'blocked',
  'held',
  'stale',
])

const EMPTY: ReplyLibraryRetirementCounts = Object.freeze({
  pages: 0,
  visited: 0,
  changed: 0,
  alreadyClear: 0,
  blocked: 0,
  held: 0,
  stale: 0,
  errors: 0,
  capped: false,
})

class AdmissionLost extends Error {
  constructor(cause?: unknown) {
    super('reply library retirement: admission no longer holds', { cause })
  }
}

class UnexpectedWriterResult extends Error {
  constructor() {
    super('reply library retirement: unexpected writer result')
  }
}

/** Retention-run evidence on the given database. */
export function replyLibraryRetirementEvidence(
  db: Database,
): ReplyLibraryRetirementEvidence {
  return Object.freeze({
    open: (subject: string, batchSize: number, startedAt: Date) =>
      openRetentionRun(db, subject, batchSize, startedAt),
    close: (runId: string, patch: ReplyLibraryRetirementEvidenceClose) =>
      closeRetentionRun(db, runId, patch),
  })
}

function assertPorts(deps: ReplyLibraryRetirementPassDeps): void {
  const { evidence, transactions, clock } = deps
  if (typeof evidence?.open !== 'function' || typeof evidence?.close !== 'function')
    throw new Error('reply library retirement: evidence port missing')
  if (typeof transactions?.transaction !== 'function')
    throw new Error('reply library retirement: transactions port missing')
  if (typeof clock !== 'function')
    throw new Error('reply library retirement: clock missing')
}

/** Runs `work` in its own transaction after the admission still holds there. */
function guarded<T>(
  transactions: ReplyLibraryRetirementTransactions,
  revalidate: ReplyLibraryRetirementGuard,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  return transactions.transaction(async (tx) => {
    let holds: boolean
    try {
      holds = (await revalidate(tx)) === true
    } catch (err) {
      throw new AdmissionLost(err)
    }
    if (!holds) throw new AdmissionLost()
    return work(tx)
  })
}

type Plan = Extract<ReturnType<typeof preflightReplyLibraryRetirement>, { ok: true }>

type Tally = {
  -readonly [K in keyof ReplyLibraryRetirementCounts]: ReplyLibraryRetirementCounts[K]
}

type CountKey = Exclude<keyof Tally, 'capped'>

const TALLY_KEY: Readonly<Record<ReplyLibraryRetirementResult, CountKey>> = {
  changed: 'changed',
  already_clear: 'alreadyClear',
  blocked: 'blocked',
  held: 'held',
  stale: 'stale',
}

async function retireOne(
  plan: Plan,
  transactions: ReplyLibraryRetirementTransactions,
  scope: ReplyLibraryRetirementScope,
): Promise<ReplyLibraryRetirementResult | 'error'> {
  try {
    return await guarded(transactions, plan.revalidate, async (tx) => {
      const result: unknown = await plan.effects.retireLegacyLibraryLinks(tx, scope)
      // Throwing inside the transaction rolls that scope back.
      if (typeof result !== 'string' || !RESULTS.has(result))
        throw new UnexpectedWriterResult()
      return result as ReplyLibraryRetirementResult
    })
  } catch (err) {
    if (err instanceof AdmissionLost) throw err
    return 'error'
  }
}

/** The bounded walk. Returns counts; throws AdmissionLost or a read failure. */
async function walk(
  plan: Plan,
  transactions: ReplyLibraryRetirementTransactions,
  tally: Tally,
): Promise<void> {
  const { pageSize, maxPages } = plan.limits
  let after: ReplyLibraryRetirementCursor | null = null
  while (tally.pages < maxPages) {
    const page = await guarded(transactions, plan.revalidate, (tx) =>
      listReplyLibraryRetirementCandidates(tx, {
        scope: plan.scope,
        after,
        limit: pageSize,
      }),
    )
    if (page.length === 0) return
    tally.pages += 1
    for (const scope of page) {
      tally.visited += 1
      const result = await retireOne(plan, transactions, scope)
      if (result === 'error') tally.errors += 1
      else tally[TALLY_KEY[result]] += 1
    }
    if (page.length < pageSize) return
    const last = page[page.length - 1]!
    after = {
      organizationId: last.organizationId,
      propertyId: last.propertyId,
      reviewId: last.reviewId,
      replyId: last.replyId,
    }
  }
  // The last page was full and the bound is reached: work may remain.
  tally.capped = true
}

function failureOf(
  tally: ReplyLibraryRetirementCounts,
  residual: ReplyLibraryRetirementInspection,
): ReplyLibraryRetirementFailure | null {
  if (tally.errors > 0) return 'retirement_writer_error'
  if (tally.capped) return 'retirement_capped'
  if (tally.blocked + tally.held + tally.stale > 0) return 'retirement_unresolved'
  if (residual.remaining > 0) return 'retirement_residual'
  return null
}

/**
 * One approved, bounded retirement run. Refusals and failures come back as a
 * result and are recorded; a failure to read candidates or the count is
 * recorded and rethrown. Never certifies from empty pages alone.
 */
export async function runReplyLibraryRetirement(
  deps: ReplyLibraryRetirementPassDeps,
): Promise<ReplyLibraryRetirementRun> {
  assertPorts(deps)
  const { evidence, transactions, clock } = deps
  const subject = replyLibraryRetirementSubject(
    replyLibraryRetirementLabel(deps.admission),
  )
  const runId = await evidence.open(subject, REPLY_LIBRARY_RETIREMENT_PAGE_SIZE, clock())
  const finish = async (
    tally: ReplyLibraryRetirementCounts,
    outcome: ReplyLibraryRetirementRun['outcome'],
    code: ReplyLibraryRetirementRun['code'],
    residual: ReplyLibraryRetirementInspection | null,
  ): Promise<ReplyLibraryRetirementRun> => {
    await evidence.close(runId, {
      finishedAt: clock(),
      batches: tally.pages,
      rowsDeleted: 0,
      rowsRedacted: tally.changed,
      outcome: outcome === 'certified' ? 'completed' : 'failed',
      ...(code ? { errorCode: code } : {}),
    })
    return Object.freeze({ ...tally, subject, outcome, code, residual })
  }

  const plan = preflightReplyLibraryRetirement(deps)
  if (!plan.ok) return finish(EMPTY, 'refused', plan.code, null)

  const tally: Tally = { ...EMPTY }
  try {
    await walk(plan, transactions, tally)
    const residual = await guarded(
      transactions,
      plan.revalidate,
      inspectReplyLibraryRetirement,
    )
    const failure = failureOf(tally, residual)
    return finish(tally, failure ? 'failed' : 'certified', failure, residual)
  } catch (err) {
    if (err instanceof AdmissionLost)
      return finish(tally, 'failed', 'retirement_admission_lost', null)
    await evidence
      .close(runId, {
        finishedAt: clock(),
        batches: tally.pages,
        rowsDeleted: 0,
        rowsRedacted: tally.changed,
        outcome: 'failed',
        errorCode: 'retirement_failed',
      })
      .catch(() => {
        // The original error is the one that matters; it is rethrown below.
      })
    throw err
  }
}
