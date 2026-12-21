// The warning a saved draft shows when an attached contact or signature no
// longer matches what was approved, and the way to repair it: choose remove or
// reapply for every part of a group, see the exact result, then confirm.
//
// The caller saves (preview and resolve are its server calls), disables this
// while a save is dirty or the repair is unavailable, holds the props still
// while the confirmation is open, and remounts it by key when the source or
// the actor changes. Here a preview lives only as long as the text and the
// warnings it was asked about: any change drops it, and a late answer to an
// abandoned request is never shown.
import { useEffect, useId, useReducer, useRef, useState } from 'react'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { SegmentedControl } from '#/components/ui/segmented-control'
import type {
  ReplyDetailAction,
  ReplyDetailDecision,
  ReplyDetailRange,
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from '#/contexts/reputation/replies/reply-detail.contracts'
import { ReplyDetailHighlights } from './reply-detail-highlights'
import {
  INITIAL_REPAIR,
  firstChoices,
  groupDecisions,
  groupKeyOf,
  liveRepair,
  repairKey,
  repairReducer,
  staleReviewError,
  type DetailRepairPreview,
  type RepairChoices,
  type RepairPhase,
} from './reply-detail-repair-model'
import {
  ACTION_LABEL,
  groupTitle,
  kindName,
  partReasons,
  reviewLabel,
  reviewWords,
} from './reply-detail-repair-words'

export type { DetailRepairPreview }

export type ReplyDetailRepairProps = Readonly<{
  text: string
  warnings: readonly ReplyDetailWarningGroup[]
  disabled: boolean
  onPreview: (decisions: ReplyDetailDecision[]) => Promise<DetailRepairPreview>
  onResolve: (
    decisions: ReplyDetailDecision[],
    preview: DetailRepairPreview,
  ) => Promise<void>
}>

type Reviewing = Extract<RepairPhase, { status: 'reviewing' }>

/** Reapply first: it keeps the approved words. */
const ACTION_ORDER: readonly ReplyDetailAction[] = ['reapply', 'remove']

const isAction = (value: string): value is ReplyDetailAction =>
  value === 'remove' || value === 'reapply'

/** The manager's choice where it is still permitted, else the first one. */
const choicesFor = (
  group: ReplyDetailWarningGroup,
  chosen: RepairChoices | undefined,
): RepairChoices => ({
  ...firstChoices(group),
  ...Object.fromEntries(
    group.parts.flatMap((part) => {
      const action = chosen?.[part.blockId]
      return action && part.actions.includes(action) ? [[part.blockId, action]] : []
    }),
  ),
})

export function ReplyDetailRepair({
  text,
  warnings,
  disabled,
  onPreview,
  onResolve,
}: ReplyDetailRepairProps) {
  const key = repairKey(text, warnings)
  const [state, dispatch] = useReducer(repairReducer, INITIAL_REPAIR)
  const [chosen, setChosen] = useState<Readonly<Record<string, RepairChoices>>>({})
  const requests = useRef(0)
  useEffect(() => {
    dispatch({ type: 'sync', key })
  }, [key])

  const phase = liveRepair(state, key)
  const busy = phase.status === 'previewing'

  // The dialog keeps drawing the last review while it closes.
  const [shown, setShown] = useState<Readonly<{
    text: string
    review: Reviewing
  }> | null>(null)
  if (phase.status === 'reviewing' && shown?.review !== phase)
    setShown({ text, review: phase })

  if (warnings.length === 0) return null

  const review = async (group: ReplyDetailWarningGroup) => {
    const decisions = groupDecisions(group, choicesFor(group, chosen[groupKeyOf(group)]))
    if (!decisions || disabled || busy) return
    requests.current += 1
    const request = requests.current
    dispatch({ type: 'preview', request, key, group, decisions })
    try {
      const preview = await onPreview([...decisions])
      dispatch({ type: 'previewed', request, preview })
    } catch (error) {
      dispatch({ type: 'failed', request, error })
    }
  }

  const choose = (group: ReplyDetailWarningGroup, blockId: string, action: string) => {
    if (!isAction(action)) return
    const groupKey = groupKeyOf(group)
    setChosen((current) => ({
      ...current,
      [groupKey]: { ...current[groupKey], [blockId]: action },
    }))
  }

  const confirm = async () => {
    if (phase.status !== 'reviewing' || disabled) throw staleReviewError()
    await onResolve([...phase.decisions], phase.preview)
  }

  return (
    <div className="flex flex-col gap-2">
      {warnings.map((group) => {
        const groupKey = groupKeyOf(group)
        const choices = choicesFor(group, chosen[groupKey])
        return (
          <RepairGroup
            key={groupKey}
            group={group}
            choices={choices}
            ready={groupDecisions(group, choices) !== null}
            disabled={disabled || busy}
            previewing={busy && phase.groupKey === groupKey}
            error={
              phase.status === 'failed' && phase.groupKey === groupKey
                ? phase.error
                : null
            }
            onChoose={(blockId, action) => choose(group, blockId, action)}
            onReview={() => void review(group)}
          />
        )
      })}
      {shown ? (
        <ReviewDialog
          open={phase.status === 'reviewing'}
          text={shown.text}
          preview={shown.review.preview}
          disabled={disabled}
          onConfirm={confirm}
          onClose={() => dispatch({ type: 'cancel' })}
        />
      ) : null}
    </div>
  )
}

type RepairGroupProps = Readonly<{
  group: ReplyDetailWarningGroup
  choices: RepairChoices
  ready: boolean
  disabled: boolean
  previewing: boolean
  error: unknown
  onChoose: (blockId: string, action: string) => void
  onReview: () => void
}>

function RepairGroup({
  group,
  choices,
  ready,
  disabled,
  previewing,
  error,
  onChoose,
  onReview,
}: RepairGroupProps) {
  const titleId = useId()
  const several = group.parts.length > 1
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2">
      <Alert variant="warning">
        <AlertTitle id={titleId} wrap>
          {groupTitle(group)}
        </AlertTitle>
        <AlertDescription spaced>
          {group.parts.map((part) => (
            <RepairPart
              key={part.blockId}
              part={part}
              named={several}
              choice={choices[part.blockId]}
              disabled={disabled}
              onChoose={(action) => onChoose(part.blockId, action)}
            />
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !ready}
            pending={previewing}
            pendingLabel="Checking…"
            onClick={onReview}
          >
            {reviewLabel(group)}
          </Button>
        </AlertDescription>
      </Alert>
      {error === null ? null : <FormErrorBanner error={error} />}
    </section>
  )
}

type RepairPartProps = Readonly<{
  part: ReplyDetailWarningPart
  named: boolean
  choice: ReplyDetailAction | undefined
  disabled: boolean
  onChoose: (action: string) => void
}>

function RepairPart({ part, named, choice, disabled, onChoose }: RepairPartProps) {
  const name = kindName(part.kind)
  return (
    <div className="grid gap-2">
      <div className="grid gap-1">
        {named ? <p className="font-medium text-foreground">{name}</p> : null}
        {partReasons(part).map((reason) => (
          <p key={reason}>{reason}</p>
        ))}
        {part.actions.length === 0 ? <p>No change can be made here.</p> : null}
      </div>
      {part.actions.length > 1 && choice ? (
        <SegmentedControl
          aria-label={`What to do with the ${name.toLowerCase()}`}
          value={choice}
          onValueChange={onChoose}
          disabled={disabled}
          options={ACTION_ORDER.filter((action) => part.actions.includes(action)).map(
            (action) => ({ value: action, label: ACTION_LABEL[action] }),
          )}
        />
      ) : null}
    </div>
  )
}

type ReviewDialogProps = Readonly<{
  open: boolean
  text: string
  preview: DetailRepairPreview
  disabled: boolean
  onConfirm: () => Promise<void>
  onClose: () => void
}>

function ReviewDialog({
  open,
  text,
  preview,
  disabled,
  onConfirm,
  onClose,
}: ReviewDialogProps) {
  const words = reviewWords(text, preview)
  const changes = preview.resultText !== text
  return (
    <ConfirmationDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={words.title}
      description={words.description}
      cancelLabel={words.cancelLabel}
      confirmLabel={words.confirmLabel}
      pendingLabel={words.pendingLabel}
      tone={words.tone}
      confirmDisabled={disabled}
      onConfirm={onConfirm}
    >
      {changes ? (
        <div className="grid gap-3">
          <ReplyVersion label="Now" text={text} ranges={preview.removed} />
          <ReplyVersion
            label="After the change"
            text={preview.resultText}
            ranges={preview.inserted}
          />
        </div>
      ) : null}
    </ConfirmationDialog>
  )
}

function ReplyVersion({
  label,
  text,
  ranges,
}: Readonly<{ label: string; text: string; ranges: readonly ReplyDetailRange[] }>) {
  const labelId = useId()
  return (
    <div className="grid gap-1">
      <p id={labelId} className="text-xs font-medium text-muted-foreground">
        {label}
      </p>
      {/* A scrolling region is reachable by keyboard (WCAG 2.1.1). */}
      <div
        role="region"
        aria-labelledby={labelId}
        tabIndex={0}
        className="max-h-48 overflow-y-auto overscroll-contain rounded-md border bg-muted/30 px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {text === '' ? (
          <p className="text-sm text-muted-foreground">Nothing is left.</p>
        ) : (
          <ReplyDetailHighlights text={text} ranges={ranges} />
        )}
      </div>
    </div>
  )
}
