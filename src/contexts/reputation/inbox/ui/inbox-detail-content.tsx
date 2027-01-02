import {
  matchesExpectedReply,
  replyRevisionOnScreen,
  type DraftEditBase,
  type RecoveredReplyDraft,
} from '#/contexts/reputation/replies/contracts'
import {
  ReplyDraftSessionProvider,
  ReplyRecoveryContext,
} from '#/contexts/reputation/replies/ui/reply-draft-session-context'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from 'react'
import { Button } from '#/components/ui/button'
import { staleTab } from '#/shared/stale-tab/stale-tab'
import { Field, FieldLabel, FieldDescription } from '#/components/ui/field'
import { Textarea } from '#/components/ui/textarea'
import { RegionError } from '#/components/ui/region-error'
import { InboxDetailPending } from './inbox-detail-pending'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { InboxCaseToolbar } from './inbox-case-toolbar'
import {
  type InboxCaseToolbarInput,
  buildInboxCaseToolbarProps,
  itemCommandFence,
  isCaseToolbarShown,
} from './inbox-case-toolbar-props'
import { InboxReopenDialog } from './inbox-reopen-dialog'
import { offeredModes } from '#/contexts/reputation/replies/ui/composer/composer-policy'
import { resolveReplyView } from '#/contexts/reputation/replies/ui/composer/reply-status-view'
import { useReplyActions } from '#/components/inbox/use-reply-actions'
import {
  ReplyConfirmationHold,
  useHeldReplyDetail,
} from '#/contexts/reputation/replies/ui/use-reply-confirmation-hold'
import { useOnDemandReviewAnalysis } from './use-on-demand-review-analysis'
import { useInboxComposerController } from '#/contexts/reputation/replies/ui/composer/use-inbox-composer-controller'
import type { InboxDetailState } from './use-inbox-detail'
import type { NoteDraft } from '#/contexts/reputation/replies/ui/composer/composer-policy'
import { DetailComposerRegion, DetailThreadRegion } from './inbox-detail-regions'
import { inboxDetailFeedbackPresentation } from './inbox-detail-feedback'
import {
  useFeedbackDecision,
  type OpenFeedbackDecision,
} from './feedback-handling-primary'
import { useInboxDetailPane, useInboxNoteDraft } from './inbox-detail-pane-context'
type InboxItem = NonNullable<InboxDetailState['currentItem']>

// `ReplyEditTarget` and `ComposerMode` are this pane's state and reach their
// consumers from here, but both are DECLARED beside the control that reads them
// (`reply-status-view.tsx`, `composer-mode-row.tsx`) so the module graph keeps
// pointing downward rather than back up at the pane.
export type { ReplyEditTarget } from '#/contexts/reputation/replies/ui/composer/reply-status-view'
export type { ComposerMode } from '#/contexts/reputation/replies/ui/composer/reply-composer'

/** How the page's `r` / `n` shortcuts reach this pane's composer. */
export type { ComposerFocusBox } from '#/contexts/reputation/replies/ui/composer/use-inbox-composer-controller'

export type DetailContentProps = Readonly<{
  currentItem: InboxItem
  /**
   * The pane's server state and its six item commands, as ONE prop.
   *
   * One prop rather than ten (`detail`, `notes`, the two cache callbacks and
   * all six commands): both callers (`inbox-detail-panel.tsx`,
   * `inbox-detail-sheet.tsx`) already hold this object, so adding a command
   * touches one place.
   *
   * `currentItem` stays separate on purpose: the panel supplies its own
   * non-null fallback item while the state's is `InboxItem | null`.
   */
  detailState: InboxDetailState
  /** The phone sheet's writing view: the reply alone, under its title and the review. */
  writing?: boolean
  onWritingChange?: (writing: boolean) => void
}>

function UnavailableDetail({
  state,
  draft,
  reply,
}: {
  state: InboxDetailState
  reply?: string | undefined
  draft?: string
}) {
  if (!state.error) return <InboxDetailPending />
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      {reply && <ReplyCopy text={reply} />}
      {state.canCopyNote && draft && (
        <Field>
          <FieldLabel htmlFor="inbox-unsaved-note">Unsaved internal note</FieldLabel>
          <FieldDescription id="inbox-unsaved-help">
            Copy this note before reloading. If the app has been updated, trying again
            will reload the page and clear the note.
          </FieldDescription>
          <Textarea
            id="inbox-unsaved-note"
            aria-describedby="inbox-unsaved-help"
            value={draft}
            readOnly
          />
        </Field>
      )}
      <RegionError
        size="compact"
        message={state.error}
        onRetry={state.refetch}
        retrying={state.retrying}
      />
    </div>
  )
}

function ReplyCopy({ text }: { text: string }) {
  return (
    <Field>
      <FieldLabel htmlFor="inbox-unsaved-reply">Unsaved public reply</FieldLabel>
      <FieldDescription id="inbox-unsaved-reply-help">
        We couldn’t confirm that these words were saved. Copy them before reloading or
        leaving this review.
      </FieldDescription>
      <Textarea
        id="inbox-unsaved-reply"
        aria-describedby="inbox-unsaved-reply-help"
        value={text}
        readOnly
        ref={(field) => {
          if (field) staleTab.noteEdit(field)
        }}
      />
    </Field>
  )
}

// A read can precede or follow our own acknowledgement. Either revision
// can resume the queue, but only the newer one can confirm the held words.
function recoverySource(fresh: InboxDetailState['detail'], base?: DraftEditBase) {
  if (!base || !fresh) return 'other'
  const revision = replyRevisionOnScreen(fresh.reply) ?? null
  if (matchesExpectedReply(revision, base.revision)) return 'original'
  // A slow read may still describe our first save after the next one lands.
  // Resume the same queue, but never let that read certify the newer words.
  const match = base.fence.compareAutosave(revision)
  return match === 'earlier' ? 'original' : match
}

type HeldReply = Readonly<{
  draft: RecoveredReplyDraft
  baseline: DraftEditBase | undefined
  submitFailed?: boolean
}>

function isComposing(detail: NonNullable<InboxDetailState['detail']>) {
  return !detail.replyEditor && resolveReplyView(detail.reply).kind === 'compose'
}

function compareHeldReply(fresh: InboxDetailState['detail'], held?: HeldReply) {
  if (!held) return { restore: undefined, resumeBase: undefined }
  const editable = fresh && isComposing(fresh)
  const source = recoverySource(editable ? fresh : null, held.baseline)
  // A refused Submit can leave even identical words bound to an old revision.
  // An interrupted edit, including Undo, needs its own copy until confirmed.
  const needsCopy = held.submitFailed
    ? source === 'other' && editable
    : source === 'original' || fresh?.reply?.text !== held.draft.text
  return {
    restore: needsCopy ? held.draft : undefined,
    resumeBase: source === 'other' ? undefined : held.baseline,
  }
}

// Restore unsaved words against the draft they came from. A matching editor
// rejoins its pending writes, so even a late save advances the next edit.
function ReplyRecovery({
  state,
  note,
  children,
}: {
  state: InboxDetailState
  note: string
  children: ReactNode
}) {
  const [draft, setDraft] = useState<RecoveredReplyDraft>()
  const [baseline, setBaseline] = useState<DraftEditBase>()
  const [held, setHeld] = useState<HeldReply>()
  const remember = useCallback((next: RecoveredReplyDraft | undefined) => {
    setDraft(next)
    setHeld(undefined)
  }, [])
  if (!isCaseToolbarShown(state)) {
    if (state.pausedReply && draft && !held) setHeld({ draft, baseline })
    return (
      <UnavailableDetail
        state={state}
        draft={note}
        reply={state.pausedReply ? draft?.text : undefined}
      />
    )
  }
  // A later Edit & resubmit starts a new draft after the old one left approval.
  if (held?.submitFailed && state.detail && !isComposing(state.detail)) setHeld(undefined)
  const { restore, resumeBase } = compareHeldReply(state.detail, held)
  if (restore && state.detail && !resumeBase) {
    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <p role="status">
          The reply changed. Copy your words before opening the latest reply.
        </p>
        <ReplyCopy text={restore.text} />
        <Button variant="outline" type="button" onClick={() => remember(undefined)}>
          Open latest reply
        </Button>
      </div>
    )
  }
  return (
    <ReplyRecoveryContext.Provider
      value={{
        restore,
        remember,
        resumeBase,
        onDraftRevision: setBaseline,
        onSubmitFailed: (submitted) =>
          setHeld({ draft: submitted, baseline, submitFailed: true }),
      }}
    >
      {children}
    </ReplyRecoveryContext.Provider>
  )
}

export function InboxDetailContent(props: DetailContentProps) {
  const { detailState } = props
  if (!isCaseToolbarShown(detailState) && !detailState.keepNoteOnRetry)
    return <UnavailableDetail state={detailState} />
  return <DetailWithNote {...props} />
}

// The page keeps drafts by item. Keep the decision only in this pane through
// a recoverable read failure. A refused read unmounts the decision too.
function DetailWithNote(props: DetailContentProps) {
  const [noteDraft, setNoteDraft] = useInboxNoteDraft(props.currentItem)
  const { dialog, onDecision } = useFeedbackDecision(props.currentItem, props.detailState)
  // Ask the list to verify a departing item while either form has unsaved
  // work. A reassignment can remove an open feedback decision from Mine.
  const { setPendingNoteId } = useInboxDetailPane()
  // Deleting the last letter to rewrite a note must not send the next
  // keystroke to an Inbox shortcut. Keep the field until focus leaves it.
  const [focusedNote, setFocusedNote] = useState<string>()
  const id = props.currentItem.id
  const pendingId =
    dialog || focusedNote === id || (noteDraft.itemId === id && noteDraft.text.trim())
      ? id
      : undefined
  useEffect(() => {
    if (!pendingId || !setPendingNoteId) return
    setPendingNoteId(pendingId)
    return () => setPendingNoteId(undefined)
  }, [pendingId, setPendingNoteId])
  return (
    <>
      <ReplyRecovery key={id} state={props.detailState} note={noteDraft.text}>
        <LoadedDetail
          {...props}
          noteDraft={noteDraft}
          setNoteDraft={setNoteDraft}
          setFocusedNote={setFocusedNote}
          onDecision={onDecision}
        />
      </ReplyRecovery>
      {dialog}
    </>
  )
}

// Back can switch between two cached items without remounting LoadedDetail.
// Keep the decision, its command and its result together for one item.
function ItemCaseToolbar(input: Omit<InboxCaseToolbarInput, 'onReopen'>) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <InboxCaseToolbar
        {...buildInboxCaseToolbarProps({ ...input, onReopen: () => setOpen(true) })}
      />
      <InboxReopenDialog
        open={open}
        onOpenChange={setOpen}
        pending={input.updateStatus.isPending}
        onConfirm={({ reason, explanation }) =>
          input.updateStatus({
            data: {
              ...itemCommandFence(input.item),
              status: 'open',
              reopenReason: reason,
              reopenExplanation: explanation,
            },
          })
        }
      />
    </>
  )
}

/**
 * Whether the writing view is on screen. It needs a reply to write, so the render that
 * takes the reply box away after a send already shows the thread, and it ends with this
 * detail, so the way back to the list is there beside an error or another review.
 */
function useWritingView(
  { writing = false, onWritingChange }: DetailContentProps,
  canWrite: boolean,
): boolean {
  const ended = writing && !canWrite
  // Before paint: the sheet's header returns together with the thread.
  useLayoutEffect(() => {
    if (ended) onWritingChange?.(false)
  }, [ended, onWritingChange])
  useLayoutEffect(() => () => onWritingChange?.(false), [onWritingChange])
  return writing && canWrite
}

/**
 * Regions 2, 3 and 4 of the pane: the case toolbar, the thread's scroller, and
 * the pinned composer as a sibling below it. The panel and the sheet supply
 * region 1 (the header) and the bounded flex column all three sit in —
 * `overflow-hidden` there, `shrink-0` on the toolbar and the composer,
 * `min-h-0 flex-1` on the scroller, so the composer can never be pushed out of
 * the column. The composer bounds itself at a share of the column and scrolls
 * inside that (`reply-composer.tsx`), so the column's own content never
 * exceeds it: nothing can scroll the header or the toolbar out of the pane.
 */
function LoadedDetail(
  props: DetailContentProps &
    Readonly<{
      onDecision: OpenFeedbackDecision
      noteDraft: NoteDraft
      setNoteDraft: Dispatch<SetStateAction<NoteDraft>>
      setFocusedNote: (id: string | undefined) => void
    }>,
) {
  const {
    currentItem,
    detailState,
    noteDraft,
    setNoteDraft,
    setFocusedNote,
    onDecision,
  } = props
  const {
    detailFns,
    currentUser,
    assignmentOptions = [],
    composerFocusRef,
  } = useInboxDetailPane()
  const {
    notes,
    notesUnavailable,
    onReplyMutated,
    updateStatus,
    escalate,
    resolveEscalation,
    assign,
    setPriority,
    markFeedbackHandled,
    correctFeedbackHandlingOutcome,
  } = detailState
  // The detail the pane SHOWS. A reply confirmation is drawn inside the reply
  // it asks about, so while one is open the pane keeps the detail it was opened
  // on: the re-read that follows a refusal would otherwise take the dialog, and
  // the refusal in it, away (`use-reply-confirmation-hold.ts`).
  const { detail, onConfirmationOpenChange } = useHeldReplyDetail(
    currentItem.id,
    detailState.detail,
  )
  const { can } = usePermissions()
  useOnDemandReviewAnalysis({
    item: currentItem,
    // A request for work, not a view: it follows the detail as read.
    detail: detailState.detail,
    request: detailFns.requestReviewAnalysisNow,
  })
  const canManageReplies = can('reply.manage')
  const canAddNotes = can('inbox.write')
  const modes = offeredModes(
    currentItem.sourceType === 'review' && canManageReplies,
    canAddNotes,
  )
  // One reply command family for the whole pane — built HERE and passed to
  // both surfaces. The thread's message and the editor below it are co-mounted
  // whenever an editor is open, so a second `useReplyActions` would give them
  // two independent `isSaving` flags and let a write started in one surface
  // leave the other's buttons live on the same reply.
  const recovery = useContext(ReplyRecoveryContext)
  // This pane is keyed by item. Keep the recovered write queue for its
  // lifetime, even after the composer consumes the initial words.
  const [resumeBase] = useState(recovery?.resumeBase)
  const replyActions = useReplyActions({
    resumeBase,
    onDraftRevision: recovery?.onDraftRevision,
    reviewId: currentItem.sourceId,
    reply: detail?.reply,
    reviewed: detail?.replyEditor
      ? { itemId: currentItem.id, detail, latest: detailState.detail, fns: detailFns }
      : undefined,
    onReplyChanged: onReplyMutated,
  })
  const reply = detail?.reply ?? null
  const replyView = resolveReplyView(reply)
  const {
    mode,
    setMode,
    edit,
    editTarget,
    setEdit,
    focusComposer,
    caretFor,
    threadReplyActions,
  } = useInboxComposerController({
    itemId: currentItem.id,
    initialMode:
      !recovery?.restore && noteDraft.itemId === currentItem.id && noteDraft.text
        ? 'note'
        : 'reply',
    modes,
    reply,
    replyKind: replyView.kind,
    replyActions,
    composerFocusRef,
  })
  const showReplyEditor = replyView.kind === 'compose' || editTarget !== null
  const writing = useWritingView(props, mode === 'reply' && showReplyEditor)

  /**
   * Region 4's action for a feedback item.
   *
   * The guard is here rather than inside the component because the REGION
   * reads this prop for more than its contents: a non-null slot is what moves
   * the note form into its own scroller so the action stays pinned at the
   * foot, and a component that renders nothing would buy that geometry for
   * every single-mode review composer too. `sourceType` as well as the state,
   * because the server null-gates `feedbackHandling` on the handling pair and
   * only for feedback items — stated where a reviewer can check it against
   * `modes`.
   *
   * The permission pair is `inbox.write ∧ feedback.handle` —
   * `canHandleInboxSource`'s own conjunction (inbox-access.server.ts:36). Read here
   * as well as inside `FeedbackHandlingPrimary` so that a reader without it
   * gets no slot at all.
   */
  const feedback = inboxDetailFeedbackPresentation({
    item: currentItem,
    detail,
    canAddNotes,
    canHandleFeedback: can('feedback.handle'),
    commands: detailState,
    onDecision,
  })

  return (
    <ReplyDraftSessionProvider item={currentItem} detail={detailState.detail}>
      <ReplyConfirmationHold value={onConfirmationOpenChange}>
        {/* Hidden while a phone writes, never unmounted: the thread keeps its place. */}
        <div className={writing ? 'hidden' : 'contents'}>
          {/* Region 2. The bag is built by a pure selector rather than inline;
          `escalate` / `resolveEscalation` are routed here from the header. */}
          <ItemCaseToolbar
            key={currentItem.id}
            item={currentItem}
            detail={detail}
            assignmentOptions={assignmentOptions}
            currentUser={currentUser}
            updateStatus={updateStatus}
            escalate={escalate}
            resolveEscalation={resolveEscalation}
            assign={assign}
            setPriority={setPriority}
            markFeedbackHandled={markFeedbackHandled}
            correctFeedbackHandlingOutcome={correctFeedbackHandlingOutcome}
            priorityMenu={detailState.priorityMenu}
          />

          <DetailThreadRegion
            currentItem={currentItem}
            detail={detail}
            notes={notes}
            notesUnavailable={notesUnavailable}
            currentUserId={currentUser?.id}
            getInboxItemHistory={detailFns.getInboxItemHistory}
            replyActions={threadReplyActions}
            correctReviewMention={detailFns.correctReviewMention}
            reopen={edit.reopen}
          />
        </div>

        <DetailComposerRegion
          currentItem={currentItem}
          detail={detail}
          detailFns={detailFns}
          modes={modes}
          mode={mode}
          setMode={setMode}
          editTarget={editTarget}
          reopen={edit.reopen}
          replyView={replyView}
          showReplyEditor={showReplyEditor}
          presentation={writing ? 'writing' : 'dock'}
          onWritingChange={props.onWritingChange}
          replyActions={replyActions}
          noteDraft={noteDraft}
          setNoteDraft={setNoteDraft}
          setFocusedNote={setFocusedNote}
          addInboxNote={detailFns.addInboxNote}
          canAddNotes={canAddNotes}
          feedbackPrimary={feedback.primary}
          focusComposer={focusComposer}
          caretFor={caretFor}
          onEditDone={() => setEdit(null)}
        />
      </ReplyConfirmationHold>
    </ReplyDraftSessionProvider>
  )
}
