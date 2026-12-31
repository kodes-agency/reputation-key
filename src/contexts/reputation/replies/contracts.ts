import {
  matchesExpectedReply,
  replyRevisionSchema,
  type ReplyRevision,
} from '#/shared/reply/reply-revision'

export { matchesExpectedReply, replyRevisionSchema, type ReplyRevision }
// The composer checks a draft for unfilled template slots in the browser.
export { unfilledReplySlotsMessage } from '../domain/review-rules'

/** A Google observation is displayed as a reply but has no internal draft row. */
export function replyRevisionOnScreen(
  reply: Readonly<{ id: string; stateRevision?: number }> | null | undefined,
): ReplyRevision | null | undefined {
  if (reply === undefined) return undefined
  return reply?.stateRevision === undefined
    ? null
    : { id: reply.id, stateRevision: reply.stateRevision }
}

export type DraftRevisionFence = ReturnType<typeof createDraftRevisionFence>
export type RecoveredReplyDraft = Readonly<{
  text: string
  selectedLanguage: string | null
  // The picker can change while these exact words are already being saved.
  sentLanguage?: string | null
}>
export type DraftEditBase = Readonly<{
  revision: ReplyRevision | null
  fence: DraftRevisionFence
  editor: number
}>

/** A re-fetch cannot authorize overwriting words composed against an older reply. */
export function createDraftRevisionFence(reviewId: string) {
  let expected: ReplyRevision | null | undefined
  let composing = false
  let latestEditor = 0
  let autosaved: ReplyRevision | undefined
  let pending: Promise<unknown> = Promise.resolve()
  return {
    reviewId,
    showReadOnly(onScreen: ReplyRevision | null | undefined) {
      if (onScreen === undefined) return
      composing = false
      if (
        expected?.id === onScreen?.id &&
        expected &&
        onScreen &&
        expected.stateRevision > onScreen.stateRevision
      )
        return
      expected =
        onScreen === undefined || onScreen === null
          ? onScreen
          : { id: onScreen.id, stateRevision: onScreen.stateRevision }
    },
    beforeWrite(onScreen: ReplyRevision | null | undefined) {
      if ((!composing || expected === undefined) && onScreen !== undefined) {
        composing = true
        if (
          expected &&
          onScreen &&
          expected.id === onScreen.id &&
          expected.stateRevision > onScreen.stateRevision
        )
          return expected
        expected =
          onScreen === null
            ? null
            : { id: onScreen.id, stateRevision: onScreen.stateRevision }
      }
      return expected
    },
    didWrite(saved: ReplyRevision) {
      // Two completed writes can be delivered in the opposite order.
      if (expected?.id === saved.id && expected.stateRevision > saved.stateRevision)
        return
      expected = { id: saved.id, stateRevision: saved.stateRevision }
      composing = true
    },
    // A save can finish after the editor unmounts. Only a confirmed ordinary
    // autosave extends the base for the words still held in the pane.
    recordAutosave(saved: ReplyRevision) {
      autosaved = { id: saved.id, stateRevision: saved.stateRevision }
    },
    compareAutosave(revision: ReplyRevision | null) {
      if (
        !autosaved ||
        revision?.id !== autosaved.id ||
        !matchesExpectedReply(expected ?? null, autosaved)
      )
        return 'other'
      if (revision.stateRevision < autosaved.stateRevision) return 'earlier'
      return revision.stateRevision === autosaved.stateRevision ? 'confirmed' : 'other'
    },
    // A resumed editor supersedes a pending Submit on its first edit,
    // before the debounce starts the newer write.
    markEdited(editor: number) {
      latestEditor = Math.max(latestEditor, editor)
    },
    didDelete() {
      expected = null
      composing = true
    },
    enqueue<T>(write: () => Promise<T>, editor = 0): Promise<T> {
      // A previous editor can still be waiting for its in-flight save before
      // flushing on teardown. Never queue that flush behind a newer edit.
      if (editor < latestEditor) return Promise.reject(new Error('Draft editor changed'))
      latestEditor = editor
      const result = pending.then(write)
      pending = result.catch(() => undefined)
      return result
    },
  }
}
