// The guest page states the preview can show, and the small state machine
// behind "Try as guest". Pure: no React, no server. The static states are
// what the filmstrip draws; the machine moves between the same states when a
// manager clicks through the page, and writes nothing anywhere.
import type {
  PortalPreview,
  PortalPreviewOrigin,
  PortalPreviewSource,
} from '#/contexts/portal/application/portal-management-contracts'
import type { GuestPagePreviewState } from '#/contexts/guest/page/ui/public-portal/guest-page-preview-state'

/**
 * Where a guest's private note stands after a rating. Opening and writing it
 * are the note card's own business (the real card is drawn); the preview only
 * needs to know whether it was offered and whether it was sent.
 */
export type PreviewNoteState = 'none' | 'offered' | 'sent'

export type PreviewPageState =
  /** Before a rating: the rating card. */
  | Readonly<{ phase: 'arrival' }>
  | Readonly<{ phase: 'direct' }>
  /** After a rating was sent: the receipt, the Google card, and maybe the note. */
  | Readonly<{ phase: 'rated'; rating: number; note: PreviewNoteState }>

export const ARRIVAL_STATE: PreviewPageState = Object.freeze({ phase: 'arrival' })

/**
 * The state the guest page's own preview vocabulary (`previewResponseState`)
 * draws, so the preview and the page agree on what each state means.
 */
export function guestPreviewState(state: PreviewPageState): GuestPagePreviewState {
  if (state.phase === 'direct') return { kind: 'direct' }
  if (state.phase === 'arrival') return { kind: 'arrival' }
  if (state.note === 'sent') return { kind: 'done', rating: state.rating }
  return { kind: 'rated', rating: state.rating, noteEligible: state.note === 'offered' }
}

/** The page after `rating` is sent: the note is offered at or below the threshold. */
export function ratedState(rating: number, threshold: number): PreviewPageState {
  return { phase: 'rated', rating, note: rating <= threshold ? 'offered' : 'none' }
}

export type PreviewStateId = 'arrival' | 'low' | 'high' | 'done'

export type PreviewStateOption = Readonly<{
  id: PreviewStateId
  /** What the filmstrip prints under the thumbnail. */
  label: string
  /** What a screen reader hears. */
  name: string
  state: PreviewPageState
}>

const LOW_RATING = 2
const HIGH_RATING = 5

export function previewGoesToGoogle(preview: PortalPreview | null): boolean {
  return preview !== null && preview.skipPrivateRating && preview.googleReviewAvailable
}

export function initialPreviewOption(skipPrivateRating: boolean): PreviewStateOption {
  if (skipPrivateRating)
    return {
      id: 'arrival',
      label: 'Google review',
      name: 'Google review',
      state: { phase: 'direct' },
    }
  return { id: 'arrival', label: 'Arrival', name: 'Arrival', state: ARRIVAL_STATE }
}

/**
 * The filmstrip: arrival, after a low rating (the note is offered), after a high
 * one (it is not), and the note sent. A low rating is 2 stars as on the board,
 * or the threshold itself when that is lower; with no rating offered a note
 * there is no low rating to show.
 */
export function previewStateOptions(
  threshold: number,
  skipPrivateRating = false,
): readonly PreviewStateOption[] {
  const arrival = initialPreviewOption(skipPrivateRating)
  if (skipPrivateRating) return [arrival]
  const high: PreviewStateOption = {
    id: 'high',
    label: `After ${HIGH_RATING}★`,
    name: `After a ${HIGH_RATING} star rating`,
    state: ratedState(HIGH_RATING, threshold),
  }
  const low = Math.min(LOW_RATING, threshold)
  if (low < 1) return [arrival, high]
  return [
    arrival,
    {
      id: 'low',
      label: `After ${low}★`,
      name: `After a ${low} star rating`,
      state: ratedState(low, threshold),
    },
    high,
    {
      id: 'done',
      label: 'Done',
      name: 'After the private note is sent',
      state: { phase: 'rated', rating: low, note: 'sent' },
    },
  ]
}

const SOURCE_NAME: Readonly<Record<PortalPreviewSource, string>> = {
  draft: 'Draft',
  live: 'Live',
}

/** The line over the phone: "Draft · Arrival · English", or "Version 4 · Arrival · English". */
export function stateCaption(
  source: PortalPreviewOrigin,
  stateLabel: string,
  languageName: string,
  version: number | null = null,
): string {
  const name =
    source === 'version' ? `Version ${version ?? ''}`.trim() : SOURCE_NAME[source]
  return `${name} · ${stateLabel} · ${languageName}`
}

export type TryAsGuestAction =
  /** The rating form sent a rating. */
  | Readonly<{ type: 'rate'; rating: number }>
  | Readonly<{ type: 'sendNote' }>
  | Readonly<{ type: 'change' }>
  | Readonly<{ type: 'restart' }>

/** One step of a guest's visit, played locally. Anything that does not apply changes nothing. */
export function tryAsGuestReducer(
  state: PreviewPageState,
  action: TryAsGuestAction,
  threshold: number,
): PreviewPageState {
  switch (action.type) {
    case 'rate':
      return ratedState(action.rating, threshold)
    case 'sendNote':
      return state.phase === 'rated' && state.note === 'offered'
        ? { ...state, note: 'sent' }
        : state
    case 'change':
      return state.phase === 'rated' ? ARRIVAL_STATE : state
    case 'restart':
      return ARRIVAL_STATE
  }
}
