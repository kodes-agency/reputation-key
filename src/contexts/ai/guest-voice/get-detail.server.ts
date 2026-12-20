// One Guest Voice detail: an issue, a serious-report group or a topic of the period the
// page drew. The same read as the page, under the same admission and final gate, with two
// checks of its own: the dates must be the page's (else a refresh, before any analysis is
// read), and an issue or topic is a pattern, so it opens only when the year proves
// patterns. A serious report opens at any volume, by its exact reason and issue or none.
// Examples are the target's current members this reader may open, looked up after the
// facts lock; one whose source changed since the read asks the open target to refresh
// (`refresh_required`), which it does once. A refusal of the reader's Inbox search is said
// at the top of the answer (`inboxSearch: 'denied'`), where a topic or an answer without a
// drawer can carry it too. No sentence and no review text is read.
import { REVIEW_URGENT_REASONS_V3 } from '#/shared/analysis/review-analysis-v3'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import {
  buildGuestVoiceDetail,
  withDetailExamples,
} from '../application/read-models/guest-voice-v2-details'
import { NO_EXAMPLES } from '../application/read-models/guest-voice-v2-evidence'
import type { GuestVoiceDates } from '../domain/guest-voice-coverage'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceInboxSearch,
} from './contracts'
import { withoutInboxSearch } from './guest-voice-interactive.contracts'
import { resolveExamples } from './guest-voice-v2-resolve.server'
import { addDays } from './local-date.contracts'
import {
  guestVoiceAnswer,
  readGuestVoice,
  type GuestVoiceLinkAccess,
  type GuestVoiceReadContext,
  type GuestVoiceReadDependencies,
  type GuestVoiceReadInput,
  type GuestVoiceReadOutcome,
  type GuestVoiceReadStop,
} from './get-read-context.server'

export type ReadGuestVoiceDetailInput = GuestVoiceReadInput &
  Readonly<{
    /** The dates of the page read the detail was opened from. */
    startLocalDate: string
    endLocalDate: string
    target: GuestVoiceDetailTarget
    links: GuestVoiceLinkAccess
  }>
export type ReadGuestVoiceDetailDeps = GuestVoiceReadDependencies
/** Always a `coverage-v1` answer; a refused reader gets an error, never a variant. */
export type GuestVoiceDetailResponse = GuestVoiceDetailResult

/** The longest selection a page draws. */
const MAX_SELECTED_DAYS = 365

function validTarget(target: GuestVoiceDetailTarget): boolean {
  switch (target.kind) {
    case 'topic':
      return REVIEW_TOPICS_V3.includes(target.topic)
    case 'issue':
      return target.issueId !== '' && ['complaint', 'praise'].includes(target.sense)
    case 'concern':
      return target.issueId !== '' && REVIEW_URGENT_REASONS_V3.includes(target.reason)
  }
}

function validBounds(dates: GuestVoiceDates): boolean {
  try {
    addDays(dates.startLocalDate, 0)
    addDays(dates.endLocalDate, 0)
    return (
      dates.startLocalDate <= dates.endLocalDate &&
      addDays(dates.startLocalDate, MAX_SELECTED_DAYS - 1) >= dates.endLocalDate
    )
  } catch {
    return false
  }
}

/** The request asks about exactly the dates this read selected, for a target that can exist. */
function asksAboutSelection(input: ReadGuestVoiceDetailInput, selected: GuestVoiceDates) {
  return (
    validBounds(input) &&
    validTarget(input.target) &&
    selected.startLocalDate === input.startLocalDate &&
    selected.endLocalDate === input.endLocalDate
  )
}

/**
 * The detail for a reader refused the Inbox search: every link, date and search scope
 * withdrawn, counts kept, and the refusal said at the top so that a client drops what an
 * earlier answer gave, even for a topic or an answer without a drawer. It never grants.
 */
export function detailWithoutInboxSearch(
  detail: GuestVoiceDetailResult,
): GuestVoiceDetailResult {
  return { ...withoutInboxSearch(detail), inboxSearch: 'denied' }
}

function refusedIf(
  inboxSearch: GuestVoiceInboxSearch,
  detail: GuestVoiceDetailResult,
): GuestVoiceDetailResult {
  return inboxSearch === 'denied' ? detailWithoutInboxSearch(detail) : detail
}

async function loadedDetail(
  context: GuestVoiceReadContext,
  input: ReadGuestVoiceDetailInput,
): Promise<GuestVoiceDetailResult> {
  const { period } = context
  const { target, links } = input
  // Proved by the population alone: an issue or topic needs a year that shows patterns.
  if (target.kind !== 'concern' && period.coverage.annual.status !== 'qualified')
    return { contract: GUEST_VOICE_CONTRACT, status: 'not_found' }
  const { breakdown } = period.coverage.selected
  if (breakdown.status === 'unknown' && breakdown.reason === 'starting')
    return { contract: GUEST_VOICE_CONTRACT, status: 'preparing' }
  const inboxSearch = await links.inboxSearch()
  const draft = buildGuestVoiceDetail({
    period,
    target,
    inboxSearch,
    source: context.source,
  })
  if (draft === null)
    return refusedIf(inboxSearch, { contract: GUEST_VOICE_CONTRACT, status: 'not_found' })
  if (draft.examples === null)
    return refusedIf(inboxSearch, withDetailExamples(draft, NO_EXAMPLES, inboxSearch))
  const resolved = await resolveExamples(draft.examples, draft.source, links.readers)
  // A member the reader may open is no longer the source counted: the membership may have
  // moved, so the drawer's figures could be stale. An item merely refused is no movement.
  if (resolved.movedCount > 0)
    return { contract: GUEST_VOICE_CONTRACT, status: 'refresh_required' }
  // Asked again after the lookups: a reader refused meanwhile gets no link and no search.
  const late = await links.inboxSearch()
  return refusedIf(late, withDetailExamples(draft, resolved, late))
}

function detailOf(
  outcome: GuestVoiceReadOutcome,
  input: ReadGuestVoiceDetailInput,
): Promise<GuestVoiceDetailResult> | GuestVoiceDetailResult {
  switch (outcome.status) {
    case 'loaded':
      return loadedDetail(outcome, input)
    case 'failed':
      return { contract: GUEST_VOICE_CONTRACT, status: 'failed', reason: outcome.reason }
    case 'refresh_required':
    case 'unknown_total':
      return { contract: GUEST_VOICE_CONTRACT, status: outcome.status }
  }
}

function stopped(stop: GuestVoiceReadStop): GuestVoiceDetailResult {
  return { contract: GUEST_VOICE_CONTRACT, ...stop }
}

export function createReadGuestVoiceDetail(deps: ReadGuestVoiceDetailDeps) {
  // Validation runs inside the shared admission: a direct application caller is refused
  // or admitted exactly as a server-function caller is, before its request is judged.
  return (input: ReadGuestVoiceDetailInput): Promise<GuestVoiceDetailResponse> =>
    readGuestVoice(
      deps,
      input,
      {
        withHistory: input.target.kind === 'issue',
        acceptsSelection: (selected) => asksAboutSelection(input, selected),
        factsFailure: 'throw',
      },
      {
        finish: async (outcome) => guestVoiceAnswer(await detailOf(outcome, input)),
        stop: stopped,
      },
    )
}
export type ReadGuestVoiceDetail = ReturnType<typeof createReadGuestVoiceDetail>
