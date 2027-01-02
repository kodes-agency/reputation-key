import { createContext, useContext } from 'react'

/**
 * How the reply box is drawn: `dock` beside the conversation, or `writing`, the whole
 * sheet of a phone above its keyboard.
 */
export type ComposerPresentation = 'dock' | 'writing'

const Presentation = createContext<ComposerPresentation>('dock')

/** Set by the composer's region; a reply box drawn on its own is a dock. */
export const ComposerPresentationScope = Presentation.Provider

/**
 * For a control that is drawn differently in the writing view. Never ask the screen's
 * width: a phone draws the dock too, until the manager starts to write.
 */
export function useIsWritingView(): boolean {
  return useContext(Presentation) === 'writing'
}
