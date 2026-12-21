// The binding of the one-time legacy library link retirement to an entry point
// (Property reply voice, "Retire legacy library links").
//
// Composition installs one value for the registered worker and isolated
// restore alike: the narrow Reputation writer, the release-approved references
// pinned as a fixed value and the binding supplied beside them. Null keeps the
// pass inert. Anything else is an enabled installation and is checked in full:
// a missing value, a substituted reference or a missing writer method is
// refused and recorded as its own failed run, never as a successful zero, and
// never at the cost of ordinary expiry. No request, queue payload or
// environment toggle can supply or widen any part of it.

import type { Database } from '#/shared/db'
import type { Tx } from '#/shared/outbox/commit'
import type { ReplyLibraryRetirementEffects } from '#/shared/db/reply-scope-effects'
import {
  collectMigrationJournalFaults,
  readMigrationJournal,
} from '#/shared/db/migration-journal-order'
import {
  preflightReplyLibraryRetirement,
  type ReplyLibraryRetirementAdmission,
  type ReplyLibraryRetirementApproval,
  type ReplyLibraryRetirementGuard,
  type ReplyLibraryRetirementRefusal,
} from '#/shared/db/retention/reply-library-retirement-approval'
import {
  replyLibraryRetirementEvidence,
  runReplyLibraryRetirement,
  type ReplyLibraryRetirementRun,
} from '#/shared/db/retention/reply-library-retirement'
import { isScheduleFiring, type ScheduleFiringCandidate } from './schedule-firing'

/**
 * The installed retirement. `fixed` is the release-approved value, `supplied`
 * the binding installed beside it; both must be present and equal field by
 * field. A null field keeps the installation enabled so its refusal is recorded.
 */
export type ReplyLibraryRetirementInstallation = Readonly<{
  writer: ReplyLibraryRetirementEffects
  fixed: ReplyLibraryRetirementApproval | null
  supplied: ReplyLibraryRetirementApproval | null
}>

function field(installation: unknown, key: keyof ReplyLibraryRetirementInstallation) {
  return typeof installation === 'object' && installation !== null
    ? (installation as Record<string, unknown>)[key]
    : undefined
}

/**
 * Install-time check of an enabled installation: the refusal its runs would
 * record, or null. Pure: it calls neither a guard nor the writer.
 */
export function checkReplyLibraryRetirementInstallation(
  installation: unknown,
): ReplyLibraryRetirementRefusal | null {
  const fixed = field(installation, 'fixed')
  const journalHead =
    typeof fixed === 'object' && fixed !== null
      ? (fixed as Record<string, unknown>).journalHead
      : undefined
  const environment =
    typeof fixed === 'object' && fixed !== null
      ? (fixed as Record<string, unknown>).targetEnvironment
      : undefined
  // A probe admission at the approved target: only the approval, the binding
  // and the writer decide the outcome.
  const plan = preflightReplyLibraryRetirement({
    approved: fixed,
    binding: field(installation, 'supplied'),
    admission: {
      trigger: 'scheduled',
      environment,
      journalHead,
      revalidate: async () => false,
    },
    effects: field(installation, 'writer'),
  })
  return plan.ok ? null : plan.code
}

// A constant query with no input, read as `migration-version.ts` reads the
// applied count.
const PRIMARY_AT_HEAD = `SELECT m.hash, m.created_at::text AS created_at,
    NOT pg_is_in_recovery()
      AND current_setting('session_replication_role') = 'origin' AS primary_db
  FROM drizzle.__drizzle_migrations m
  ORDER BY m.created_at, m.id`

type AppliedRow = Readonly<{ hash: string; created_at: string; primary_db: boolean }>

/**
 * The scheduled run's guard: the transaction is on the primary and the
 * database stands exactly at this image's journal. The full journal check runs
 * once per run and again whenever the applied rows change.
 */
function primaryAtImageJournal(): ReplyLibraryRetirementGuard {
  let verified: string | null = null
  return async (tx: Tx) => {
    const { rows } = await tx.execute<AppliedRow>(PRIMARY_AT_HEAD)
    const last = rows.at(-1)
    if (!last || !rows.every((row) => row.primary_db === true)) return false
    const fingerprint = `${rows.length}:${last.hash}:${last.created_at}`
    if (fingerprint === verified) return true
    const faults = collectMigrationJournalFaults(
      rows.map((row) => ({ hash: row.hash, createdAt: Number(row.created_at) })),
    )
    verified = faults.length === 0 ? fingerprint : null
    return verified !== null
  }
}

function imageJournalHead(): string {
  try {
    return readMigrationJournal().at(-1)?.tag ?? ''
  } catch {
    return ''
  }
}

/**
 * What a worker job earns. Only a scheduler firing is admitted as scheduled,
 * at this image's journal head and the runtime's own environment; an operator
 * enqueue is labelled `operator`, which the pass refuses. A job's payload is
 * never read.
 */
export function replyLibraryRetirementAdmission(
  job: ScheduleFiringCandidate,
  environment: string | null,
): ReplyLibraryRetirementAdmission {
  if (!isScheduleFiring(job)) return { trigger: 'operator' }
  return {
    trigger: 'scheduled',
    environment: environment ?? '',
    journalHead: imageJournalHead(),
    revalidate: primaryAtImageJournal(),
  }
}

/** One run of an installation under the given admission, with its own evidence. */
export function runInstalledReplyLibraryRetirement(
  deps: Readonly<{
    db: Database
    clock: () => Date
    installation: unknown
    admission: ReplyLibraryRetirementAdmission
  }>,
): Promise<ReplyLibraryRetirementRun> {
  return runReplyLibraryRetirement({
    approved: field(deps.installation, 'fixed'),
    binding: field(deps.installation, 'supplied'),
    effects: field(deps.installation, 'writer'),
    admission: deps.admission,
    evidence: replyLibraryRetirementEvidence(deps.db),
    transactions: deps.db,
    clock: deps.clock,
  })
}
