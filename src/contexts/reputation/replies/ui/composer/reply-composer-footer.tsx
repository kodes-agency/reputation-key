import { useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { putCaretIn } from './composer-caret'
import { Globe2, Undo2 } from 'lucide-react'
import { Badge } from '#/components/ui/badge'
import {
  RowActionsItem,
  RowActionsMenu,
  RowActionsSeparator,
} from '#/components/ui/row-actions-menu'
import {
  GOOGLE_REPLY_COMMENT_MAX_BYTES,
  replyCommentByteLength,
} from '#/shared/google-provider-control/reply-comment'
import { Button } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'
import { REPLY_COUNTER_FROM_BYTES } from './composer-dock-rows'
import { useIsWritingView } from './composer-presentation'
import { ReplyFoot, WayOutButton, type WayOut } from './writing-foot'
import { MessageAction, type WritingMessage } from './writing-messages'
import { FORWARD, isTouchScreen } from './writing-touch'
import type { ReplyAutosaveStatus } from '#/contexts/reputation/replies/ui/use-reply-autosave'

// Preview is local to this draft. The same Submit control, checks and
// autosave coordinator stay mounted throughout the preview.
export function useReplyPreview({
  text,
  propertyName,
  field,
  caretRequest = 0,
  suggestionVisible,
}: {
  text: string
  propertyName?: string | null
  field: RefObject<HTMLTextAreaElement | null>
  caretRequest?: number
  suggestionVisible: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  // An explicit request to write (including R) restores the textarea before
  // the existing caret effect runs. Keep alternative suggestions separate.
  const [shownFor, setShownFor] = useState<number | null>(null)
  const available = !suggestionVisible && text.trim().length > 0
  const open = available && shownFor === caretRequest
  const focusPreview = () => panel.current?.focus()
  const focusText = () => {
    if (field.current) putCaretIn(field.current)
  }
  return {
    id,
    text,
    open,
    available,
    /** Opens the preview and leaves the focus where it is. */
    show: () => setShownFor(caretRequest),
    /** Closes it for something else that takes the focus. */
    hide: () => setShownFor(null),
    focusPreview,
    focusText,
    /** At once and not a frame later: a phone opens its keyboard only within the tap. */
    close: () => {
      flushSync(() => setShownFor(null))
      focusText()
    },
    body: open ? (
      <div
        id={id}
        ref={panel}
        tabIndex={-1}
        role="region"
        aria-label="Draft preview"
        className="space-y-3 p-4 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold wrap-anywhere">
            {propertyName ?? 'Google reply'}
          </span>
          <Badge variant="neutral">Draft preview</Badge>
        </div>
        <p dir="auto" className="leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {text}
        </p>
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Globe2 aria-hidden="true" className="size-3.5 shrink-0 text-link" />
          This reply needs approval before it goes to Google.
        </p>
      </div>
    ) : null,
  }
}

type Undo = Readonly<{ run: () => void; opensDialog: boolean }>

/** What a phone's writing view shows and the dock does not. */
type WritingProps = Readonly<{
  /** The save failed, in words; without it the words of `error`. */
  saveProblem?: string | null
  /** Why the words cannot be sent, where the dock has only the count to say it. */
  blockedReason?: string | null
  /** The way on that stands with the reason why the reply cannot be sent. */
  blockedAction?: ReactNode
  /** What comes after saving and sending, by priority. */
  messages: readonly WritingMessage[]
  /** AI is at work or its words wait: this takes the place of the tools. */
  wayOut: WayOut | null
  /** A suggestion stands in the place of the text. */
  adopt: Readonly<{ run: () => void; pending: boolean; disabled: boolean }> | null
  /** The reply cannot be sent while AI writes another one. */
  isDrafting: boolean
}>

type Props = Readonly<{
  preview?: ReturnType<typeof useReplyPreview>
  /** Read for `Try saving again` only; the status itself is printed in the dock's head. */
  status: ReplyAutosaveStatus
  error: string | null
  canSubmit: boolean
  submitBlockedReason: string | null
  disabled: boolean
  isSubmitting: boolean
  onRetrySave: () => Promise<void>
  onSubmit: () => Promise<void>
  /** The controls at the start of the row. */
  tools: ReactNode
  /** The caller's items of More; `Preview`, `Undo` and `Delete draft` follow. */
  moreItems: ReactNode
  /** Full-width lines under the row. */
  notices: ReactNode
  moreOpen: boolean
  onMoreOpenChange: (open: boolean) => void
  undo: Undo | null
  onDelete?: () => Promise<unknown>
  /** `Delete draft` asks before it deletes. */
  deleteOpensDialog?: boolean
  /** What runs now would refuse a deletion, and More is open to everything else. */
  deleteWaits?: boolean
  writing?: WritingProps
}>

type MoreProps = Pick<
  Props,
  | 'preview'
  | 'disabled'
  | 'moreItems'
  | 'moreOpen'
  | 'onMoreOpenChange'
  | 'undo'
  | 'onDelete'
  | 'deleteOpensDialog'
  | 'deleteWaits'
> &
  Readonly<{
    /** It stands between the tools and `Send for approval`: the words give way first. */
    isCrowded: boolean
  }>

function MoreMenu(props: MoreProps) {
  const isWriting = useIsWritingView()
  // A closing menu gives the focus back to its own button. An item that moves it
  // somewhere else leaves the move here, to run once the menu has closed.
  const afterClose = useRef<(() => void) | null>(null)
  const { preview, undo, onDelete } = props
  const canPreview = preview?.available ?? false
  const hasActions = canPreview || undo !== null || onDelete !== undefined
  if (!props.moreItems && !hasActions) return null
  return (
    <RowActionsMenu
      name="this reply"
      triggerLabel="More"
      iconBelow={isWriting && props.isCrowded ? '@narrow' : undefined}
      variant={isWriting ? 'ghost' : 'outline'}
      width="wide"
      disabled={props.disabled}
      open={props.moreOpen}
      onOpenChange={props.onMoreOpenChange}
      onCloseAutoFocus={(event) => {
        const run = afterClose.current
        if (!run) return
        afterClose.current = null
        event.preventDefault()
        run()
      }}
    >
      {props.moreItems}
      {props.moreItems && hasActions ? <RowActionsSeparator /> : null}
      {preview && canPreview && (
        <RowActionsItem
          onSelect={() => {
            preview.show()
            afterClose.current = preview.focusPreview
          }}
        >
          Preview
        </RowActionsItem>
      )}
      {undo && (
        <RowActionsItem
          opensDialog={undo.opensDialog}
          onSelect={() => {
            undo.run()
            // The menu is gone by then, and the tap with it: a phone would get its
            // keyboard unasked.
            const opensKeyboard = isWriting && isTouchScreen()
            if (!undo.opensDialog && !opensKeyboard)
              afterClose.current = preview?.focusText ?? null
          }}
        >
          Undo
        </RowActionsItem>
      )}
      {onDelete && (
        <RowActionsItem
          destructive
          disabled={props.deleteWaits}
          opensDialog={props.deleteOpensDialog}
          onSelect={() => void onDelete().catch(() => undefined)}
        >
          Delete draft
        </RowActionsItem>
      )}
    </RowActionsMenu>
  )
}

function ByteCount({ text }: Readonly<{ text: string }>) {
  const bytes = replyCommentByteLength(text)
  if (bytes < REPLY_COUNTER_FROM_BYTES) return null
  return (
    <span
      className={
        bytes > GOOGLE_REPLY_COMMENT_MAX_BYTES
          ? 'text-xs text-negative tabular-nums'
          : 'text-xs text-muted-foreground tabular-nums'
      }
    >
      {bytes}/{GOOGLE_REPLY_COMMENT_MAX_BYTES}
    </span>
  )
}

/**
 * The publication guarantee, where it matters (plan v2.1 row 14).
 *
 * It used to ride on the save-state line under the box, in every autosave
 * status (`Draft saved · publishes only after approval`). Row 14 deletes that
 * line and row 16 moves the status itself up into the dock's head
 * (`composer-mode-row.tsx`), so the sentence goes to the two places a manager
 * meets it at the moment it is true of what they are about to do: here, on the
 * control that submits, and in the submit's success toast
 * (`use-reply-actions.ts`), which is the half a phone — which never shows a
 * tooltip — reads.
 */
const PUBLICATION_GUARANTEE = 'Nothing is published until you confirm it'

/** Settled only so a retry that fails again is not an unhandled rejection: the coordinator
 *  has already put the failure back on the error line before it rejects. */
const retrySave = (retry: () => Promise<void>) => void retry().catch(() => undefined)

/** Which buttons the row holds. The dock always offers everything. */
function rowStep(isWriting: boolean, props: Props) {
  const hasText = (props.preview?.text.trim() ?? '') !== ''
  const { wayOut = null, adopt = null, isDrafting = false } = props.writing ?? {}
  if (props.preview?.open) return { name: 'preview', hasText, wayOut: null, sends: true }
  if (!isWriting) return { name: 'dock', hasText, wayOut: null, sends: true }
  const sends = hasText && !isDrafting && adopt === null
  return { name: wayOut?.label ?? (sends ? 'text' : 'empty'), hasText, wayOut, sends }
}

/**
 * Save first, then the answer to what was pressed last, then what stops the reply, then the
 * rest. Over a suggestion the order turns: it says itself why `Use draft` did not save it,
 * and the words the other two speak of are not on screen.
 */
function footMessages(
  props: Props,
  blockedReason: string | null,
  ids: Readonly<{ error: string; blocked: string }>,
): readonly WritingMessage[] {
  const { writing } = props
  const said = writing?.messages ?? []
  const save: WritingMessage = {
    key: 'save',
    id: ids.error,
    text: writing?.saveProblem ?? props.error,
    action: props.status === 'error' && !writing?.adopt && (
      <MessageAction
        disabled={props.disabled}
        onPress={() => retrySave(props.onRetrySave)}
      >
        Try saving again
      </MessageAction>
    ),
  }
  const blocked: WritingMessage = {
    key: 'blocked',
    id: ids.blocked,
    text: blockedReason,
    action: writing?.blockedAction,
  }
  if (writing?.adopt) return [...said, save, blocked]
  return [
    save,
    ...said.filter((message) => message.isAnswer),
    blocked,
    ...said.filter((message) => !message.isAnswer),
  ]
}

/**
 * Its own provider: nothing above this footer is guaranteed to mount
 * one (the app shell's lives in `ui/sidebar.tsx`, and no story or
 * standalone render has it), and Radix's `Tooltip` throws without.
 *
 * BLOCKED-WITH-A-REASON IS `aria-disabled`, NOT `disabled` — the rule
 * `reply-message-actions.tsx` and `reply-editor-views.tsx` already
 * follow, and split the same way they split it. A natively disabled
 * button leaves the tab order and takes its `aria-describedby` with
 * it, so the one sentence that says why this reply cannot be submitted
 * was unreachable precisely when it was on screen.
 *
 * The native attribute survives for every blocker that has NOTHING to
 * explain — an in-flight write or AI request, an empty or over-long
 * box, a failed autosave. Those leave no
 * `blockedReason`, so making them `aria-disabled` would only
 * produce a focusable control that announces itself unavailable and
 * says nothing about why. `canSubmit` has more clauses than
 * `blockedReason` has sentences, and this is where that gap is
 * paid.
 *
 * While a reason IS shown the button stays focusable, so Radix opens
 * the tooltip too and both descriptions are live at once — which is
 * why `aria-describedby` is spelled out below rather than left to
 * either party.
 */
function SendButton({
  canSubmit,
  disabled,
  isSubmitting,
  blockedReason,
  blockedReasonId,
  errorId,
  onSubmit,
}: Pick<Props, 'canSubmit' | 'disabled' | 'isSubmitting' | 'onSubmit'> &
  Readonly<{
    blockedReason: string | null
    blockedReasonId: string
    /** Set while the line about the failed save has something to say. */
    errorId: string | null
  }>) {
  const isWriting = useIsWritingView()
  const guaranteeId = useId()
  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <Button
          size="sm"
          className={cn('ml-auto', isWriting && '@max-[19.5rem]/reply-workspace:w-full')}
          {...{ [FORWARD]: '' }}
          disabled={disabled || (!canSubmit && blockedReason === null)}
          pending={isSubmitting}
          pendingLabel="Sending…"
          aria-disabled={blockedReason !== null}
          // Both descriptions, spelled here rather than left to Radix.
          // `TooltipTrigger asChild` merges through `Slot`, where the
          // CHILD wins a non-handler prop — so a bare
          // `aria-describedby={blockedReasonId}` overwrote the id
          // Radix points at the open tooltip, and the publication
          // guarantee became unreachable in exactly the state that also
          // shows a blocking reason. An id whose element is not mounted
          // is ignored, so listing both is safe while the tooltip is shut.
          aria-describedby={[
            blockedReason !== null ? blockedReasonId : null,
            errorId,
            guaranteeId,
          ]
            .filter(Boolean)
            .join(' ')}
          // The early return is the guard: there is no form and no
          // `AlertDialogTrigger` here, so nothing downstream reads a
          // prevented default (unlike `reply-message-actions.tsx`, where
          // the trigger honours one).
          onClick={() => {
            if (!canSubmit) return
            void onSubmit()
          }}
        >
          Send for approval
        </Button>
      </TooltipTrigger>
      <TooltipContent id={guaranteeId}>{PUBLICATION_GUARANTEE}</TooltipContent>
    </Tooltip>
  )
}

/** The way out of the preview. A phone has no icon in it, and no room for one is kept. */
function BackToDraftButton({
  preview,
  disabled,
}: Readonly<{ preview: ReturnType<typeof useReplyPreview>; disabled: boolean }>) {
  const isWriting = useIsWritingView()
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      aria-expanded
      aria-controls={preview.id}
      onClick={preview.close}
    >
      {!isWriting && <Undo2 aria-hidden="true" className="max-md:hidden" />}
      Back to draft
    </Button>
  )
}

/** What the dock prints under its row. The writing view has one line above the row instead. */
function DockLines({
  notices,
  blockedReason,
  blockedReasonId,
  error,
  errorId,
}: Pick<Props, 'notices' | 'error'> &
  Readonly<{
    blockedReason: string | null
    blockedReasonId: string
    errorId: string
  }>) {
  return (
    <>
      {notices}
      {/* One region, always mounted, holding its message conditionally.
      A live region has to be in the document — and in the accessibility
      tree — BEFORE its text changes, or the first message is announced by
      nobody. `empty:sr-only` is what makes that free: with no reason the
      element is truly empty, and `sr-only` takes it out of flow rather than
      out of the tree, the way `hidden` would. One copy of the sentence, so
      `aria-describedby` and the announcement never disagree and no query
      matches it twice. The `id` persists for the button to point at. */}
      <p
        id={blockedReasonId}
        role="status"
        className="basis-full px-1.5 text-xs text-negative empty:sr-only"
      >
        {blockedReason}
      </p>
      {/* The save-failure line, on the same always-mounted pattern as the
      reason above and for the same reason. It prints autosave's own
      `error` and nothing else — the save `submit()` runs before submitting
      (`submitAfterSave`) fails through the same coordinator, so that
      failure lands here in autosave's words too. A failed save leaves
      autosave in `error`, which disables Submit natively, so focus has
      usually fallen off it and only a live region can tell a
      screen-reader user that nothing was sent. A refused SUBMIT is not
      printed here: the submit mutation's `errorMessage` toasts the
      server's own sentence (`use-reply-actions.ts`), and a line repeating
      it would report one refusal twice. Polite, not an alert: the dock's
      head already announces an autosave failure, and an assertive region
      would repeat and interrupt. Every new attempt to save — a keystroke,
      `Try saving again`, a flush — first emits a status with no error, which
      empties the line, so a second failure is a fresh change and is
      announced again. Submit points `aria-describedby` at it while it has
      something to say. */}
      <p
        id={errorId}
        role="status"
        className="basis-full px-1.5 text-xs text-negative empty:sr-only"
      >
        {error}
      </p>
    </>
  )
}

export function ReplyComposerFooter(props: Props) {
  const {
    preview,
    status,
    error,
    canSubmit,
    disabled,
    isSubmitting,
    onRetrySave,
    onSubmit,
    writing,
  } = props
  const isWriting = useIsWritingView()
  const submitBlockedReasonId = useId()
  const errorId = useId()
  const step = rowStep(isWriting, props)
  const submitBlockedReason =
    props.submitBlockedReason ?? (isWriting ? (writing?.blockedReason ?? null) : null)
  const adopt = isWriting ? (writing?.adopt ?? null) : null
  return (
    // In the dock one wrapping row. Wrapping is the only answer to a narrow pane: no word
    // is hidden or cut to save width. The lines below it take a full row each,
    // and an empty one is `sr-only`, out of the flow, so it costs no gap. The writing
    // view has one row in every state and says everything in the line above it.
    <ReplyFoot
      step={step.name}
      bytes={replyCommentByteLength(preview?.text ?? '')}
      messages={footMessages(props, step.sends ? submitBlockedReason : null, {
        error: errorId,
        blocked: submitBlockedReasonId,
      })}
    >
      {preview?.open ? (
        <BackToDraftButton preview={preview} disabled={disabled} />
      ) : (
        <>
          {step.wayOut ? <WayOutButton wayOut={step.wayOut} /> : props.tools}
          <MoreMenu {...props} isCrowded={step.name === 'text'} />
          {preview && !isWriting && <ByteCount text={preview.text} />}
        </>
      )}
      {status === 'error' && !isWriting && (
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => retrySave(onRetrySave)}
        >
          Try saving again
        </Button>
      )}
      {adopt && (
        <Button
          key="adopt"
          type="button"
          size="sm"
          className="ml-auto"
          {...{ [FORWARD]: '' }}
          disabled={adopt.disabled}
          pending={adopt.pending}
          pendingLabel="Saving…"
          onClick={adopt.run}
        >
          Use draft
        </Button>
      )}
      {step.sends && (
        <SendButton
          key="send"
          canSubmit={canSubmit}
          disabled={disabled}
          isSubmitting={isSubmitting}
          blockedReason={submitBlockedReason}
          blockedReasonId={submitBlockedReasonId}
          errorId={error ? errorId : null}
          onSubmit={onSubmit}
        />
      )}
      {!isWriting && (
        <DockLines
          notices={props.notices}
          blockedReason={submitBlockedReason}
          blockedReasonId={submitBlockedReasonId}
          error={error}
          errorId={errorId}
        />
      )}
    </ReplyFoot>
  )
}
