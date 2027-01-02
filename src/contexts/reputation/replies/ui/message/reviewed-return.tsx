// Inbox thread — the reviewed decision on the property's reply message.
//
// The server decides, for one held detail, whether the reply on screen may be
// approved, retried, edited or returned to draft (`ReviewedAction`). This file
// turns that decision into the controls the message may show, and owns the
// confirmation of a return. It never grants anything the legacy view did not
// already offer: it only removes publication controls, or replaces approval or
// retry with Return to draft. Reject, Delete reply and the check-only path for
// an uncertain send stay as the legacy view offers them; the server enforces
// each of those independently.
import { useState, type ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { useReplyConfirmationHold } from '#/contexts/reputation/replies/ui/use-reply-confirmation-hold'
import type { ReviewedAction } from '../../reviewed-reply.contracts'
import { sameAction } from '../composer/reviewed-screen'
import type { ReplyMessageAction } from './reply-message-view'

/**
 * What the thread receives for the reply it shows. `action` is the server's
 * decision from the same held detail as the guest review and the reply; null
 * means no usable decision. `invalidated` is the client having observed a
 * change to any value the decision is bound to. `onReturn` sends the exact
 * return command for `action`; the caller authenticates, refreshes and
 * acknowledges. Undefined in place of the whole object keeps the legacy UI.
 */
export type ReviewedThread = Readonly<{
  action: ReviewedAction | null
  invalidated: boolean
  onReturn: () => Promise<void>
}>

/** The reply as the message shows it, for matching the decision to it. */
export type ReviewedShown = Readonly<{
  id: string
  reviewId: string
  stateRevision: number
  publicationCycle: number
}>

export type ReturnOffer = Readonly<{
  action: ReviewedAction
  reasons: readonly string[]
  description: string
  onReturn: () => Promise<void>
}>

export type ReviewedGate = Readonly<{
  actions: readonly ReplyMessageAction[]
  offer: ReturnOffer | null
  /** Why a publication control is missing, when no return replaces it. */
  notice: string | null
}>

export const RETURN_COPY = {
  changed: 'Review changed. Check the customer’s latest review and submit again.',
  missing: 'Review again before publishing.',
  wording:
    'This wording is no longer available. Return to draft to edit it or choose another.',
  writer: 'The AI suggestion behind this reply can no longer be published.',
  signer:
    'The signer needs review. Return to draft to keep your reply and fix the signature.',
  contact:
    'The contact needs review. Return to draft to keep your reply and fix the contact details.',
  details:
    'An attached part needs review. Return to draft to keep your reply and fix it.',
  content:
    'This reply needs a change before it can be published. Return to draft to edit it.',
  withdraws:
    'This is an unchanged AI suggestion. Returning it withdraws the suggestion and clears its words. Nothing is published, and you will write or draft the reply again.',
  keepsManual:
    'Your words, language and attached parts stay in the draft. Nothing is published. Fix what needs attention, then submit the reply again.',
  keepsLocal:
    'The words and language stay in the draft. Nothing is published. Edit the wording or choose another, then submit the reply again.',
  unavailable:
    'RepKey could not check whether this reply can go ahead. Reload the page to check it again.',
  invalidated:
    'This reply changed since it was shown. Reload the page to review the latest version.',
  changedWhileOpen:
    'This reply changed while this was open. Cancel and review the latest version.',
} as const

type DecisionKind = ReviewedAction['decision']['kind']

/** The controls a reviewed decision must allow; anything else is kept as is. */
const REQUIRES: Partial<Record<ReplyMessageAction, DecisionKind>> = {
  approve: 'approve',
  retry: 'retry',
  editPublished: 'edit',
}

/** A decision about another reply, revision, cycle or review authorises nothing. */
function describing(
  action: ReviewedAction | null,
  reply: ReviewedShown | null,
): ReviewedAction | null {
  if (!action || !reply) return null
  return action.reviewId === reply.reviewId &&
    action.expectedReply.id === reply.id &&
    action.expectedReply.stateRevision === reply.stateRevision &&
    action.observedCycle === reply.publicationCycle
    ? action
    : null
}

function attachedKinds(action: ReviewedAction): ReadonlySet<string> {
  return new Set(action.warnings.flatMap((group) => group.parts.map((part) => part.kind)))
}

/** Every independent reason the server established, in a fixed order. */
export function returnReasons(action: ReviewedAction): readonly string[] {
  const listed: readonly string[] =
    action.decision.kind === 'return' ? action.decision.reasons : []
  const kinds = attachedKinds(action)
  const named = kinds.has('signer') || kinds.has('contact')
  const reasons: string[] = []
  if (listed.includes('changed')) reasons.push(RETURN_COPY.changed)
  if (listed.includes('missing')) reasons.push(RETURN_COPY.missing)
  if (listed.includes('wording') || action.staleSelection)
    reasons.push(RETURN_COPY.wording)
  if (listed.includes('writer')) reasons.push(RETURN_COPY.writer)
  if (kinds.has('signer')) reasons.push(RETURN_COPY.signer)
  if (kinds.has('contact')) reasons.push(RETURN_COPY.contact)
  if (listed.includes('details') && !named) reasons.push(RETURN_COPY.details)
  if (listed.includes('content')) reasons.push(RETURN_COPY.content)
  return reasons
}

/** What a return keeps, and the warning before an AI suggestion is withdrawn. */
export function returnDescription(action: ReviewedAction): string {
  if (action.decision.kind === 'return' && action.decision.cause === 'ai_draft_withdrawn')
    return RETURN_COPY.withdraws
  return action.origin === 'local' ? RETURN_COPY.keepsLocal : RETURN_COPY.keepsManual
}

/**
 * The controls the reply message may show. Without `reviewed` the legacy
 * actions are returned untouched. With it, approval, retry and editing a
 * published reply need a matching current decision; a return replaces
 * approval or retry on a pending or failed reply, never on an uncertain send.
 */
export function reviewedGate({
  actions,
  reply,
  reviewed,
}: Readonly<{
  actions: readonly ReplyMessageAction[]
  reply: ReviewedShown | null
  reviewed?: ReviewedThread
}>): ReviewedGate {
  if (!reviewed || !actions.some((action) => REQUIRES[action] !== undefined))
    return { actions, offer: null, notice: null }
  const current = reviewed.invalidated ? null : describing(reviewed.action, reply)
  const kind = current?.decision.kind
  const kept = actions.filter(
    (action) => REQUIRES[action] === undefined || REQUIRES[action] === kind,
  )
  const advances = actions.includes('approve') || actions.includes('retry')
  const offer: ReturnOffer | null =
    current && kind === 'return' && advances
      ? {
          action: current,
          reasons: returnReasons(current),
          description: returnDescription(current),
          onReturn: reviewed.onReturn,
        }
      : null
  const withheld = kept.length < actions.length && offer === null
  const notice = withheld
    ? reviewed.invalidated
      ? RETURN_COPY.invalidated
      : RETURN_COPY.unavailable
    : null
  return { actions: kept, offer, notice }
}

function ReasonList({
  id,
  reasons,
}: Readonly<{ id?: string; reasons: readonly string[] }>): ReactNode {
  if (reasons.length === 0) return null
  return (
    <ul id={id} className="mt-2 space-y-1 text-xs text-foreground">
      {reasons.map((reason) => (
        <li key={reason}>{reason}</li>
      ))}
    </ul>
  )
}

/**
 * Return to draft and its confirmation. The offer is frozen when the dialog
 * opens: a newer render never fills in the command, and a change observed
 * while it is open disables the confirm instead of replacing what it returns.
 * Cancel makes no request. A refusal keeps the dialog open with the refusal
 * shown (`ConfirmationDialog`), and a second press while one runs is ignored.
 */
export function ReviewedReturnAction({
  offer,
  isSaving,
  reasonsId,
}: Readonly<{
  offer: ReturnOffer | null
  isSaving: boolean
  reasonsId: string
}>): ReactNode {
  const [frozen, setFrozen] = useState<ReturnOffer | null>(null)
  const holdReply = useReplyConfirmationHold()
  const shown = frozen ?? offer
  if (shown === null) return null
  const stillCurrent =
    frozen === null || (offer !== null && sameAction(frozen.action, offer.action))
  const setOpen = (open: boolean) => {
    setFrozen(open ? offer : null)
    holdReply(open)
  }

  return (
    <>
      {offer !== null && (
        <Button
          size="sm"
          disabled={isSaving}
          aria-describedby={offer.reasons.length > 0 ? reasonsId : undefined}
          onClick={() => setOpen(true)}
        >
          Return to draft
        </Button>
      )}
      <ConfirmationDialog
        open={frozen !== null}
        onOpenChange={setOpen}
        title="Return this reply to draft?"
        description={shown.description}
        cancelLabel="Cancel"
        confirmLabel="Return to draft"
        pendingLabel="Returning…"
        confirmDisabled={!stillCurrent}
        onConfirm={() => (frozen ? frozen.onReturn() : undefined)}
      >
        <ReasonList reasons={shown.reasons} />
        {!stillCurrent && (
          <p role="status" className="text-xs text-negative">
            {RETURN_COPY.changedWhileOpen}
          </p>
        )}
      </ConfirmationDialog>
    </>
  )
}

/** The reasons under the action row, and why a control is missing. */
export function ReviewedFeedback({
  offer,
  notice,
  reasonsId,
}: Readonly<{
  offer: ReturnOffer | null
  notice: string | null
  reasonsId: string
}>): ReactNode {
  return (
    <>
      {offer !== null && <ReasonList id={reasonsId} reasons={offer.reasons} />}
      {notice !== null && (
        // It can appear while the reply is on screen, when a change is observed.
        <p role="status" className="mt-2 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
    </>
  )
}
