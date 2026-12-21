// Test-only: the reply states and command evidence the reply model tests ask
// about. Shared by the workflow and the removal property tests, so both walk
// the same states. The verdicts on them are the oracle's
// (reply-workflow-oracle.test-fixtures.ts), which imports nothing from here.

import type { ReplyCommandSubject } from './reply-command-preconditions'
import type { PersistedPublicationState } from './reply-publication-workflow'
import type { ReplyStatus } from './review-types'
import type {
  CommandEvidence,
  OracleAuthorship,
  OracleFailure,
  OraclePublication,
  OracleReply,
  ReplyOnScreen,
} from './reply-workflow-oracle.test-fixtures'

export const STATUSES: ReadonlyArray<ReplyStatus> = [
  'draft',
  'pending_approval',
  'approved',
  'published',
  'rejected',
  'publish_failed',
]
export const PUBLICATION_STATES: ReadonlyArray<PersistedPublicationState | null> = [
  null,
  'requested',
  'authorized',
  'sending',
  'pending_observation',
  'published',
  'terminal',
  'ambiguous',
  'cancelled',
]
export const FAILURES: ReadonlyArray<OracleFailure> = [
  null,
  'retryable',
  'terminal_rejection',
  'ambiguous',
]

export const AUTHORSHIPS: ReadonlyArray<OracleAuthorship> = ['human', 'ai_assisted']

/** The reply the tables below are asked about, as an up-to-date screen shows it. */
export const THIS_REPLY: ReplyOnScreen = { id: 'reply-1', revision: 2 }

export const NEVER_SENT: CommandEvidence = {
  provablyNeverSent: true,
  aiBindingCurrent: true,
  aiInputsCurrent: true,
  textClaimedBefore: false,
  stored: THIS_REPLY,
}
export const MAYBE_SENT: CommandEvidence = { ...NEVER_SENT, provablyNeverSent: false }
/** The same two, ten minutes after an AI suggestion was generated; and once
 * something it was generated from has changed. */
export const STALE_AI: ReadonlyArray<CommandEvidence> = [
  { ...NEVER_SENT, aiBindingCurrent: false },
  { ...MAYBE_SENT, aiBindingCurrent: false },
  { ...NEVER_SENT, aiBindingCurrent: false, aiInputsCurrent: false },
]

export const subject = (reply: OracleReply): ReplyCommandSubject => ({
  status: reply.status,
  publicationState: reply.publication,
  publicationCycle: reply.cycle,
  publicationLastErrorClass: reply.lastFailure,
})

/** Every combination of status, publication state, failure, cycle and
 * authorship, legal or not, holding `text`. */
export function everyReplyState(text = 'Thank you'): OracleReply[] {
  return STATUSES.flatMap((status) =>
    PUBLICATION_STATES.flatMap((publicationState) =>
      FAILURES.flatMap((lastFailure) =>
        [0, 1, 2].flatMap((cycle) =>
          AUTHORSHIPS.map((authorship): OracleReply => ({
            status,
            // `requested` is reserved; the oracle has no move for it.
            publication: publicationState as OraclePublication,
            lastFailure,
            cycle,
            attempts: 0,
            text,
            authorship,
          })),
        ),
      ),
    ),
  )
}
