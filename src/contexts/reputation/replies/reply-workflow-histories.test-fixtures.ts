// The v2 histories of the reply workflow model
// (reply-workflow.model.integration.test.ts): the generator of random
// histories and the scripted histories that are always run. Kept apart from
// the runner so the model and its fixed Phase D histories
// (reply-workflow-publication.test-fixtures.ts) stay within the file limits.
// Nothing here changed in the move: the same seed draws the same histories.

import * as fc from 'fast-check'
import type {
  AiDraftPurgeScope,
  ManagerCommand,
} from '../domain/reply-workflow-oracle.test-fixtures'
import type { GoogleWriteOutcome } from './reply-workflow-harness.test-fixtures'

export const MODEL_SEED = 20_261_012

export const TEXTS = ['Thank you!', 'We are sorry.', 'See you again.'] as const
export const COMMAND_KINDS = [
  'draft',
  'adopt_ai',
  'submit',
  'approve',
  'reject',
  'retry',
  'edit',
  'delete',
] as const
const WRITE_OUTCOMES: ReadonlyArray<GoogleWriteOutcome> = [
  'accepted',
  'rejected',
  'not_sent',
  'crashed',
  'timeout_landed',
  'timeout_lost',
]

/** Which reply the screen of an approving manager shows. */
export type Screen =
  /** The stored reply, as it is. */
  | 'this_reply'
  /** The stored reply, before its last change. */
  | 'an_earlier_revision'
  /** A reply that was deleted since, and replaced by the stored one. */
  | 'a_replaced_reply'

/** A manager command as it is generated. Which reply an approval names is
 * decided when the step runs, against the replies the history has shown. */
type GeneratedCommand =
  | Exclude<ManagerCommand, { kind: 'approve' }>
  | Readonly<{ kind: 'approve'; screen: Screen }>

export type Step =
  | Readonly<{
      act: 'manager'
      pick: number
      wild: GeneratedCommand | null
      text: (typeof TEXTS)[number]
    }>
  | Readonly<{ act: 'job'; job: number; outcome: GoogleWriteOutcome; final: boolean }>
  | Readonly<{ act: 'sweep'; waitMinutes: number; racing: GoogleWriteOutcome | null }>
  | Readonly<{ act: 'observe' }>
  | Readonly<{ act: 'cancel' }>
  /** Ten minutes pass for the AI draft: its adoption window is over. */
  | Readonly<{ act: 'lapse' }>
  /** The AI draft purge runs: for every AI draft of the Property, because
   * something they were generated from changed; or only for those past their
   * window, because a sync saw the unchanged review. */
  | Readonly<{ act: 'purge'; scope: AiDraftPurgeScope }>
  | Readonly<{ act: 'wait'; minutes: number }>

const arbText = fc.constantFrom(...TEXTS)
const arbOutcome = fc.constantFrom(...WRITE_OUTCOMES)
const arbManagerCommand: fc.Arbitrary<GeneratedCommand> = fc.oneof(
  arbText.map((text) => ({ kind: 'draft' as const, text })),
  arbText.map((text) => ({ kind: 'adopt_ai' as const, text })),
  arbText.map((text) => ({ kind: 'edit' as const, text })),
  fc.constantFrom(
    { kind: 'submit' as const },
    { kind: 'approve' as const, screen: 'this_reply' as const },
    // A confirmation left open while the reply was rewritten beneath it, or
    // deleted and replaced by another.
    { kind: 'approve' as const, screen: 'an_earlier_revision' as const },
    { kind: 'approve' as const, screen: 'a_replaced_reply' as const },
    { kind: 'reject' as const },
    { kind: 'retry' as const },
    { kind: 'delete' as const },
  ),
)
export const arbStep: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      act: fc.constant('manager' as const),
      pick: fc.nat(),
      // One step in four is any command at all: that is where refusals come from.
      wild: fc.oneof(
        { weight: 3, arbitrary: fc.constant(null) },
        { weight: 1, arbitrary: arbManagerCommand },
      ),
      text: arbText,
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      act: fc.constant('job' as const),
      job: fc.nat(),
      outcome: arbOutcome,
      final: fc.boolean(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      act: fc.constant('sweep' as const),
      // Nothing due; past the dispatch window; past the recovery deadline;
      // past the whole 72-hour read ladder.
      waitMinutes: fc.constantFrom(0, 10, 30, 4_800),
      racing: fc.oneof(
        { weight: 2, arbitrary: fc.constant(null) },
        { weight: 1, arbitrary: arbOutcome },
      ),
    }),
  },
  { weight: 2, arbitrary: fc.constant({ act: 'observe' as const }) },
  { weight: 1, arbitrary: fc.constant({ act: 'cancel' as const }) },
  { weight: 2, arbitrary: fc.constant({ act: 'lapse' as const }) },
  {
    weight: 2,
    arbitrary: fc.record({
      act: fc.constant('purge' as const),
      scope: fc.constantFrom<AiDraftPurgeScope>(
        'every_ai_reply',
        'replies_past_their_window',
      ),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      act: fc.constant('wait' as const),
      minutes: fc.constantFrom(10, 30),
    }),
  },
)

// ── Histories that are always run ─────────────────────────────────────
//
// A random walk reaches a stale AI reply at each of its three gates, or a
// confirmation that names a replaced reply, only now and then. These histories
// go there on purpose, through the same steps, the same oracle and the same
// invariants as the generated ones.

const AI_TEXT = TEXTS[0]
const TYPED_TEXT = TEXTS[1]

const does = (command: GeneratedCommand): Step => ({
  act: 'manager',
  pick: 0,
  wild: command,
  text: AI_TEXT,
})
const worker = (outcome: GoogleWriteOutcome, index = 0): Step => ({
  act: 'job',
  job: index,
  outcome,
  final: false,
})
const LAPSE: Step = { act: 'lapse' }
const OBSERVE: Step = { act: 'observe' }
const DISCONNECT: Step = { act: 'cancel' }
const INPUT_CHANGES: Step = { act: 'purge', scope: 'every_ai_reply' }
const SYNC_SEES_THE_REVIEW: Step = { act: 'purge', scope: 'replies_past_their_window' }
const ADOPT = does({ kind: 'adopt_ai', text: AI_TEXT })
const SUBMIT = does({ kind: 'submit' })
const APPROVE = does({ kind: 'approve', screen: 'this_reply' })
const RETRY = does({ kind: 'retry' })
const TYPE_OVER = does({ kind: 'draft', text: TYPED_TEXT })
const RECOVERY_DEADLINE_PASSES: Step = { act: 'sweep', waitMinutes: 30, racing: null }

export const SCRIPTED_HISTORIES: ReadonlyArray<ReadonlyArray<Step>> = [
  // The window passes on a draft: submit is refused, typing over it is not.
  [ADOPT, LAPSE, SUBMIT, TYPE_OVER, SUBMIT, APPROVE],
  // It passes on a pending reply: approval is refused, a reject is not. The
  // rejected words reopened unchanged are still the stale suggestion: submit
  // and approval are refused until the author reworks them.
  [
    ADOPT,
    SUBMIT,
    LAPSE,
    APPROVE,
    does({ kind: 'reject' }),
    does({ kind: 'draft', text: AI_TEXT }),
    SUBMIT,
    APPROVE,
    TYPE_OVER,
    SUBMIT,
  ],
  // It passes between Confirm & Publish and the claim: nothing is sent and
  // the reply is withdrawn, an empty draft that goes nowhere until a manager
  // types a reply into it.
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    LAPSE,
    worker('accepted'),
    SUBMIT,
    TYPE_OVER,
    SUBMIT,
    APPROVE,
    worker('accepted', 1),
    OBSERVE,
  ],
  // The same, when no worker ran in time: the sweep ends the cycle as not
  // sent, a manager tries again, and the claim of that cycle is the gate.
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    LAPSE,
    RECOVERY_DEADLINE_PASSES,
    RETRY,
    worker('accepted', 1),
    TYPE_OVER,
    SUBMIT,
    APPROVE,
    worker('accepted', 2),
    OBSERVE,
  ],
  // It passes after Google refused the first attempt: the words were claimed
  // while they were current, so the retry goes, and the text stays the AI's.
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    worker('rejected'),
    LAPSE,
    RETRY,
    worker('accepted', 1),
    OBSERVE,
  ],
  // It passes between two executions of the same cycle: the second one sends.
  [ADOPT, SUBMIT, APPROVE, worker('not_sent'), LAPSE, worker('accepted'), OBSERVE],
  // It passes after publication: the reply can still be edited.
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    worker('accepted'),
    OBSERVE,
    LAPSE,
    does({ kind: 'edit', text: TYPED_TEXT }),
    worker('accepted', 1),
    OBSERVE,
  ],
  // A confirmation left open while the reply was rejected, rewritten and
  // submitted again names a revision the reply has moved past.
  [
    does({ kind: 'draft', text: AI_TEXT }),
    SUBMIT,
    does({ kind: 'reject' }),
    TYPE_OVER,
    SUBMIT,
    does({ kind: 'approve', screen: 'an_earlier_revision' }),
    APPROVE,
  ],
  // One left open while the reply was rejected, deleted and written anew
  // names a reply that is gone. The new one is pending at the same revision.
  [
    does({ kind: 'draft', text: AI_TEXT }),
    SUBMIT,
    does({ kind: 'reject' }),
    does({ kind: 'delete' }),
    TYPE_OVER,
    SUBMIT,
    does({ kind: 'approve', screen: 'a_replaced_reply' }),
    APPROVE,
  ],
  // Something the AI text was generated from changes under a confirmed reply
  // no worker has claimed: the purge empties it, its job sends nothing, and
  // the empty draft is neither submitted nor deleted. What a manager types
  // into it goes the normal way.
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    INPUT_CHANGES,
    worker('accepted'),
    SUBMIT,
    does({ kind: 'delete' }),
    TYPE_OVER,
    SUBMIT,
    APPROVE,
    worker('accepted', 1),
    OBSERVE,
  ],
  // Under a reply still waiting for approval: the purge deletes it. A
  // confirmation left open names a reply that is gone, and the reply written
  // in its place is pending at the same revision.
  [
    ADOPT,
    SUBMIT,
    INPUT_CHANGES,
    TYPE_OVER,
    SUBMIT,
    does({ kind: 'approve', screen: 'a_replaced_reply' }),
    APPROVE,
  ],
  // Under a reply Google refused once: the purge leaves a cycle that ran to
  // its end alone, and the retry's claim withdraws it. Having been claimed
  // before excuses a closed window, not a changed input.
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    worker('rejected'),
    INPUT_CHANGES,
    RETRY,
    worker('accepted', 1),
    TYPE_OVER,
    SUBMIT,
    APPROVE,
    worker('accepted', 2),
    OBSERVE,
  ],
  // A sync leaves an AI draft alone while its binding is current and removes
  // it once its window has passed; a confirmed one it empties.
  [
    ADOPT,
    SYNC_SEES_THE_REVIEW,
    LAPSE,
    SYNC_SEES_THE_REVIEW,
    ADOPT,
    SUBMIT,
    APPROVE,
    LAPSE,
    SYNC_SEES_THE_REVIEW,
    worker('accepted'),
  ],
  // A cycle waiting for its next execution when the window passes: the sync
  // gets there before the worker and withdraws it. (Two histories up, the
  // worker gets there first and sends. Either is a rule keeping its word.)
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    worker('not_sent'),
    LAPSE,
    SYNC_SEES_THE_REVIEW,
    worker('accepted'),
  ],
  // A draft back from a cancelled cycle, submitted again: the purge empties
  // it under the approver, and a newly adopted suggestion takes its place in
  // the same reply, held by its own binding.
  [
    ADOPT,
    SUBMIT,
    APPROVE,
    DISCONNECT,
    SUBMIT,
    INPUT_CHANGES,
    APPROVE,
    ADOPT,
    SUBMIT,
    APPROVE,
    worker('accepted', 1),
    OBSERVE,
  ],
]
