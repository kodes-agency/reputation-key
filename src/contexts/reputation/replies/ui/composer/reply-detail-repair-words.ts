// What the detail repair says. Words only: no directory value, reference or
// block ID is ever printed.

import type { ConfirmationTone } from '#/components/ui/confirmation-dialog'
import type {
  ReplyDetailAction,
  ReplyDetailKind,
  ReplyDetailReason,
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from '#/contexts/reputation/replies/reply-detail.contracts'
import type { DetailRepairPreview } from './reply-detail-repair-model'

const KIND_NAME: Readonly<Record<ReplyDetailKind, string>> = {
  contact: 'contact details',
  signer: 'signature',
}

const capitalise = (words: string): string =>
  words.charAt(0).toUpperCase() + words.slice(1)

export const kindName = (kind: ReplyDetailKind): string => capitalise(KIND_NAME[kind])

export function groupTitle(group: ReplyDetailWarningGroup): string {
  const kinds = [...new Set(group.parts.map((part) => part.kind))].sort()
  const named = capitalise(kinds.map((kind) => KIND_NAME[kind]).join(' and '))
  const plural = kinds.length > 1 || kinds[0] === 'contact'
  return `${named} ${plural ? 'need' : 'needs'} review`
}

const REASON: Readonly<Record<ReplyDetailReason, string>> = {
  edited: 'It was edited after it was added.',
  duplicated: 'It appears more than once.',
  overlap: 'It overlaps another detail.',
  language_changed:
    'The reply language changed since it was added, so it cannot be reapplied.',
  retired: 'Its directory entry was retired. You can only remove it.',
  not_permitted: 'It can no longer be used in this reply. You can only remove it.',
  reference_erased: 'Its directory entry is no longer available. You can only remove it.',
}

export function partReasons(part: ReplyDetailWarningPart): string[] {
  if (part.absent) return ['Nothing of it is left in the reply.']
  return [
    ...part.reasons.map((reason) => REASON[reason]),
    ...(part.cleanupRequired
      ? ['Some highlighted text may be your own words. Check it before removing.']
      : []),
  ]
}

export const ACTION_LABEL: Readonly<Record<ReplyDetailAction, string>> = {
  reapply: 'Reapply',
  remove: 'Remove',
}

/** The group's button: "Review removal" when removing is the only thing it can do. */
export const reviewLabel = (group: ReplyDetailWarningGroup): string =>
  group.parts.some((part) => part.actions.includes('reapply'))
    ? 'Review change'
    : 'Review removal'

export type ReviewWords = Readonly<{
  title: string
  description: string
  confirmLabel: string
  pendingLabel: string
  cancelLabel: string
  tone: ConfirmationTone
}>

const EMPTY_WORDS = {
  pendingLabel: 'Working…',
  cancelLabel: 'Keep draft',
  tone: 'destructive',
} as const

export function reviewWords(text: string, preview: DetailRepairPreview): ReviewWords {
  if (preview.outcome === 'removed')
    return {
      ...EMPTY_WORDS,
      title: 'Remove this empty draft',
      description:
        'Removing the highlighted text leaves nothing, so the draft is deleted. Nothing is published.',
      confirmLabel: 'Delete draft',
    }
  if (preview.outcome === 'cleared')
    return {
      ...EMPTY_WORDS,
      title: 'Clear this draft and keep its publication record',
      description:
        'Removing the highlighted text leaves nothing, so the draft is emptied. Its publication record stays. Nothing is published.',
      confirmLabel: 'Clear draft',
    }
  const removes = preview.removed.length > 0
  const inserts = preview.inserted.length > 0
  const change =
    removes && inserts
      ? 'The highlighted text is removed and the approved detail is put back.'
      : inserts
        ? 'The approved detail is put back where it was.'
        : 'The highlighted text is removed.'
  return {
    title: 'Review the change',
    description:
      preview.resultText === text
        ? 'The words stay as they are. The warning is cleared.'
        : `${change} Nothing else in the draft changes.`,
    confirmLabel: 'Apply change',
    pendingLabel: 'Applying…',
    cancelLabel: 'Cancel',
    tone: 'neutral',
  }
}
