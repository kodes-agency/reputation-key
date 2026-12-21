// The isolated restore's binding of the shared reply library retirement pass
// (Property reply voice, "Retire legacy library links").
//
// The pass runs only for an admitted Review lifecycle recovery: its admission
// is the exact recovery tuple, re-locked by lockAdmittedRun at the start of
// every transaction the pass opens, so a lost or replaced run stops it before
// the next row. The approval and writer come only from composition's
// installed binding; nothing here reads a request, queue or environment value.
// The completion transaction repeats the independent count for a certified
// retirement. An inactive (legacy) restore never calls the writer.

import type { Database } from '#/shared/db'
import type { Tx } from '#/shared/outbox/commit'
import { matchingReplyJournalHead } from './reply-input-checkpoint.server'
import {
  replyLibraryRetirementEvidence,
  runReplyLibraryRetirement,
  type ReplyLibraryRetirementEvidence,
  type ReplyLibraryRetirementPassDeps,
  type ReplyLibraryRetirementRun,
  type ReplyLibraryRetirementTransactions,
} from '#/shared/db/retention/reply-library-retirement'
import {
  inspectReplyLibraryRetirement,
  type ReplyLibraryRetirementInspection,
} from '#/shared/db/retention/reply-library-retirement-inspection'
import type { RestoreLibraryRetirementBinding } from '#/shared/ops/restore-verify'
import type {
  ReplyInputRecovery,
  ReplyLibraryRetirementCompletion,
} from './lifecycle-recovery-execution-repository.port.server'
import { lockAdmittedRun } from './reply-input-recovery.server'

/** Never a journal tag, so the preflight refuses it as a target mismatch. */
export const UNREADABLE_JOURNAL_HEAD = 'unreadable'

/**
 * The restored database's journal head: the image's last tag when the applied
 * migrations match the image's journal exactly, otherwise unreadable.
 */
export async function readRestoredJournalHead(tx: Pick<Tx, 'execute'>): Promise<string> {
  return (await matchingReplyJournalHead(tx))?.tag ?? UNREADABLE_JOURNAL_HEAD
}

/** The pass's inputs for one admitted recovery. Pure: opens nothing. */
export function recoveryLibraryRetirementPass(
  input: Readonly<{
    recovery: ReplyInputRecovery
    binding: RestoreLibraryRetirementBinding
    journalHead: string
    evidence: ReplyLibraryRetirementEvidence
    transactions: ReplyLibraryRetirementTransactions
    clock: () => Date
  }>,
): ReplyLibraryRetirementPassDeps {
  const { recovery, binding } = input
  return {
    approved: binding.fixed,
    binding: binding.supplied,
    effects: binding.writer,
    admission: {
      trigger: 'restore',
      recoveryRunId: recovery.recoveryRunId,
      journalHead: input.journalHead,
      revalidate: async (tx: Tx) => {
        await lockAdmittedRun(tx, recovery)
        return true
      },
    },
    evidence: input.evidence,
    transactions: input.transactions,
    clock: input.clock,
  }
}

/**
 * One bounded, recorded retirement run under the recovery admission, timed by
 * the recovery worker's injected clock.
 */
export async function retireLibraryLinksForRecovery(
  db: Database,
  input: ReplyInputRecovery &
    Readonly<{ binding: RestoreLibraryRetirementBinding; clock: () => Date }>,
): Promise<ReplyLibraryRetirementRun> {
  const { binding, clock, ...recovery } = input
  const journalHead = await db.transaction(async (tx) => {
    await lockAdmittedRun(tx, recovery)
    return readRestoredJournalHead(tx)
  })
  return runReplyLibraryRetirement(
    recoveryLibraryRetirementPass({
      recovery,
      binding,
      journalHead,
      evidence: replyLibraryRetirementEvidence(db),
      transactions: db,
      clock,
    }),
  )
}

/** The independent count under the recovery admission. Never writes. */
export function inspectLibraryRetirementForRecovery(
  db: Database,
  recovery: ReplyInputRecovery,
): Promise<ReplyLibraryRetirementInspection> {
  return db.transaction(async (tx) => {
    await lockAdmittedRun(tx, recovery)
    return inspectReplyLibraryRetirement(tx)
  })
}

/**
 * Inside the completion transaction, after the admission lock: a certified
 * retirement must still count zero links. An inactive restore is not checked.
 */
export async function assertLibraryRetirementComplete(
  tx: Tx,
  mode: ReplyLibraryRetirementCompletion,
): Promise<void> {
  if (mode === 'inactive') return
  if (mode !== 'certified') {
    throw new Error('Reply library retirement completion mode is invalid')
  }
  const residual = await inspectReplyLibraryRetirement(tx)
  if (residual.remaining !== 0) {
    throw new Error(
      `Reply library retirement incomplete: ${String(residual.remaining)} legacy library link(s) remain`,
    )
  }
}
