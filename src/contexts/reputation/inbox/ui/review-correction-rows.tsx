import { useState, type ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { RowActionsItem, RowActionsMenu } from '#/components/ui/row-actions-menu'
import { ReviewCauseForm } from './review-cause-form'
import { chipSentence, correctionWord } from './review-cause-view'
import {
  correctionRows,
  mayBeNoProblem,
  topicOfRow,
  type CorrectionRow,
} from './review-correction-view'
import type { InboxMentionV3 } from '#/contexts/reputation/public-api'
import type { MentionCorrectionAction } from '#/contexts/ai/public-api'
import type { useReviewCorrection } from './use-review-correction'

type Correction = ReturnType<typeof useReviewCorrection>

/** Gives the AI's reading back, and names what it gives back. */
function UndoButton({
  reading,
  pending,
  disabled,
  onClick,
}: Readonly<{
  reading: string
  pending: boolean
  disabled: boolean
  onClick: () => void
}>): ReactNode {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={`Undo: ${reading}`}
      pending={pending}
      disabled={disabled}
      onClick={onClick}
    >
      Undo
    </Button>
  )
}

/**
 * What can be said of one reading: set its topic aside, call a complaint no problem or
 * change its cause, all in its menu, and give the AI's reading back. Each takes effect at
 * once, except the cause, which opens its form under the line.
 */
function ReadingRow({
  mention,
  topic,
  correction,
  editing,
  onEdit,
}: Readonly<{
  mention: InboxMentionV3
  topic: string
  correction: Correction
  editing: boolean
  onEdit: (ordinal: number | null) => void
}>): ReactNode {
  const [busy, setBusy] = useState(false)
  const reading = chipSentence(mention)
  const word = correctionWord(mention)
  const apply = (action: MentionCorrectionAction) =>
    correction.apply({ mentionOrdinal: mention.mentionOrdinal, action })
  const item = (label: string, onSelect: () => void) => (
    <RowActionsItem disabled={correction.isPending} onSelect={onSelect}>
      {label}
    </RowActionsItem>
  )

  return (
    <li className="grid gap-2 border-b pb-3 last:border-b-0 last:pb-0">
      <div className="flex items-start justify-between gap-2">
        <div className="grid min-w-0 flex-1 gap-2">
          <p className="text-sm font-medium">{reading}</p>
          <p className="text-xs text-muted-foreground">
            {word === null ? topic : `${topic} · ${word}`}
          </p>
        </div>
        {editing ? null : (
          <div className="flex shrink-0 items-center gap-2">
            {mention.correction === null ? null : (
              <UndoButton
                reading={reading}
                pending={busy}
                disabled={correction.isPending}
                onClick={() => {
                  setBusy(true)
                  void apply({ kind: 'undo' }).then(() => setBusy(false))
                }}
              />
            )}
            <RowActionsMenu name={reading}>
              {item('Remove topic', () => void apply({ kind: 'remove_topic' }))}
              {mayBeNoProblem(mention)
                ? item('Not a problem', () => void apply({ kind: 'not_a_problem' }))
                : null}
              {item('Change cause', () => onEdit(mention.mentionOrdinal))}
            </RowActionsMenu>
          </div>
        )}
      </div>
      {editing ? (
        <ReviewCauseForm
          mention={mention}
          mutation={correction.submission}
          onCancel={() => onEdit(null)}
          onSubmit={async (cause) => {
            const outcome = await correction.submit({
              mentionOrdinal: mention.mentionOrdinal,
              action: { kind: 'change_cause', ...cause },
            })
            if (outcome.kind === 'done') onEdit(null)
            return outcome
          }}
        />
      ) : null}
    </li>
  )
}

/** A topic a manager set aside: one line, and the way to give it back whole. */
function RemovedRow({
  mention,
  topic,
  correction,
}: Readonly<{
  mention: InboxMentionV3
  topic: string
  correction: Correction
}>): ReactNode {
  const [busy, setBusy] = useState(false)
  return (
    <li className="grid gap-2 border-b pb-3 last:border-b-0 last:pb-0">
      <p className="text-sm font-medium">{topic}</p>
      <p className="text-xs text-muted-foreground">Removed from this review</p>
      <div className="flex flex-wrap gap-2">
        <UndoButton
          reading={topic}
          pending={busy}
          disabled={correction.isPending}
          onClick={() => {
            setBusy(true)
            void correction
              .apply({ mentionOrdinal: mention.mentionOrdinal, action: { kind: 'undo' } })
              .then(() => setBusy(false))
          }}
        />
      </div>
    </li>
  )
}

function Row({
  row,
  correction,
  editing,
  onEdit,
}: Readonly<{
  row: CorrectionRow
  correction: Correction
  editing: boolean
  onEdit: (ordinal: number | null) => void
}>): ReactNode {
  const topic = topicOfRow(row)
  return row.kind === 'removed_topic' ? (
    <RemovedRow mention={row.mention} topic={topic} correction={correction} />
  ) : (
    <ReadingRow
      mention={row.mention}
      topic={topic}
      correction={correction}
      editing={editing}
      onEdit={onEdit}
    />
  )
}

/** Every reading of the review, each with what a manager may say of it. */
export function ReviewCorrectionRows({
  mentions,
  correction,
}: Readonly<{
  mentions: readonly InboxMentionV3[]
  correction: Correction
}>): ReactNode {
  // The reading whose cause is being changed. One at a time: two open forms would be two
  // sets of typed words and a banner each.
  const [editing, setEditing] = useState<number | null>(null)
  return (
    <ul aria-label="What the AI read in this review" className="grid gap-3">
      {correctionRows(mentions).map((row) => (
        <Row
          key={`${row.kind}:${row.mention.mentionOrdinal}`}
          row={row}
          correction={correction}
          editing={editing === row.mention.mentionOrdinal}
          onEdit={setEditing}
        />
      ))}
    </ul>
  )
}
