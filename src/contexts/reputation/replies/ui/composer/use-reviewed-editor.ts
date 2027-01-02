import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { usePageVisible } from '#/components/hooks/use-page-visible'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { useReplyOpen } from './composer-mode-row'
import { createReviewedDraftEditor, lostAccess } from './reviewed-draft-editor'
import { createPreviewSession } from './reviewed-preview-session'
import { fromDetail, type ReviewedBase } from './reviewed-acknowledgement'
import type { ReviewedEditorActions } from './reviewed-editor-actions'
import { holdReplyReload } from '../reply-autosave-coordinator'
import { screenChanged } from './reviewed-screen'

export type ReviewedComposeProps = Readonly<{
  detail: InboxItemDetailResult
  actions: ReviewedEditorActions
  caretRequest: number
  isSaving: boolean
  useStream?: boolean
}>

function connectEditor(
  initial: ReviewedBase,
  actions: ReviewedEditorActions,
  useStream?: boolean,
) {
  let latest = actions
  let life = 0
  const editor = createReviewedDraftEditor(initial, () => latest)
  const session = createPreviewSession(
    {
      transport: (command, signal) => latest.transport(command, signal),
      ordinary: (command, signal) => latest.ordinary(command, signal),
      measure: (event) => latest.measure(event),
      useStream,
    },
    editor.activity,
  )
  return {
    editor,
    session,
    refresh: () => latest.refresh(),
    connect(next: ReviewedEditorActions) {
      latest = next
      const mounted = ++life
      // React can immediately reconnect this very session in development.
      return () =>
        queueMicrotask(() => {
          if (mounted !== life) return
          session.dispose()
          void editor.leave()
        })
    },
  }
}

/** The two stores have the lifetime of the selected Inbox item. Retry,
 * comparison, predecessor and preview data never leave the mounted pane. */
export function useReviewedEditor(
  initial: ReviewedBase,
  { actions, detail, useStream }: ReviewedComposeProps,
) {
  const [connection] = useState(() => connectEditor(initial, actions, useStream))
  const { editor, session, refresh } = connection
  useLayoutEffect(() => connection.connect(actions), [connection, actions])
  const state = useSyncExternalStore(editor.subscribe, editor.read, editor.read)
  const suggestion = useSyncExternalStore(session.subscribe, session.read, session.read)
  useLayoutEffect(() => {
    editor.observe(fromDetail(detail))
  }, [editor, detail])
  const keepPage = state.dirty || !!state.busy || state.problem === 'retry'
  useLayoutEffect(() => (keepPage ? holdReplyReload() : undefined), [keepPage])
  const canChoose =
    state.problem === null ||
    state.problem === 'review_only' ||
    state.problem === 'preview' ||
    state.problem === 'submit'
  const available = detail.replyDraftingAvailable === true
  const dockOpen = useReplyOpen()
  const pageVisible = usePageVisible()
  useEffect(() => {
    session.setReplyOpen(dockOpen && pageVisible)
    return () => session.setReplyOpen(false)
  }, [session, dockOpen, pageVisible])
  useLayoutEffect(() => {
    session.observe(canChoose ? state.base.screen : null, available)
    if (state.dirty && state.problem !== 'review_only') session.supersede()
  }, [session, state.base.screen, state.dirty, state.problem, canChoose, available])

  // A writer acknowledgement carries no authority for a shorter version.
  // Only the fresh decision about this exact saved reply can offer one.
  const providerId = state.base.reply?.origin === 'provider' ? state.base.reply.id : null
  useEffect(() => {
    if (
      !canChoose ||
      !providerId ||
      state.base.screen.action?.decision.kind !== 'blocked'
    )
      return
    const before = editor.read().base.screen
    let active = true
    void refresh()
      .then((read) => {
        if (!active) return
        const fresh = fromDetail(read)
        if (
          !screenChanged(before, editor.read().base.screen) &&
          fresh &&
          !screenChanged(before, fresh.screen)
        )
          editor.observe(fresh)
      })
      .catch((error: unknown) => {
        if (active && lostAccess(error)) editor.clear()
      })
    return () => {
      active = false
    }
  }, [
    editor,
    providerId,
    refresh,
    state.base.reply?.stateRevision,
    canChoose,
    state.base.screen.action?.decision.kind,
  ])

  // Check a retained preview on focus, reconnect and while the tab is open.
  // A failed check hides the suggestion. Acceptance always checks once more.
  const request = suggestion.request
  useEffect(() => {
    if (!request) return
    let active = true
    let checking = false
    const verify = async () => {
      if (!active || checking || session.read().request !== request || editor.read().busy)
        return
      checking = true
      try {
        const read = await refresh()
        if (!active || session.read().request !== request) return
        const seen = fromDetail(read)
        session.observe(seen?.screen ?? null, read.replyDraftingAvailable === true)
        editor.observe(seen)
      } catch (error) {
        if (!active || session.read().request !== request) return
        session.supersede()
        if (lostAccess(error)) editor.clear()
      } finally {
        checking = false
      }
    }
    const recheck = () => {
      void verify()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck()
    }
    window.addEventListener('focus', recheck)
    window.addEventListener('online', recheck)
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(recheck, 30000)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', recheck)
      window.removeEventListener('online', recheck)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [editor, request, session, refresh])
  return { editor, state, suggestion, session, canChoose, available }
}
export type ReviewedSession = ReturnType<typeof useReviewedEditor>
