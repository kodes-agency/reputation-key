// Inbox detail — the edit-and-republish editor for a reply that already
// reached Google, plus the open-focus hook every reply editing surface shares.
// The read-only views that used to share this file (`ReviewReplyApproved`,
// `ReviewReplyPublished`, `ReviewReplyMirror`) are gone: every read-only reply
// state is one message in the thread now, rendered by `reply-message.tsx`.
//
// The hook lives here because this is the only editor module nothing else in
// the editor chain imports, so `reply-status-view.tsx` can reach it without a
// cycle — for the composer it routes to as well as for the editor below.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { Textarea } from '#/components/ui/textarea'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { ReplyVoiceLeavePrompt } from '#/contexts/reputation/library/ui/reply-voice-scope'
import { unfilledReplySlotsMessage } from '#/contexts/reputation/replies/contracts'
import {
  GOOGLE_REPLY_COMMENT_MAX_BYTES,
  replyCommentByteLength,
  replyCommentProblem,
} from '#/shared/google-provider-control/reply-comment'
import { putCaretIn } from './composer-caret'
import {
  REPLY_COUNTER_FROM_BYTES,
  DOCK_SURFACE_CLASS,
  useDockTextareaClass,
  useDockTextRowClass,
} from './composer-dock-rows'
import { useIsWritingView } from './composer-presentation'
import { replyTextProblem } from './reply-text-problem'
import { ReplyFoot } from './writing-foot'
import { useReplyConfirmationHold } from '#/contexts/reputation/replies/ui/use-reply-confirmation-hold'

/**
 * Puts the caret in a reply editing surface as it opens, and brings it just
 * far enough into view to be seen.
 *
 * Every one of these surfaces mounts at the FOOT of the pane's scroller, in a
 * different subtree from the thread button that opened it — routinely below
 * the fold on an item with any handling history, so without this the click
 * reads as "nothing happened". On the rejected path the trigger is worse than
 * far away: reopening drafts the reply, which re-resolves the message to
 * `compose` and unmounts the very button that was focused, dropping focus to
 * `<body>`.
 *
 * `active` is a real dependency rather than a guard read once at mount: that
 * same rejected path mounts the composer on the commit that lands the drafted
 * reply in the cache, one commit BEFORE the pane raises its edit target, so
 * the focus has to follow the flag rather than the mount.
 *
 * Revealing it goes through `putCaretIn`, which moves region 4's own scroller
 * and refuses to touch anything above it. This used to be
 * `focus({ preventScroll: true })` followed by
 * `field.scrollIntoView({ block: 'nearest' })`, and that second call scrolled
 * the wrong box: `scrollIntoView` walks EVERY scrollable ancestor, an
 * `overflow: hidden` box is still programmatically scrollable, and the pane's
 * column is exactly that — so opening this editor scrolled region 1 (the
 * header: Close detail, Escalate / Resolve, the copy menu) and region 2 (the
 * case strip) off the top of a box with no scrollbar, no wheel and no touch to
 * bring them back. The reply half of the same defect was fixed in
 * `reply-status-view.tsx`; this is the published-editor half, and unlike that
 * one this surface pins no scroller of its own, so the region's backstop is
 * the box that moves.
 */
function useEditorOpenFocus(active = true) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) return
    const field = ref.current?.querySelector('textarea')
    if (!field) return
    putCaretIn(field)
  }, [active])
  return ref
}

export function PublishedReplyFooter({
  text,
  isSaving,
  onCancel,
  blockedReason,
  blockedReasonId,
  problem = null,
  action,
  children,
}: Readonly<{
  text: string
  isSaving: boolean
  onCancel: () => void
  blockedReason: string | null
  blockedReasonId: string
  /** What the last attempt came to. The dock draws it as `children`. */
  problem?: string | null
  action: ReactNode
  children?: ReactNode
}>) {
  const isWriting = useIsWritingView()
  const byteCount = replyCommentByteLength(text)
  const isOverLimit = byteCount > GOOGLE_REPLY_COMMENT_MAX_BYTES
  return (
    <ReplyFoot
      bytes={byteCount}
      messages={[
        {
          key: 'blocked',
          id: blockedReasonId,
          text: blockedReason ?? replyTextProblem(text),
        },
        { key: 'problem', text: problem },
      ]}
    >
      {byteCount >= REPLY_COUNTER_FROM_BYTES && !isWriting && (
        <span
          className={`px-1.5 text-xs tabular-nums ${isOverLimit ? 'text-negative' : 'text-muted-foreground'}`}
        >
          {byteCount}/{GOOGLE_REPLY_COMMENT_MAX_BYTES}
        </span>
      )}
      {/* On a phone they take the two ends of the row, and `Cancel` has its words on the
          edge. */}
      <div
        className={
          isWriting ? '-ml-3 flex grow justify-between gap-2' : 'ml-auto flex gap-2'
        }
      >
        <Button size="sm" variant="ghost" disabled={isSaving} onClick={onCancel}>
          Cancel
        </Button>
        {action}
      </div>
      {blockedReason !== null && !isWriting && (
        <p id={blockedReasonId} className="basis-full px-1.5 text-xs text-negative">
          {blockedReason}
        </p>
      )}
      {!isWriting && children}
    </ReplyFoot>
  )
}

/** The reply as this editor needs it. The two fields it does not read are the
 *  shape the pane's other reply surfaces share, so one literal fits them all. */
type ReplyView = Readonly<{
  text: string
  publishedAt: Date | null
  rejectionReason: string | null
  googleReplyAbsent?: boolean
  googleReplyRemovalRevision?: number
}>

export function publishedReplyConfirmation(
  googleReplyAbsent = false,
  hasDetails = false,
) {
  if (googleReplyAbsent) {
    return {
      title: 'Publish this reply again on Google?',
      description: hasDetails
        ? 'Review the affected details below. Confirming publishes the resulting text again on Google.'
        : 'Your previous reply was removed from Google. Confirm to publish the text below again.',
      confirmLabel: 'Confirm & publish',
    }
  }
  return {
    title: hasDetails
      ? 'Remove old details and update this Google reply?'
      : 'Confirm and update this Google reply?',
    description: hasDetails
      ? 'Your edit affects details attached to this reply. Decide each one below. Confirming replaces the current Google reply with the result shown here, and RepKey keeps the update pending until Google confirms it is live.'
      : 'This records your confirmation and starts replacing the current Google reply with the exact text shown here. RepKey keeps the update pending until Google confirms it is live.',
    confirmLabel: 'Confirm & update',
  }
}

/**
 * Inline editor for a published reply (edit-and-republish). Saving re-enters
 * the durable publication machine — the provider update is an upsert, so the
 * Google-visible reply is updated in place, never duplicated.
 */
export function ReviewReplyPublishedEditor({
  reply,
  isSaving,
  onSave,
  onCancel,
}: Readonly<{
  reply: ReplyView
  isSaving: boolean
  onSave: (text: string, expectedRemovalRevision?: number) => Promise<unknown>
  onCancel: () => void
}>) {
  const [text, setText] = useState(reply.text)
  // Capture what the dialog was opened on. A refresh cannot turn an update
  // into permission to restore or substitute a different removal.
  const [confirmation, setConfirmation] = useState<ReplyView | null>(null)
  const shown = confirmation ?? reply
  const publishBlockedReason =
    shown.googleReplyAbsent && shown.googleReplyRemovalRevision === undefined
      ? 'Refresh this review before publishing the reply again.'
      : unfilledReplySlotsMessage(text)
  const publishBlockedReasonId = useId()
  // Per instance, not the module constant it used to be: the desktop panel is
  // `hidden md:flex` rather than unmounted, so a fixed id could in principle be
  // in the document twice and point the second field's label at the first.
  const headingId = useId()
  // Split from `isSaving` on purpose: these are the reasons the manager can do
  // something about, and the trigger has to stay reachable to say so.
  // Untrimmed, like the counter of bytes: `onSave(text)` sends the text as typed and
  // `editPublishedReplyFn`'s DTO applies the rule before the use case trims
  // (reply-read.ts `draftReplyDto`). Gating on the trimmed text enabled a save
  // the server refused for a trailing line feed, behind a red counter.
  const isBlocked = replyCommentProblem(text) !== null || publishBlockedReason !== null
  const canSave = !isBlocked && !isSaving
  // This editor exists only because someone pressed Edit reply, so it always
  // takes the focus on mount.
  const openRef = useEditorOpenFocus()
  const textClass = useDockTextareaClass()
  const textRowClass = useDockTextRowClass()
  const holdReply = useReplyConfirmationHold()

  return (
    // The dock's two writing rows (plan v2.1 row 14, `composer-dock-rows.ts`).
    // This root was a `space-y-3` block — a block box, `min-height: auto` — so
    // region 4's cap could not reach the textarea, and a long live edit at
    // 320x568 put `Review update` 57 px below the viewport. As the surface's
    // column, the text row now absorbs the deficit and the foot keeps the
    // primary on screen. The textarea also drops its own box: inside the dock
    // it drew a second edge, and the count sat on the dock's left border.
    <div ref={openRef} className={DOCK_SURFACE_CLASS}>
      {/* Unlike a draft, these words are saved nowhere until the update is confirmed. */}
      <ReplyVoiceLeavePrompt
        dirty={text !== reply.text}
        description="Your changes to the published reply will be lost."
      />
      {/* No `border-t pt-4`, no visible heading and no `Republishes to Google`
          badge any more. This editor opens INSIDE region 4
          (`reply-composer.tsx`), whose `REGION_CLASS` already draws the rule
          above it — so the border was a second, inset rule — and whose row-9
          editing band already says the fact once, in the one line it exists to
          be: "Editing a live reply · republishes to Google". Heading plus badge
          plus band stated it three times under two rules. Same reasoning, and
          the same `border-t`, as `reply-form.tsx`.

          The heading itself survives as the field's LABEL only. The band's id
          is not reachable from here: `reply-composer.tsx` mints `bandId` with
          `useId()` and hands it to `ComposerModeRow` as `lockedById` and to
          nothing in the reply slot, and the slot is an opaque `ReactNode` built
          by the pane. Re-pointing `aria-labelledby` at the band therefore needs
          the region to thread that id into the slot (see the PR report). Until
          it does, `sr-only` is the right trade: an unlabelled textarea — a
          screen reader announcing "edit text" and nothing about which reply is
          being republished to Google — is worse than a sentence no sighted
          reader ever sees. It also keeps the field's accessible name exactly
          `Edit published reply`, which `reply-composer.stories.tsx` and
          `reply-form.stories.tsx` both query by. */}
      <div className={textRowClass}>
        <h2 id={headingId} className="sr-only">
          Edit published reply
        </h2>
        <Textarea
          aria-labelledby={headingId}
          dir="auto"
          className={textClass}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          disabled={isSaving}
        />
      </div>
      <PublishedReplyFooter
        text={text}
        isSaving={isSaving}
        onCancel={onCancel}
        blockedReason={publishBlockedReason}
        blockedReasonId={publishBlockedReasonId}
        action={
          <ConfirmationDialog
            trigger={
              <Button
                size="sm"
                // The same rule the thread message's Confirm & publish follows:
                // a natively disabled button leaves the tab order and takes its
                // `aria-describedby` with it, so the one sentence naming the
                // unfilled placeholder becomes reachable by no keyboard and no
                // screen reader. Blocked stays focusable and refuses the click;
                // `isSaving` keeps the native attribute, because it has nothing
                // to explain and nothing the reader can act on.
                disabled={isSaving}
                aria-disabled={isBlocked}
                aria-describedby={isBlocked ? publishBlockedReasonId : undefined}
                // `AlertDialogTrigger` composes this ahead of its own handler
                // and honours a prevented default, so the dialog stays shut.
                onClick={(event) => {
                  if (isBlocked) event.preventDefault()
                }}
              >
                Review update
              </Button>
            }
            {...publishedReplyConfirmation(shown.googleReplyAbsent)}
            cancelLabel="Keep editing"
            pendingLabel="Confirming…"
            confirmDisabled={!canSave}
            // The pane keeps the reply it shows while this dialog is open. A
            // refused update re-reads the reply, and once it is no longer
            // `published` the pane's edit target is not live and this editor
            // goes, with the dialog drawn inside it.
            onOpenChange={(open) => {
              setConfirmation(open ? reply : null)
              holdReply(open)
            }}
            // A refused update stays in the dialog (the edit mutation passes no
            // toast) and the caller closes the editor only after a save resolves.
            onConfirm={() =>
              shown.googleReplyAbsent
                ? onSave(text, shown.googleReplyRemovalRevision)
                : onSave(text)
            }
          >
            {shown.googleReplyAbsent && (
              <p className="break-words whitespace-pre-wrap">{text}</p>
            )}
          </ConfirmationDialog>
        }
      />
    </div>
  )
}
