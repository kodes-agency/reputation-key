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
import { createHash } from 'node:crypto'
import { REVIEW_URGENT_REASONS_V3 } from '#/shared/analysis/review-analysis-v3'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import {
  buildGuestVoiceDetail,
  type GuestVoiceDetailDraft,
  withDetailExamples,
} from '../application/read-models/guest-voice-v2-details'
import { NO_EXAMPLES } from '../application/read-models/guest-voice-v2-evidence'
import { aiError } from '../domain/errors'
import type { GuestVoiceDates } from '../domain/guest-voice-coverage'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceInboxSearch,
} from './contracts'
import { withoutInboxSearch } from './guest-voice-interactive.contracts'
import {
  resolveExamples,
  confirmedReviewIds,
  sourceUnavailable,
  sourcesStillCurrent,
} from './guest-voice-v2-resolve.server'
import { openDailyReports } from './daily-concern.server'
import { addDays, dailyReportWindow } from './local-date.contracts'
import {
  originalReports,
  reportSelection,
  type ReportSelectionCache,
} from './report-selection.server'
import {
  guestVoiceAnswer,
  GUEST_VOICE_REREAD,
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
export type ReadGuestVoiceDetailDeps = GuestVoiceReadDependencies & {
  reportSelections?: ReportSelectionCache
}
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

type FindingDraft = GuestVoiceDetailDraft & {
  openIds?: ReadonlySet<string>
}

/**
 * A change of members can keep exactly the same count. Bind the link to the
 * source versions as well as the Property and dates. The digest is only a
 * freshness check. Each page re-reads both sets of permissions and all members.
 */
function matchingSet(input: ReadGuestVoiceDetailInput, draft: FindingDraft) {
  const {
    members,
    read: { drawer },
  } = draft
  const count =
    drawer.kind === 'topic'
      ? drawer.assessment.mentionedReviewCount
      : drawer.kind === 'issue'
        ? drawer.statistics.reviewCount
        : drawer.reviewCount
  if (!members || count === 0 || count !== members.candidates.length) return undefined
  // Reanalysing unchanged words or reordering the three examples preserves
  // the link. The fresh source check still verifies each current sequence.
  const rows = members.candidates
    .map(
      ({ reviewId, sourceRevision, localDate, rating }) =>
        [reviewId, sourceRevision, localDate, rating] as const,
    )
    .sort(([a], [b]) => a.localeCompare(b))
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        input.organizationId,
        input.propertyId,
        input.range,
        input.startLocalDate,
        input.endLocalDate,
        input.target,
        ...(input.dates ? ['pinned'] : []),
        draft.source,
        rows,
      ]),
    )
    .digest('hex')
  return {
    revision,
    range: input.range,
    ...(input.dates ? { pinned: true as const } : {}),
  }
}

async function draftFor(
  context: GuestVoiceReadContext,
  { target, links }: ReadGuestVoiceDetailInput,
  inboxSearch: GuestVoiceInboxSearch,
  original?: ReadonlySet<string>,
): Promise<FindingDraft | 'unavailable' | null> {
  const { period, source } = context
  if (target.kind !== 'concern' || !target.openOnly) {
    return buildGuestVoiceDetail({ period, target, inboxSearch, source })
  }
  if (inboxSearch !== 'permitted') return null
  const open = await openDailyReports(context, links, original)
  if (open === 'read_failed') {
    // Only the Inbox reconstructs the original selection, even when it is empty.
    if (original !== undefined) throw sourceUnavailable()
    return 'unavailable'
  }
  if (!open) return 'unavailable'
  // An answered member stays in the finding. A new open member of the
  // same issue still changes the digest, so the drawer must be refreshed.
  const draft = buildGuestVoiceDetail({
    period,
    target,
    inboxSearch,
    source,
    openReports: original ? new Set([...original, ...open]) : open,
  })
  if (!draft?.members) return draft
  const counted = draft.members.candidates.map((c) => c.reviewId)
  return { ...draft, openIds: new Set(counted.filter((id) => open.has(id))) }
}

/** A report may close or reopen without a change to the review text. */
async function sameOpenReports(
  context: GuestVoiceReadContext,
  input: ReadGuestVoiceDetailInput,
  revision: string | undefined,
  openIds?: ReadonlySet<string>,
  original?: ReadonlySet<string>,
): Promise<boolean> {
  const latest = await draftFor(context, input, 'permitted', original)
  return (
    revision !== undefined &&
    !!latest &&
    latest !== 'unavailable' &&
    (!openIds ||
      (openIds.size === latest.openIds?.size &&
        [...openIds].every((id) => latest.openIds?.has(id)))) &&
    matchingSet(input, latest)?.revision === revision
  )
}

async function loadedDetail(
  context: GuestVoiceReadContext,
  input: ReadGuestVoiceDetailInput,
  cache: ReportSelectionCache | undefined,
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
  const draft = await draftFor(context, input, inboxSearch)
  if (draft === 'unavailable')
    return { contract: GUEST_VOICE_CONTRACT, status: 'failed', reason: 'source' }
  if (draft === null)
    return refusedIf(inboxSearch, { contract: GUEST_VOICE_CONTRACT, status: 'not_found' })
  const reviewSet = matchingSet(input, draft)
  const withLinks = (resolved: typeof NO_EXAMPLES, access: GuestVoiceInboxSearch) => {
    const detail = withDetailExamples(draft, resolved, access)
    return reviewSet && access === 'permitted'
      ? { ...detail, drawer: { ...detail.drawer, reviewSet } }
      : refusedIf(access, detail)
  }
  if (draft.examples === null) return withLinks(NO_EXAMPLES, inboxSearch)
  const resolved = await resolveExamples(draft.examples, draft.source, links.readers)
  // A member the reader may open is no longer the source counted: the membership may have
  // moved, so the drawer's figures could be stale. An item merely refused is no movement.
  if (resolved.movedCount > 0)
    return { contract: GUEST_VOICE_CONTRACT, status: 'refresh_required' }
  // Asked again after the lookups: a reader refused meanwhile gets no link and no search.
  const late = await links.inboxSearch()
  if (target.kind === 'concern' && target.openOnly) {
    if (late === 'denied')
      return refusedIf(late, { contract: GUEST_VOICE_CONTRACT, status: 'not_found' })
    if (!(await sameOpenReports(context, input, reviewSet?.revision)))
      return { contract: GUEST_VOICE_CONTRACT, status: 'refresh_required' }
    if (reviewSet && draft.members)
      reviewSet.revision = await reportSelection(
        reviewSet.revision,
        draft.members.candidates,
        cache,
      )
  }
  return withLinks(resolved, late)
}

function detailOf(
  outcome: GuestVoiceReadOutcome,
  input: ReadGuestVoiceDetailInput,
  cache: ReportSelectionCache | undefined,
): Promise<GuestVoiceDetailResult> | GuestVoiceDetailResult {
  switch (outcome.status) {
    case 'loaded':
      return loadedDetail(outcome, input, cache)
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
        finish: async (outcome) =>
          guestVoiceAnswer(await detailOf(outcome, input, deps.reportSelections)),
        stop: stopped,
      },
    )
}
export type ReadGuestVoiceDetail = ReturnType<typeof createReadGuestVoiceDetail>

async function selectedReports(
  context: GuestVoiceReadContext,
  { revision, target, endLocalDate }: ReadGuestVoiceDetailInput & { revision: string },
  cache: ReportSelectionCache | undefined,
) {
  if (target.kind !== 'concern' || !target.openOnly) return undefined
  const window = dailyReportWindow(endLocalDate)
  const recent = context.period.build.current.filter(
    (r) =>
      r.urgentReason === target.reason &&
      r.localDate >= window.startLocalDate &&
      r.localDate <= window.endLocalDate,
  )
  return new Set(await originalReports(revision, recent, cache))
}

export async function requireInboxSearch(
  links: GuestVoiceLinkAccess,
): Promise<'permitted'> {
  const search = await links.inboxSearch()
  if (search !== 'permitted') throw aiError('forbidden', 'Inbox access denied')
  return search
}

/** The Inbox's page read happens inside the same final authority check as a drawer. */
export function createReadGuestVoiceMatches(deps: ReadGuestVoiceDetailDeps) {
  return <T>(
    input: ReadGuestVoiceDetailInput & Readonly<{ revision: string }>,
    page: (
      ids: readonly string[],
      revisions: ReadonlyMap<string, number>,
      openReportCount: number | undefined,
    ) => Promise<T>,
  ): Promise<T | null> =>
    readGuestVoice<T | null>(
      deps,
      input,
      {
        acceptsSelection: (selected) => asksAboutSelection(input, selected),
        factsFailure: 'throw',
      },
      {
        stop: () => null,
        finish: async (outcome) => {
          if (outcome.status === 'failed' && outcome.reason === 'source')
            throw sourceUnavailable()
          if (outcome.status !== 'loaded') return guestVoiceAnswer(null)
          const { links, target } = input
          const inboxSearch = await requireInboxSearch(links)
          const original = await selectedReports(outcome, input, deps.reportSelections)
          const digest = original ? input.revision.slice(0, 64) : input.revision
          const draft = await draftFor(outcome, input, inboxSearch, original)
          if (
            draft === 'unavailable' ||
            !draft?.members ||
            matchingSet(input, draft)?.revision !== digest
          )
            return GUEST_VOICE_REREAD
          const ids = await confirmedReviewIds(draft.members, draft.source, links.readers)
          await requireInboxSearch(links)
          if (!ids) return GUEST_VOICE_REREAD
          const revisions = new Map(
            draft.members.candidates.map((c) => [c.reviewId, c.sourceRevision]),
          )
          const result = await page(ids, revisions, draft.openIds?.size)
          // Inbox reads live text. An edit during that read can leave both ID and count intact.
          if (result === null) return GUEST_VOICE_REREAD
          if (
            target.kind === 'concern' &&
            target.openOnly &&
            !(await sameOpenReports(outcome, input, digest, draft.openIds, original))
          )
            return GUEST_VOICE_REREAD
          const current = await sourcesStillCurrent(
            draft.members,
            draft.source,
            links.readers,
          )
          return current ? guestVoiceAnswer(result) : GUEST_VOICE_REREAD
        },
      },
    )
}
