// The independent count of legacy reply library links for the read-only
// operator reports: the restore inspection and the retention dry run.
//
// It only reads, in a READ ONLY transaction, so the database refuses a write
// whatever the query becomes. It never calls the writer and never opens or
// closes retirement evidence: a report is not a retirement run and cannot
// certify one.

import type { Database } from '#/shared/db'
import {
  inspectReplyLibraryRetirement,
  type ReplyLibraryRetirementInspection,
} from '#/shared/db/retention/reply-library-retirement-inspection'

/** Every legacy link on this database, read without locks or a write path. */
export function readReplyLibraryRetirementReport(
  db: Pick<Database, 'transaction'>,
): Promise<ReplyLibraryRetirementInspection> {
  return db.transaction((tx) => inspectReplyLibraryRetirement(tx), {
    accessMode: 'read only',
  })
}

/** One content-free line of counts. */
export function formatReplyLibraryRetirementCounts(
  inspection: ReplyLibraryRetirementInspection,
): string {
  return (
    `remaining=${String(inspection.remaining)} malformed=${String(inspection.malformed)} ` +
    `held=${String(inspection.held)} orphaned=${String(inspection.orphaned)} ` +
    `active_dependencies=${String(inspection.activeDependencies)} ` +
    `voice_only=${String(inspection.voiceOnly)}`
  )
}

/** The report line both read-only commands print. */
export function formatReplyLibraryRetirementReport(
  inspection: ReplyLibraryRetirementInspection,
): string {
  return `reply library links (read-only, not retirement evidence): ${formatReplyLibraryRetirementCounts(inspection)}`
}
