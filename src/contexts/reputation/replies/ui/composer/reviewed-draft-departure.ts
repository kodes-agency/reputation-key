import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { staleTab } from '#/shared/stale-tab/stale-tab'
import type { DraftPreview } from '#/shared/reply/draft-session'
import {
  acknowledgeDraft,
  type DraftWrite,
  type ReviewedBase,
} from './reviewed-acknowledgement'
import { deliveryBase, screenChanged } from './reviewed-screen'
import type { DeliveryOutcome, ReviewedEditorActions } from './reviewed-editor-actions'

export type PendingWrite = Readonly<{
  before: ReviewedBase
  command: DraftWrite
  preview?: DraftPreview
  typing: number
}>
export type SentWrite = PendingWrite & Readonly<{ result: Promise<DeliveryOutcome> }>

/** The cache can observe this exact save before its response arrives.
 * A matching read is provisional. Only the authenticated acknowledgement
 * can advance the editor or supply the successor of a previously empty slot. */
export function possibleAcknowledgement(sent: SentWrite, seen: ReviewedBase) {
  const before = sent.before
  const row = seen.reply
  const cmd = sent.command
  return (
    'text' in cmd &&
    !!row &&
    row.status === 'draft' &&
    (!before.reply || row.id === before.reply.id) &&
    row.stateRevision === (before.reply?.stateRevision ?? 0) + 1 &&
    row.text === cmd.text &&
    row.publicationCycle === (before.reply?.publicationCycle ?? 0)
  )
}

/** The one permitted follow-up is newer ordinary typing. Never replay a
 * credential or send held, invalid, conflicting or unacknowledged words. */
export function finishDraftOnDeparture(
  actions: Pick<ReviewedEditorActions, 'acknowledge' | 'send' | 'reread'>,
  before: ReviewedBase,
  text: string | null,
  sent: SentWrite | null,
  observed: ReviewedBase | null,
) {
  async function finish() {
    let base = before
    if (sent) {
      const answer = await sent.result
      if (answer.status !== 'saved') throw Error('Missing reply acknowledgement')
      base = acknowledgeDraft(sent.before, sent.command, answer, sent.preview)
      if (observed && screenChanged(base.screen, observed.screen))
        throw Error('Reply changed')
      actions.acknowledge(sent.before.screen, base.reply)
    }
    const words = text?.trim()
    if (!words || words === base.reply?.text.trim() || replyCommentProblem(words)) return
    const command: DraftWrite = {
      ...deliveryBase(base.screen),
      kind: 'text',
      text: words,
      replyLanguageTag: base.reply?.replyLanguageTag ?? null,
    }
    const result = await actions.send(command)
    if (result.status !== 'saved') throw Error('Missing reply acknowledgement')
    const after = acknowledgeDraft(base, command, result)
    actions.acknowledge(base.screen, after.reply)
  }
  return staleTab.trackMutation(
    finish().catch(() => {
      actions.reread?.()
    }),
  )
}
