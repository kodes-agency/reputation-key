// Test-only: the reply workflow, written out by hand.
//
// This is the oracle of the reply model tests. It is deliberately NOT built
// from PERSISTED_PUBLICATION_TRANSITIONS or the command preconditions, and it
// imports nothing from them: a test that asks the
// production tables what is allowed can only agree with them. Every move below
// is stated from src/contexts/reputation/CONTEXT.md (Model, Runtime, Manager
// publication commands, Review invariants 7 to 10) and docs/BETA.md §5 (No
// auto-publish). When the product rule changes, this file changes by hand.
//
// Four things a verdict depends on are not part of the reply's state and are
// passed in as evidence: whether the current attempt provably never left
// RepKey; whether an AI-assisted reply's binding is still current (everything
// it was generated from, and its ten-minute adoption window; and which of the
// two it is that no longer holds); whether the text the reply holds was
// claimed for sending before; and which reply is stored, at which revision.
// The last is identity, which a state cannot carry: a reply that is deleted
// and written anew is another reply in the very same state.
//
// Two writers are not commands and not publication events. The AI draft purge
// (Review CONTEXT, Model; AI CONTEXT, Invariant 4) withdraws unedited AI text
// that may no longer be published, from outside the reply workflow. A guest
// edit takes back a reply a manager had put forward for the review as it stood
// (Review CONTEXT, Model; docs/BETA.md §3 "Inbox"). Both are written out at the
// end of this file.

export type OracleStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'published'
  | 'rejected'
  | 'publish_failed'

/** `requested` is reserved and never written, so the oracle has no move for it. */
export type OraclePublication =
  | null
  | 'authorized'
  | 'sending'
  | 'pending_observation'
  | 'published'
  | 'terminal'
  | 'ambiguous'
  | 'cancelled'

export type OracleFailure = null | 'retryable' | 'terminal_rejection' | 'ambiguous'

/** `ai_assisted`: the unedited text of an AI suggestion a manager adopted. Any
 * act by which a manager makes the text their own ends it: saving other words.
 * Saving the same words (only surrounding whitespace differs) does not. */
export type OracleAuthorship = 'human' | 'ai_assisted'

export type OracleReply = Readonly<{
  status: OracleStatus
  publication: OraclePublication
  lastFailure: OracleFailure
  /** Publication cycles authorized so far. */
  cycle: number
  /** Attempts claimed in the current cycle. */
  attempts: number
  text: string
  authorship: OracleAuthorship
}>

/** Valid reply status transitions. Keys are current status, values are allowed next statuses.
 *  The table says which status may follow which. Which COMMAND may make a move,
 *  and from which publication state, is `reply-command-preconditions.ts`.
 *  `draft → draft` is an explicit self-transition covering in-place edits of an existing draft
 *  (text changes without a status change).
 *  `publish_failed → published` exists ONLY for the reconciliation path
 *  (reconcileReplyPublication): the provider confirms the reply already exists,
 *  healing an ambiguous publish outcome. It never skips approval.
 *  `approved → draft` is deliberately absent. No reply command makes that
 *  move: a publication cancellation does (disconnect/policy, through
 *  `cancelledPublication`), and so does a cycle superseded by provider truth
 *  or a changed Review. While the edge sat in this table a draft save could
 *  take it and rewrite a reply that was being published.
 *  `pending_approval → draft` is absent for the same reason: a guest edit makes
 *  it (`takenBackByGuestEdit`). `publish_failed → draft` has one command: Delete
 *  reply, on a failure that settled as not published, which clears the reply in
 *  its row. A guest edit and a different reply on Google make it too. */
const REPLY_TRANSITIONS: Readonly<Record<OracleStatus, ReadonlyArray<OracleStatus>>> = {
  draft: ['draft', 'pending_approval'],
  pending_approval: ['approved', 'rejected'],
  approved: ['published', 'publish_failed'],
  // published → approved exists ONLY for the edit-and-republish path
  // (editPublishedReply): editing a published reply's text re-enters the
  // durable publication machine; the GBP reply update is an upsert, so
  // republishing can never duplicate the provider-visible reply.
  published: ['approved'],
  rejected: ['draft'],
  publish_failed: ['approved', 'published', 'draft'],
}

export const canTransitionReply = (current: OracleStatus, next: OracleStatus): boolean =>
  REPLY_TRANSITIONS[current]?.includes(next) ?? false

/** Null: the review has no internal reply. */
export type OracleState = OracleReply | null

/** Every (status, publication state) a reply may be in. Nothing else is legal. */
export const LEGAL_REPLY_STATES: ReadonlyArray<
  readonly [OracleStatus, OraclePublication]
> = [
  // Not in publication: never authorized, or the last cycle was cancelled.
  ['draft', null],
  ['draft', 'cancelled'],
  ['pending_approval', null],
  ['pending_approval', 'cancelled'],
  ['rejected', null],
  ['rejected', 'cancelled'],
  // A manager confirmed it and a cycle is open.
  ['approved', 'authorized'],
  ['approved', 'sending'],
  ['approved', 'pending_observation'],
  // The cycle ended.
  ['published', 'published'],
  ['publish_failed', 'terminal'],
  ['publish_failed', 'ambiguous'],
]

export const isLegalReplyState = (reply: OracleReply): boolean =>
  LEGAL_REPLY_STATES.some(
    ([status, publication]) =>
      status === reply.status && publication === reply.publication,
  )

// ── Manager commands ──────────────────────────────────────────────────

/**
 * A reply as a manager's screen shows it, and as a confirmation names it:
 * which reply, at which revision. The revision is counted per reply, from 1,
 * and moves whenever the reply's text, status or authorship does. A number
 * alone names nothing: every new reply counts from 1 again.
 */
export type ReplyOnScreen = Readonly<{ id: string; revision: number }>

export type ManagerCommand =
  /** Type the reply: a new draft, or over the one that is there. The same
   * words leave a draft as it is and reopen a rejected one unchanged. */
  | Readonly<{ kind: 'draft'; text: string }>
  /** Adopt an AI suggestion, unedited, as the review's draft. */
  | Readonly<{ kind: 'adopt_ai'; text: string }>
  | Readonly<{ kind: 'submit' }>
  /** Confirm & Publish the reply the manager's screen showed when they opened
   * the confirmation. It may no longer be the reply that is stored. */
  | Readonly<{ kind: 'approve'; onScreen: ReplyOnScreen }>
  | Readonly<{ kind: 'reject' }>
  | Readonly<{ kind: 'retry' }>
  | Readonly<{ kind: 'edit'; text: string }>
  | Readonly<{ kind: 'delete' }>

export type ManagerVerdict =
  | Readonly<{ accepted: true; next: OracleState }>
  | Readonly<{
      accepted: false
      code:
        | 'reply_not_found'
        | 'invalid_transition'
        | 'invalid_reply'
        | 'ai_suggestion_stale'
    }>

/** What a verdict depends on beyond the reply itself. */
export type CommandEvidence = Readonly<{
  /** Positive evidence that no request for the current attempt left RepKey. */
  provablyNeverSent: boolean
  /** Everything an AI-assisted reply was generated from is still current, and
   * its ten-minute adoption window has not passed. Not read for a reply a
   * human authored. */
  aiBindingCurrent: boolean
  /** The first half alone: everything it was generated from is still current,
   * whatever its adoption window says. False only when the binding is not
   * current either. */
  aiInputsCurrent: boolean
  /** A worker claimed this reply for sending before, with the text it holds
   * now. Those words then passed every gate while they were current. */
  textClaimedBefore: boolean
  /** The reply that is stored, as a screen that is up to date would show it.
   * Null when the review has no internal reply. */
  stored: ReplyOnScreen | null
}>

const REFUSED: ManagerVerdict = { accepted: false, code: 'invalid_transition' }
const NO_REPLY: ManagerVerdict = { accepted: false, code: 'reply_not_found' }
const NO_TEXT: ManagerVerdict = { accepted: false, code: 'invalid_reply' }
const STALE_AI_TEXT: ManagerVerdict = { accepted: false, code: 'ai_suggestion_stale' }

/**
 * AI output is advisory: unedited AI text moves toward Google only while its
 * binding is current. That holds for the three steps that move it (submit,
 * Confirm & Publish, the worker's first claim of the text) and for nothing
 * else: the binding never keeps a manager from taking the reply back or making
 * it their own.
 */
const staleAiText = (reply: OracleReply, evidence: CommandEvidence): boolean =>
  reply.authorship === 'ai_assisted' && !evidence.aiBindingCurrent

/** The confirmation names the reply that is stored, as it is stored. */
const namesTheStoredReply = (
  onScreen: ReplyOnScreen,
  evidence: CommandEvidence,
): boolean =>
  evidence.stored !== null &&
  onScreen.id === evidence.stored.id &&
  onScreen.revision === evidence.stored.revision

/** No publication cycle is open and none ended: a draft may be worked on. */
const outsidePublication = (reply: OracleReply): boolean =>
  reply.publication === null || reply.publication === 'cancelled'

/** The attempt's outcome is unknown: Google may or may not have the reply. */
const outcomeUnknown = (reply: OracleReply): boolean =>
  reply.status === 'publish_failed' &&
  (reply.publication === 'ambiguous' ||
    (reply.publication === 'terminal' && reply.lastFailure === 'ambiguous'))

/** A manager confirms the reply: a new cycle, nothing claimed yet. */
const authorized = (
  reply: OracleReply,
  authorship: OracleAuthorship,
  text = reply.text,
): OracleReply => ({
  status: 'approved',
  publication: 'authorized',
  lastFailure: null,
  cycle: reply.cycle + 1,
  attempts: 0,
  text,
  authorship,
})

const newDraft = (text: string, authorship: OracleAuthorship): OracleReply => ({
  status: 'draft',
  publication: null,
  lastFailure: null,
  cycle: 0,
  attempts: 0,
  text,
  authorship,
})

/** The words a save compares: the text without its surrounding whitespace,
 * and nothing else normalised. */
const sameWords = (left: string, right: string): boolean => left.trim() === right.trim()

function draftVerdict(state: OracleState, text: string): ManagerVerdict {
  if (state === null) return { accepted: true, next: newDraft(text, 'human') }
  // Only an unsubmitted reply is rewritten. In particular not an approved one:
  // its text is what a manager confirmed and what Google is being sent.
  const rewritable =
    (state.status === 'draft' || state.status === 'rejected') && outsidePublication(state)
  if (!rewritable) return REFUSED
  // The same words are not a manager writing the reply. On a draft the save
  // does nothing. On a rejected reply it reopens it for editing with the words,
  // and the authorship, it holds; stale AI text reopened still cannot advance.
  if (sameWords(text, state.text)) {
    return {
      accepted: true,
      next: state.status === 'draft' ? state : { ...state, status: 'draft' },
    }
  }
  // Other words make the reply the manager's own, however stale the AI draft
  // was: the binding is not asked.
  return {
    accepted: true,
    next: { ...state, status: 'draft', text, authorship: 'human' },
  }
}

function adoptVerdict(state: OracleState, text: string): ManagerVerdict {
  if (state === null) return { accepted: true, next: newDraft(text, 'ai_assisted') }
  // A suggestion replaces only an unsubmitted reply. One generated before the
  // reply was submitted, confirmed or published is stale by then.
  const replaceable = state.status === 'draft' || state.status === 'rejected'
  return replaceable
    ? {
        accepted: true,
        next: { ...state, status: 'draft', text, authorship: 'ai_assisted' },
      }
    : STALE_AI_TEXT
}

function submitVerdict(state: OracleReply, evidence: CommandEvidence): ManagerVerdict {
  if (state.status !== 'draft' || !outsidePublication(state)) return REFUSED
  // Invariant 5: blank text is not a reply. A manager cannot save one; the
  // only blank reply there is, is one whose AI text was withdrawn.
  if (state.text === '') return NO_TEXT
  return staleAiText(state, evidence)
    ? STALE_AI_TEXT
    : { accepted: true, next: { ...state, status: 'pending_approval' } }
}

function approveVerdict(
  state: OracleReply,
  onScreen: ReplyOnScreen,
  evidence: CommandEvidence,
): ManagerVerdict {
  // BETA §5: a reply reaches Google only after pending_approval → approved.
  if (state.status !== 'pending_approval' || !outsidePublication(state)) return REFUSED
  // The manager confirms the reply they read. One that was rejected, rewritten
  // and submitted again since has moved to a later revision. One that was
  // deleted and written anew is another reply, whatever its revision.
  if (!namesTheStoredReply(onScreen, evidence)) return REFUSED
  // Confirming does not end the adoption: the worker's claim still asks.
  return staleAiText(state, evidence)
    ? STALE_AI_TEXT
    : { accepted: true, next: authorized(state, state.authorship) }
}

function retryVerdict(state: OracleReply, evidence: CommandEvidence): ManagerVerdict {
  // A reply already confirmed on Google answers the retry as it is.
  if (state.status === 'published' && state.publication === 'published') {
    return { accepted: true, next: state }
  }
  if (state.status !== 'publish_failed') return REFUSED
  // Trying again changes no text, so the text is whose it was. It never waits
  // on the binding: a failed reply has no other way forward. It also sends
  // nothing: whether AI text may still go is the claim's to decide.
  const retried: ManagerVerdict = {
    accepted: true,
    next: authorized(state, state.authorship),
  }
  // Invariant 9: an attempt of unknown outcome is sent again only on positive
  // evidence that it never left RepKey.
  if (outcomeUnknown(state)) return evidence.provablyNeverSent ? retried : REFUSED
  return state.publication === 'terminal' ? retried : REFUSED
}

function editVerdict(state: OracleReply, text: string): ManagerVerdict {
  if (state.status !== 'published' || state.publication !== 'published') return REFUSED
  // The manager typed the new text: it is theirs, whatever wrote the old one.
  return {
    accepted: true,
    next: text === state.text ? state : authorized(state, 'human', text),
  }
}

/** What a reply command must do from `state`: the move it makes, or its refusal. */
export function managerVerdict(
  state: OracleState,
  command: ManagerCommand,
  evidence: CommandEvidence,
): ManagerVerdict {
  if (command.kind === 'draft') return draftVerdict(state, command.text)
  if (command.kind === 'adopt_ai') return adoptVerdict(state, command.text)
  if (state === null) return NO_REPLY
  switch (command.kind) {
    case 'submit':
      return submitVerdict(state, evidence)
    case 'approve':
      return approveVerdict(state, command.onScreen, evidence)
    case 'reject':
      // An approver can always send a reply back, AI-assisted and stale or not.
      return state.status === 'pending_approval' && outsidePublication(state)
        ? { accepted: true, next: { ...state, status: 'rejected' } }
        : REFUSED
    case 'retry':
      return retryVerdict(state, evidence)
    case 'edit':
      return editVerdict(state, command.text)
    case 'delete':
      // A reply that was ever authorized keeps its publication evidence, and
      // the evidence keeps the reply. One that failed for certain starts over
      // in the same row, as the purge leaves a withdrawn reply; one whose
      // outcome is unknown is checked with Google first.
      if (state.status === 'publish_failed') {
        return state.publication === 'terminal' && !outcomeUnknown(state)
          ? { accepted: true, next: withdrawn(state) }
          : REFUSED
      }
      return (state.status === 'draft' || state.status === 'rejected') &&
        state.publication === null &&
        state.cycle === 0
        ? { accepted: true, next: null }
        : REFUSED
  }
}

// ── Publication events (worker, sweep, sync, policy) ──────────────────

export type PublicationEvent =
  /** A disconnect or a policy change ends a cycle nothing was sent for. The
   * reply returns to draft with its text. (A worker that may not claim AI
   * text ends the cycle too, and takes the text with it: `afterRefusedClaim`.) */
  | 'cancel'
  /** The worker takes the cycle: exactly one provider write may follow. */
  | 'claim'
  /** Google answered the write with success. */
  | 'provider_accepted'
  /** The write was refused inside RepKey; another execution may claim again. */
  | 'requeue'
  /** The last execution was refused inside RepKey: nothing was posted. */
  | 'fail_not_sent'
  /** Google answered 4xx: nothing was posted. */
  | 'fail_rejected'
  /** No read confirmed the write within its grace: outcome unknown. */
  | 'fail_unknown'
  /** Google shows exactly the text this attempt wrote. */
  | 'confirm'
  /** The cycle was never claimed and its recovery deadline passed. */
  | 'settle_unclaimed'
  /** Positive evidence that the claimed attempt never left RepKey. */
  | 'settle_never_sent'
  /** The read ladder ended without an answer. */
  | 'end_checks'
  /** Google shows a different reply: the attempt lost to provider truth. */
  | 'supersede'

export const PUBLICATION_EVENTS: ReadonlyArray<PublicationEvent> = [
  'cancel',
  'claim',
  'provider_accepted',
  'requeue',
  'fail_not_sent',
  'fail_rejected',
  'fail_unknown',
  'confirm',
  'settle_unclaimed',
  'settle_never_sent',
  'end_checks',
  'supersede',
]

const failed = (reply: OracleReply, lastFailure: OracleFailure): OracleReply => ({
  ...reply,
  status: 'publish_failed',
  publication: 'terminal',
  lastFailure,
})

const cancelled = (reply: OracleReply): OracleReply => ({
  ...reply,
  status: 'draft',
  publication: 'cancelled',
})

const is = (
  reply: OracleReply,
  status: OracleStatus,
  ...publications: OraclePublication[]
): boolean => reply.status === status && publications.includes(reply.publication)

/**
 * Whether a worker may take the reply's cycle and write to Google. The claim is
 * the last gate for AI text: it is sent while its binding is current, and
 * after that only if these words were claimed once before and nothing but the
 * ten minutes has passed since (they then went through while they were
 * current, and a later attempt or a retry does not wait on a window that has
 * closed). A changed input is never excused: it is what the AI draft purge
 * withdraws a reply for. AI text the gate refuses is not sent, by the cycle of
 * its approval or by the cycle of a retry: the worker withdraws the reply
 * (`afterRefusedClaim`).
 */
export const mayBeClaimed = (reply: OracleReply, evidence: CommandEvidence): boolean =>
  is(reply, 'approved', 'authorized') &&
  (!staleAiText(reply, evidence) ||
    (evidence.textClaimedBefore && evidence.aiInputsCurrent))

/**
 * Whether a worker's read of Google leaves the reply alone. A worker reads
 * Google before it claims, and recording that read is an observation of the
 * Review: the one that withdraws every unedited AI reply whose binding has run
 * out of time or whose inputs changed, when nothing of it has been dispatched
 * (`afterAiDraftPurge`, the replies past their window). So by the time a
 * worker would claim AI text, a stale binding has already withdrawn it, claimed
 * before or not: `mayBeClaimed` excuses the window for words claimed before,
 * and a read that comes first does not. A reply that survives the read meets
 * the claim as `mayBeClaimed` says.
 */
export const survivesTheWorkersRead = (
  reply: OracleReply,
  evidence: CommandEvidence,
): boolean => is(reply, 'approved', 'authorized') && !staleAiText(reply, evidence)

/** What one publication event does to a reply, or null when it does not apply. */
type PublicationMove = (reply: OracleReply) => OracleReply | null

// `sending`: RepKey's own authorizer refused the claimed write before anything
// was sent (the Property moved on after the claim).
const onCancel: PublicationMove = (reply) =>
  is(reply, 'approved', 'authorized', 'sending') ? cancelled(reply) : null

const onClaim: PublicationMove = (reply) =>
  is(reply, 'approved', 'authorized')
    ? { ...reply, publication: 'sending', attempts: reply.attempts + 1 }
    : null

const onProviderAccepted: PublicationMove = (reply) =>
  is(reply, 'approved', 'sending')
    ? { ...reply, publication: 'pending_observation' }
    : null

const onRequeue: PublicationMove = (reply) =>
  is(reply, 'approved', 'sending') ? { ...reply, publication: 'authorized' } : null

const onFailNotSent: PublicationMove = (reply) =>
  is(reply, 'approved', 'sending') ? failed(reply, 'retryable') : null

const onFailRejected: PublicationMove = (reply) =>
  is(reply, 'approved', 'sending') ? failed(reply, 'terminal_rejection') : null

const onFailUnknown: PublicationMove = (reply) =>
  is(reply, 'approved', 'sending', 'pending_observation')
    ? {
        ...reply,
        status: 'publish_failed',
        publication: 'ambiguous',
        lastFailure: 'ambiguous',
      }
    : null

// Only an attempt whose outcome is still open can be confirmed.
const onConfirm: PublicationMove = (reply) =>
  is(reply, 'approved', 'sending', 'pending_observation') || outcomeUnknown(reply)
    ? { ...reply, status: 'published', publication: 'published' }
    : null

const onSettleUnclaimed: PublicationMove = (reply) =>
  is(reply, 'approved', 'authorized') ? failed(reply, 'retryable') : null

const onSettleNeverSent: PublicationMove = (reply) =>
  is(reply, 'approved', 'sending') || outcomeUnknown(reply)
    ? failed(reply, 'retryable')
    : null

const onEndChecks: PublicationMove = (reply) =>
  is(reply, 'publish_failed', 'ambiguous') ? failed(reply, 'ambiguous') : null

// Terminal ambiguity only ended the automatic checks; its attempt is as open
// as before and loses to a different live reply like any other.
const onSupersede: PublicationMove = (reply) =>
  is(reply, 'approved', 'authorized', 'sending', 'pending_observation') ||
  outcomeUnknown(reply)
    ? { ...cancelled(reply), lastFailure: null }
    : null

/** Which of the moves above each event makes. Every one is written out by
 * hand; this only looks them up by name. */
const PUBLICATION_MOVES: Readonly<Record<PublicationEvent, PublicationMove>> = {
  cancel: onCancel,
  claim: onClaim,
  provider_accepted: onProviderAccepted,
  requeue: onRequeue,
  fail_not_sent: onFailNotSent,
  fail_rejected: onFailRejected,
  fail_unknown: onFailUnknown,
  confirm: onConfirm,
  settle_unclaimed: onSettleUnclaimed,
  settle_never_sent: onSettleNeverSent,
  end_checks: onEndChecks,
  supersede: onSupersede,
}

/** The reply after `event`, or null when the event does not apply to it. */
export function afterPublicationEvent(
  reply: OracleReply,
  event: PublicationEvent,
): OracleReply | null {
  return PUBLICATION_MOVES[event](reply)
}

/** The fields two replies must share to be the same reply state. The failure
 * class is part of the state only where it decides what may happen next. */
export function sameReplyState(left: OracleState, right: OracleState): boolean {
  if (left === null || right === null) return left === right
  const failureMatters =
    left.publication === 'terminal' || left.publication === 'ambiguous'
  return (
    left.status === right.status &&
    left.publication === right.publication &&
    left.cycle === right.cycle &&
    left.attempts === right.attempts &&
    left.text === right.text &&
    left.authorship === right.authorship &&
    (!failureMatters || left.lastFailure === right.lastFailure)
  )
}

/**
 * Whether `to` is `from` after at most `maxEvents` of `events`, each of which
 * must apply. A job execution or a sweep makes a short run of these moves; this
 * says whether what it did is one of the runs it is allowed.
 */
export function reachableBy(
  from: OracleReply,
  to: OracleReply,
  events: ReadonlyArray<PublicationEvent>,
  maxEvents: number,
): boolean {
  if (sameReplyState(from, to)) return true
  if (maxEvents === 0) return false
  return events.some((event) => {
    const next = afterPublicationEvent(from, event)
    return next !== null && reachableBy(next, to, events, maxEvents - 1)
  })
}

// ── Withdrawn AI text (the AI draft purge, and a claim the gate refuses) ──

/**
 * What a withdrawal leaves of a reply a manager once confirmed. Its
 * authorizations and attempts are evidence and they keep the reply, so it is
 * not deleted: its open cycle is cancelled, the AI text is removed, and with
 * no AI text left it claims no AI authorship. An empty draft, in which a
 * manager writes a new reply. The cycle count and the attempts stay: they are
 * the record.
 */
const withdrawn = (reply: OracleReply): OracleReply => ({
  ...reply,
  status: 'draft',
  publication: 'cancelled',
  lastFailure: null,
  text: '',
  authorship: 'human',
})

/**
 * A worker found AI text it may not send: its read of Google withdrew it
 * (`survivesTheWorkersRead`), or its claim refused it (`mayBeClaimed`).
 * Nothing is sent, and the reply is withdrawn on the spot, as the purge
 * withdraws it. Null when the reply is not one a claim can refuse so.
 */
export const afterRefusedClaim = (reply: OracleReply): OracleReply | null =>
  is(reply, 'approved', 'authorized') && reply.authorship === 'ai_assisted'
    ? withdrawn(reply)
    : null

/** Which AI-assisted replies one run of the AI draft purge reaches. */
export type AiDraftPurgeScope =
  /** Something they were generated from changed (the Review, the Property, its
   * AI settings), and the transaction that changed it runs the purge. */
  | 'every_ai_reply'
  /** A sync saw the Review again, unchanged. Nothing marks the moment the ten
   * minutes run out, so this is when a reply past them is withdrawn. */
  | 'replies_past_their_window'

/** Confirmed once, and nothing of its current cycle has left RepKey: the
 * cycle is waiting for a worker, or it was cancelled and the reply is a draft
 * again (perhaps submitted again since, or rejected). */
const confirmedAndNotDispatched = (reply: OracleReply): boolean =>
  is(reply, 'approved', 'authorized') ||
  (reply.publication === 'cancelled' &&
    (reply.status === 'draft' ||
      reply.status === 'pending_approval' ||
      reply.status === 'rejected'))

/**
 * The reply after the AI draft purge ran for it. The purge touches only
 * unedited AI text (a reply a manager wrote, or typed over, is never in its
 * reach), and what it does depends on how far the reply got:
 *
 *   - no manager ever confirmed it (a draft, awaiting approval, rejected, with
 *     no publication cycle): it is deleted;
 *   - it was confirmed and nothing of its current cycle has left RepKey, or it
 *     is back in draft after a cancelled cycle: it is withdrawn, not deleted;
 *   - a worker has claimed it, or its cycle ended published or failed: left
 *     alone. Its text may be on Google, and the attempt evidence describes it.
 *
 * `pastItsWindow`: the reply's ten-minute adoption window has passed.
 */
export function afterAiDraftPurge(
  state: OracleState,
  scope: AiDraftPurgeScope,
  pastItsWindow: boolean,
): OracleState {
  if (state === null || state.authorship !== 'ai_assisted') return state
  if (scope === 'replies_past_their_window' && !pastItsWindow) return state
  if (state.publication === null) return null
  return confirmedAndNotDispatched(state) ? withdrawn(state) : state
}

// ── A guest edit ──────────────────────────────────────────────────────

/**
 * What a guest edit does to a reply a manager wrote and put forward before it,
 * or null when it leaves the reply as it is. A reply written for the review
 * as it stood does not answer the edited one, so one that a single click
 * could still publish is taken back to draft, with its text: a reply awaiting
 * approval, and one whose publication failed and whose cycle has ended
 * (trying it again keeps the approval it got for the earlier review). That
 * includes the failure whose outcome was never learned: proof that it never
 * left RepKey would let a retry send it, and nothing else can move it once
 * the review has changed. The cycle count and the attempts stay: they are the
 * record.
 *
 * Everything else is left to its owner. A draft or a rejected reply is in
 * nobody's queue. A published reply is what Google shows. An open cycle, one
 * whose read ladder is still running among them, is cancelled by Review's own
 * write for stale publications. Unedited AI text is the AI draft purge's,
 * above.
 */
export const afterGuestEdit = (reply: OracleReply): OracleReply | null => {
  if (reply.authorship !== 'human') return null
  if (reply.status === 'pending_approval' && outsidePublication(reply)) {
    return { ...reply, status: 'draft' }
  }
  const failedAndEnded =
    reply.status === 'publish_failed' && reply.publication === 'terminal'
  return failedAndEnded ? { ...cancelled(reply), lastFailure: null } : null
}

/**
 * Whether a guest edit also closes the last attempt of the reply it takes
 * back. An attempt is confirmed, or loses to another reply, only by a read of
 * Google made for the review revision it was sent for. After the edit every
 * read is made for the new revision, so an attempt whose outcome is still
 * unknown can never be settled by one, and it is closed with the reply. An
 * attempt that already says how it ended keeps saying so.
 */
export const guestEditClosesTheAttempt = (reply: OracleReply): boolean =>
  afterGuestEdit(reply) !== null && outcomeUnknown(reply)

// ── A reviewed removal, and Undo of a replaced draft ──────────────────
//
// Written from the reply voice design ("When removal leaves nothing", "When
// replacing a saved draft" and "Undo to a previously empty editor"). A
// confirmed detail change works on a saved draft and nothing else: a rejected
// reply is reopened first, and one in or after publication is not a draft.
// Undo submits a `reply-restore-v1` receipt, which names exactly one saved
// revision. The receipt's signature, deadlines and the actor's permission are
// evidence, as the binding of AI text is above.

/** Never authorised: no cycle, no publication state and nothing claimed. */
const neverAuthorised = (reply: OracleReply): boolean =>
  reply.publication === null && reply.cycle === 0 && reply.attempts === 0

/** Kept after a cancelled cycle. Its authorisations and attempts are the
 * record, and the record keeps the row. */
const retainedAfterCancellation = (reply: OracleReply): boolean =>
  reply.publication === 'cancelled' && reply.cycle > 0

export type DetailChangeVerdict =
  | Readonly<{ accepted: true; outcome: 'text'; next: OracleReply }>
  /** The row is deleted, as Delete would delete it. */
  | Readonly<{ accepted: true; outcome: 'removed'; next: null }>
  /** The row is emptied in place and keeps its cycle, attempts and
   * cancelled state. */
  | Readonly<{ accepted: true; outcome: 'cleared'; next: OracleReply }>
  | Readonly<{ accepted: false }>

const NO_DETAIL_CHANGE: DetailChangeVerdict = { accepted: false }

/** What a confirmed detail change does when `resultText` is all that remains
 * of the reply. Removing visible text makes the reply the manager's own. */
export function detailChangeVerdict(
  state: OracleState,
  resultText: string,
): DetailChangeVerdict {
  if (state === null || state.status !== 'draft' || !outsidePublication(state)) {
    return NO_DETAIL_CHANGE
  }
  if (resultText !== '') {
    return {
      accepted: true,
      outcome: 'text',
      next: { ...state, text: resultText, authorship: 'human' },
    }
  }
  if (neverAuthorised(state)) return { accepted: true, outcome: 'removed', next: null }
  // Never an open or uncertain publication: those are not drafts outside
  // publication, and were refused above.
  return retainedAfterCancellation(state)
    ? {
        accepted: true,
        outcome: 'cleared',
        next: { ...state, text: '', authorship: 'human' },
      }
    : NO_DETAIL_CHANGE
}

/** A `reply-restore-v1` receipt as the composer holds it. */
export type RestoreReceipt = Readonly<{
  /** The manager whose save replaced the predecessor. */
  actor: string
  /** The saved reply the replacement became. */
  successor: ReplyOnScreen
  /** The predecessor's words and the cycle it was saved in. */
  prior: Readonly<{ text: string; cycle: number }>
}>

export type RestoreEvidence = Readonly<{
  /** The manager asking for the Undo. */
  actor: string
  /** They may still manage replies for the property. */
  mayManage: boolean
  /** The receipt's signature holds and none of its deadlines has passed. */
  receiptCurrent: boolean
  /** The reply that is stored, or null when the review has none. */
  stored: ReplyOnScreen | null
}>

/**
 * The receipt a save that replaces `before` with `after` returns, or null.
 * Only a saved draft a manager owns can be brought back. Replacing an adopted
 * AI suggestion invalidates it for good, and a blank predecessor exists only
 * as a row kept after a cancelled cycle. A new draft over nothing has no
 * predecessor: its Undo deletes it instead (`undoNewDraftVerdict`).
 */
export function receiptOnReplace(
  before: OracleState,
  after: ReplyOnScreen,
  actor: string,
): RestoreReceipt | null {
  if (before === null || before.status !== 'draft' || !outsidePublication(before)) {
    return null
  }
  if (before.authorship !== 'human') return null
  if (before.text === '' && !retainedAfterCancellation(before)) return null
  return { actor, successor: after, prior: { text: before.text, cycle: before.cycle } }
}

/**
 * What Undo with `receipt` and the exact prior `words` does. It restores the
 * predecessor in one new revision of the same row: its words, as the manager's,
 * and nothing of the row's record. Any later write moved the revision the
 * receipt names, whatever words the reply holds now: a reopened rejection, a
 * disposal, another Undo, or the same Undo whose success was not heard.
 */
export function restoreVerdict(
  state: OracleState,
  receipt: RestoreReceipt,
  words: string,
  evidence: RestoreEvidence,
): ManagerVerdict {
  // Lost access clears protected content: nothing is restored for it.
  if (!evidence.mayManage || !evidence.receiptCurrent) return REFUSED
  // Never another manager's state.
  if (receipt.actor !== evidence.actor) return REFUSED
  // A deleted reply is never brought back by a token.
  if (state === null || evidence.stored === null) return NO_REPLY
  if (
    receipt.successor.id !== evidence.stored.id ||
    receipt.successor.revision !== evidence.stored.revision
  ) {
    return REFUSED
  }
  if (state.status !== 'draft' || !outsidePublication(state)) return REFUSED
  if (state.cycle !== receipt.prior.cycle || words !== receipt.prior.text) return REFUSED
  // Only a verified restoration writes blank text, and only into a kept row.
  if (words === '' && !retainedAfterCancellation(state)) return REFUSED
  return { accepted: true, next: { ...state, text: words, authorship: 'human' } }
}

/**
 * Undo of a draft that was saved over no reply: the guarded delete of its
 * exact revision. A replacement, or a row that has a publication record, is
 * never deleted.
 */
export function undoNewDraftVerdict(
  state: OracleState,
  onScreen: ReplyOnScreen,
  stored: ReplyOnScreen | null,
): ManagerVerdict {
  if (state === null || stored === null) return NO_REPLY
  if (onScreen.id !== stored.id || onScreen.revision !== stored.revision) return REFUSED
  return state.status === 'draft' && neverAuthorised(state)
    ? { accepted: true, next: null }
    : REFUSED
}
