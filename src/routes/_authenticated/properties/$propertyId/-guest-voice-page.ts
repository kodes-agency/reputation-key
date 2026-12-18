// What Guest voice draws for a Property, from the shared page reader's state. Every
// answer is mapped on its own: AI off, a bounded failure, a total that cannot be
// stated, a read still starting, counts without findings, a low-volume year and the
// full page each reach their own screen; a refusal never reaches here (the route
// draws its own denial), and no answer is read as "being prepared" for want of another.
import type { GuestVoicePageRead } from '#/contexts/ai/guest-voice/contracts'
import type { GuestVoiceDrawerHost } from '#/contexts/ai/guest-voice/ui/guest-voice-v2-body'
import type { GuestVoiceGoalFacts } from '#/contexts/ai/guest-voice/ui/guest-voice-rating-goal-words'
import type {
  GuestVoicePageReadState,
  GuestVoiceRetry,
} from '#/contexts/ai/guest-voice/ui/guest-voice-reads'
import type { GuestVoicePageContent } from '#/contexts/ai/guest-voice/ui/property-guest-voice-page'
import type { RatingGoalCardView } from '#/contexts/reporting/rating-goals/contracts'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'

/** What the route adds to a read: the detail host and the latest search decision. */
export type GuestVoiceReadExtras = Readonly<{
  drawer?: GuestVoiceDrawerHost
  /**
   * Inbox search is withdrawn from the property (a detail or a newer page refused it, or
   * analysis is off) until a page read begun after that permits it again.
   */
  newerSearchRefusal?: boolean
}>

function readContent(
  read: GuestVoicePageRead,
  retry: GuestVoiceRetry,
  extras: GuestVoiceReadExtras,
): GuestVoicePageContent {
  const { newerSearchRefusal = false } = extras
  switch (read.status) {
    case 'disabled':
      return { kind: 'disabled' }
    // No selected period: the reason or the missing total, and a manual retry.
    case 'failed':
    case 'unknown_total':
      return { kind: 'read', view: { read, retry, newerSearchRefusal } }
    // A selected period: counts first; a bookmarked detail is the server's to decide.
    case 'preparing':
    case 'coverage_only':
    case 'not_enough_reviews':
    case 'ready':
      return {
        kind: 'read',
        view: { read, retry, newerSearchRefusal, drawer: extras.drawer },
      }
  }
}

/**
 * The page content for the reader's state. A refusal is the route's: it draws a denial
 * holding nothing private. A failed or incompatible read keeps the range usable.
 */
export function guestVoicePageContent(
  state: Exclude<GuestVoicePageReadState, Readonly<{ status: 'denied' }>>,
  extras: GuestVoiceReadExtras = {},
): GuestVoicePageContent {
  switch (state.status) {
    case 'loading':
      return { kind: 'loading' }
    case 'failed':
      return { kind: 'failed', retry: state.retry, reload: state.reload }
    case 'ready':
      return readContent(state.page, state.retry, extras)
  }
}

/**
 * The range Guest voice draws for the address's. It has no "All time": a bookmark that
 * still says so is read as the automatic window, as the server reads it, and the page
 * shows (and the address then says) that window rather than a control with nothing chosen.
 */
export function guestVoiceV2RangeOf(range: GuestVoiceRange): GuestVoiceRange {
  return range === 'all' ? 'auto' : range
}

/**
 * Where the Property's active Google rating goal stands, for the header meta line.
 * Only an active goal is named: one reached, ended or not yet read is not a goal the page
 * has anything to say about, and a card that could not be read (no goal, no permission,
 * the capability off) is `undefined` and says nothing.
 */
export function guestVoiceGoalOf(
  card: RatingGoalCardView | null | undefined,
): GuestVoiceGoalFacts | null {
  if (card === null || card === undefined || card.state !== 'active') return null
  return {
    mode: card.mode,
    target: card.target,
    shows: card.google?.shows ?? null,
    status: card.status,
  }
}
