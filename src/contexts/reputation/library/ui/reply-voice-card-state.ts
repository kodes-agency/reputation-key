import { useState, type SetStateAction } from 'react'
import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import { initialVoiceDraft, rebaseVoiceDraft, type VoiceDraft } from './reply-voice-model'

type DraftState = Readonly<{
  source: ResolvedReplyVoice
  saved: VoiceDraft
  draft: VoiceDraft
}>

export type VoiceDraftState = Readonly<{
  draft: VoiceDraft
  saved: VoiceDraft
  setDraft: (update: SetStateAction<VoiceDraft>) => void
  /** Records what the server accepted; the next read replaces it with stored values. */
  markSaved: (submitted: VoiceDraft) => void
}>

/**
 * One scope's draft. A newer read of the same settings moves the draft onto it
 * and keeps the admin's unsaved edits, so a save elsewhere or a refetch after a
 * refusal never discards them.
 */
export function useVoiceDraft(source: ResolvedReplyVoice): VoiceDraftState {
  const [state, setState] = useState<DraftState>(() => {
    const saved = initialVoiceDraft(source)
    return { source, saved, draft: saved }
  })
  let current = state
  if (state.source !== source) {
    current = {
      source,
      ...rebaseVoiceDraft(state.draft, state.saved, initialVoiceDraft(source)),
    }
    setState(current)
  }
  return {
    draft: current.draft,
    saved: current.saved,
    setDraft: (update) =>
      setState((previous) => ({
        ...previous,
        draft: typeof update === 'function' ? update(previous.draft) : update,
      })),
    markSaved: (submitted) => setState((previous) => ({ ...previous, saved: submitted })),
  }
}
