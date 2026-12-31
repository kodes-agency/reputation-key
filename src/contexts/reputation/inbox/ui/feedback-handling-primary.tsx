// The action belongs beside the composer. Its dialog belongs to the pane
// so a temporary failure can replace the thread without losing the decision.
import { useEffect, useState } from 'react'
import { feedbackHandlingAction } from './feedback-handling-presentation'
import { useInboxDecisionDraft } from './inbox-detail-pane-context'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { FeedbackHandlingBody } from './feedback-handling-body'
import {
  FeedbackHandlingDialog,
  type FeedbackHandlingDecision,
} from './feedback-handling-dialog'
import {
  submitFeedbackHandlingDecision,
  type FeedbackHandlingDialogMode,
} from './feedback-handling-submit'
import type { FeedbackHandlingState, InboxItem } from '#/contexts/reputation/public-api'
import type { InboxDetailState } from './use-inbox-detail'

type OpenDecision = Readonly<{
  mode: NonNullable<FeedbackHandlingDialogMode>
  item: InboxItem
  state: FeedbackHandlingState
  knownNotes: ReadonlySet<string>
}>

export type OpenFeedbackDecision = (decision: OpenDecision) => void

export function FeedbackHandlingPrimary({
  item,
  state,
  commandPending,
  notes,
  onDecision,
}: Readonly<{
  item: InboxItem
  state: FeedbackHandlingState
  commandPending: boolean
  notes: InboxDetailState['notes']
  onDecision: OpenFeedbackDecision
}>) {
  const { can } = usePermissions()
  function open(mode: OpenDecision['mode']) {
    onDecision({ mode, item, state, knownNotes: new Set(notes.map((note) => note.id)) })
  }
  return (
    <FeedbackHandlingBody
      state={state}
      canHandle={can('inbox.write') && can('feedback.handle')}
      pending={commandPending}
      onMark={() => open('mark')}
      onCorrect={() => open('correct')}
    />
  )
}

// Never transfer a decision to a different guest, a new cycle or a new
// revision of the guest's words. Only a recoverable read interruption may
// leave the dialog mounted without its detail, with submission paused.
function matchesDecision(
  opened: OpenDecision,
  item: InboxItem,
  state: FeedbackHandlingState | null | undefined,
  interrupted: boolean,
) {
  if (opened.item.id !== item.id) return false
  if (!state) return interrupted
  return (
    opened.state.sourceRevision === state.sourceRevision &&
    opened.state.cycleNumber === state.cycleNumber
  )
}

function outcomeChanged(
  opened: OpenDecision,
  state: FeedbackHandlingState | null | undefined,
) {
  if (!state) return false
  const previous = opened.state.currentOutcome
  return (
    opened.state.stateRevision !== state.stateRevision ||
    previous?.id !== state.currentOutcome?.id ||
    previous?.outcomeRevision !== state.currentOutcome?.outcomeRevision
  )
}

function decisionRevision({ mode, state }: Pick<OpenDecision, 'mode' | 'state'>) {
  const { sourceRevision, cycleNumber, stateRevision, currentOutcome } = state
  return [
    mode,
    sourceRevision,
    cycleNumber,
    stateRevision,
    currentOutcome?.id,
    currentOutcome?.outcomeRevision,
  ].join(':')
}

export function useFeedbackDecision(item: InboxItem, commands: InboxDetailState) {
  const [draft, save] = useInboxDecisionDraft(item)
  const { can } = usePermissions()
  const [opened, setOpened] = useState<OpenDecision | null>(null)
  const state = commands.detail?.feedbackHandling
  // A new feedback cycle invalidates this decision only. A lookup outage
  // has no state to compare and must leave the saved choice intact.
  useEffect(() => {
    if (opened || !draft || !state || commands.detail?.item.id !== item.id) return
    const mode = feedbackHandlingAction(state)
    if (!mode || decisionRevision({ mode, state }) !== draft.revision)
      save(() => undefined)
  }, [opened, draft, state, commands.detail, item.id, save])

  const onDecision: OpenFeedbackDecision = (decision) => {
    // Restore what this manager actually saw. A newer note must surface in
    // the dialog and a newer revision still requires explicit confirmation.
    if (draft?.revision === decisionRevision(decision)) {
      setOpened({
        ...decision,
        item: { ...decision.item, commandRevision: draft.commandRevision },
        knownNotes: new Set(draft.knownNotes),
      })
    } else setOpened(decision)
  }
  if (!opened) return { onDecision, dialog: null }
  if (
    !can('inbox.write') ||
    !can('feedback.handle') ||
    !matchesDecision(opened, item, state, !!commands.keepNoteOnRetry)
  ) {
    setOpened(null)
    return { onDecision, dialog: null }
  }

  const { markFeedbackHandled, correctFeedbackHandlingOutcome } = commands
  const correction = opened.mode === 'correct'
  const original = correction ? opened.state.currentOutcome : null
  const revision = decisionRevision(opened)
  const recovered = draft?.revision === revision ? draft : undefined
  const confirm = (decision: FeedbackHandlingDecision, retryRevision?: number) => {
    // A visible conflict allows one explicit retry of the SAME decision at
    // the reported command revision. Keep that revision if the network fails
    // next. Never replay automatically or adopt an unseen later revision.
    const input =
      retryRevision === undefined
        ? opened
        : {
            ...opened,
            item: { ...opened.item, commandRevision: retryRevision },
          }
    if (input !== opened) setOpened(input)
    return submitFeedbackHandlingDecision({
      ...input,
      decision,
      markFeedbackHandled,
      correctFeedbackHandlingOutcome,
    }).catch((error: unknown) => {
      // The manager already confirmed this revision. A later interruption
      // must not roll that choice back or change a newer draft.
      if (retryRevision !== undefined && recovered) {
        save((current) =>
          current === recovered
            ? { ...recovered, commandRevision: retryRevision }
            : current,
        )
      }
      throw error
    })
  }
  const dialog = (
    <FeedbackHandlingDialog
      mode={opened.mode}
      open
      onOpenChange={(open) => {
        if (!open) {
          save(() => undefined)
          // Each opening snapshots the known notes once, even across retries.
          setOpened((current) =>
            current?.knownNotes === opened.knownNotes ? null : current,
          )
        }
      }}
      initialOutcome={recovered?.outcome ?? original?.outcome}
      initialNote={recovered?.internalNote ?? original?.internalNote ?? null}
      onDraftChange={(values) =>
        save(() => ({
          revision,
          commandRevision: opened.item.commandRevision,
          knownNotes: opened.knownNotes,
          ...values,
        }))
      }
      mutation={correction ? correctFeedbackHandlingOutcome : markFeedbackHandled}
      commandRevision={item.commandRevision}
      outcomeChanged={outcomeChanged(opened, state)}
      refresh={{
        unavailable: !state || commands.notesRefresh === 'failed',
        retrying: commands.retrying,
        readingNotes: commands.notesRefresh === 'reading',
        retry: commands.refetch,
      }}
      newNotes={commands.notes.filter((note) => !opened.knownNotes.has(note.id))}
      onConfirm={confirm}
    />
  )
  return { onDecision, dialog }
}
