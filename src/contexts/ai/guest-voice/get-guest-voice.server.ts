// Guest Voice's page, which Overview shares: the first matching period rule over one
// authorised read. Counts come from Review's population and findings from the assessed
// comments alone. After the facts lock is released, only a small Property looks up
// recent example links. The automatic period also checks open serious reports. A link
// that finds a counted source changed asks for one fresh read of the membership. No
// sentence and no review text is read on this path.
import type { AiTrendPopulationReview } from '#/contexts/reputation/public-api'
import {
  guestVoiceClaimsContext,
  projectGuestVoiceClaims,
  projectSeriousReports,
} from '../application/read-models/guest-voice-v2-build'
import {
  planRecentExamples,
  recentReviewsOf,
} from '../application/read-models/guest-voice-v2-evidence'
import type { GuestVoiceCoverage } from '../domain/guest-voice-coverage'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoicePageRead,
  type GuestVoicePeriodPageRead,
  type GuestVoicePreparingRead,
  type GuestVoiceSeriousReports,
} from './contracts'
import type {
  PopulationRange,
  SelectedPopulation,
} from './guest-voice-v2-population.server'
import { resolveExamples } from './guest-voice-v2-resolve.server'
import {
  GUEST_VOICE_REREAD,
  guestVoiceAnswer,
  readGuestVoice,
  type GuestVoiceFinish,
  type GuestVoiceLinkAccess,
  type GuestVoiceReadContext,
  type GuestVoiceReadDependencies,
  type GuestVoiceReadInput,
  type GuestVoiceReadOutcome,
  type GuestVoiceReadStop,
} from './get-read-context.server'
import { dailyConcern } from './daily-concern.server'
import type { GuestVoiceInteractivePeriod } from './period.server'

export type GuestVoiceV2Range = PopulationRange
export type ReadGuestVoiceV2Dependencies = GuestVoiceReadDependencies
export type ReadGuestVoiceV2Input = GuestVoiceReadInput &
  Readonly<{ links: GuestVoiceLinkAccess }>
/** Always a `coverage-v1` answer; a refused reader gets an error, never a variant. */
export type GuestVoiceV2Response = GuestVoicePageRead

type PeriodStatus = GuestVoicePeriodPageRead['status']
type RecentLinks = Pick<GuestVoicePreparingRead, 'latestReviews' | 'latestReviewCount'>
type PageFinish = GuestVoiceFinish<GuestVoicePageRead>

const NO_RECENT_LINKS: RecentLinks = Object.freeze({
  latestReviews: Object.freeze([]),
  latestReviewCount: 0,
})

/**
 * The first matching period rule: a read still starting; nothing assessed, or a breakdown
 * that cannot be known; assessed comments in a year too small (or unproved) for patterns;
 * the full page.
 */
function pageStatus(coverage: GuestVoiceCoverage): PeriodStatus {
  const { breakdown } = coverage.selected
  if (breakdown.status === 'unknown')
    return breakdown.reason === 'starting' ? 'preparing' : 'coverage_only'
  if (breakdown.analysedTextReviewCount === 0) return 'coverage_only'
  return coverage.annual.status === 'qualified' ? 'ready' : 'not_enough_reviews'
}

/** With an unknown breakdown, the reports the comments assessed so far prove; else none. */
function provedReports(
  period: GuestVoiceInteractivePeriod,
  claims: ReturnType<typeof guestVoiceClaimsContext> | undefined,
): GuestVoiceSeriousReports | null {
  return period.coverage.selected.breakdown.status === 'unknown' &&
    period.selected.analysed.length > 0
    ? projectSeriousReports(period, claims)
    : null
}

/** The selected dates' live rows, ratings without a comment and waiting reviews included. */
function selectedRows(
  population: SelectedPopulation,
): readonly AiTrendPopulationReview[] {
  const { startLocalDate, endLocalDate } = population.selected
  return population.reviews.filter(
    (row) => row.localDate >= startLocalDate && row.localDate <= endLocalDate,
  )
}

/**
 * Up to three recent rows the reader may open, newest local day first, then ID; `moved`
 * when a row the Inbox opens is no longer the source counted, so the counts may be stale.
 * An item the reader may not open, or a source Review could not confirm, only loses links.
 */
async function recentLinks(
  context: GuestVoiceReadContext,
  links: GuestVoiceLinkAccess,
): Promise<RecentLinks | 'moved'> {
  const plan = planRecentExamples(selectedRows(context.population))
  const resolved = await resolveExamples(plan, context.source, links.readers)
  return resolved.movedCount > 0 ? 'moved' : recentReviewsOf(resolved)
}

async function periodPage(
  context: GuestVoiceReadContext,
  links: GuestVoiceLinkAccess,
  range: PopulationRange,
): Promise<PageFinish> {
  const { period, population } = context
  const { coverage } = period
  // Asked even when no link is wanted: it decides the staff search and the recent rows.
  const inboxSearch = await links.inboxSearch()
  const status = pageStatus(coverage)
  const checkDaily = range === 'auto' && inboxSearch === 'permitted'
  const claims =
    checkDaily && period.build.current.some((review) => review.urgentReason !== null)
      ? guestVoiceClaimsContext(period)
      : undefined
  const read = {
    ...(checkDaily
      ? { dailyConcern: await dailyConcern(context, claims?.concerns ?? [], links) }
      : {}),
    contract: GUEST_VOICE_CONTRACT,
    window: population.window,
    coverage,
    inboxSearch,
  }
  if (status === 'ready')
    return guestVoiceAnswer({
      ...read,
      status,
      ...projectGuestVoiceClaims(period, {
        inboxSearch,
        ...(claims ? { context: claims } : {}),
      }),
    })
  // Recent rows only for a proved small Property: an unknown year proves nothing.
  const looksUp = coverage.annual.status === 'below_ten' && inboxSearch === 'permitted'
  const recent = looksUp ? await recentLinks(context, links) : NO_RECENT_LINKS
  if (recent === 'moved') return GUEST_VOICE_REREAD
  const rows = { allReviewCount: coverage.selected.liveReviewCount, ...recent }
  const page: GuestVoicePeriodPageRead =
    status === 'preparing'
      ? { ...read, ...rows, status }
      : status === 'coverage_only'
        ? { ...read, ...rows, status, seriousConcerns: provedReports(period, claims) }
        : {
            ...read,
            ...rows,
            status,
            seriousConcerns: projectSeriousReports(period, claims),
          }
  if (!looksUp || (await links.inboxSearch()) === 'permitted')
    return guestVoiceAnswer(page)
  // Refused while the links were looked up: the counts stay, every link goes.
  const { dailyConcern: _lead, ...visible } = page
  return guestVoiceAnswer({ ...visible, inboxSearch: 'denied', ...NO_RECENT_LINKS })
}

async function pageOf(
  outcome: GuestVoiceReadOutcome,
  links: GuestVoiceLinkAccess,
  range: PopulationRange,
): Promise<PageFinish> {
  switch (outcome.status) {
    case 'loaded':
      return periodPage(outcome, links, range)
    case 'failed':
      return guestVoiceAnswer({
        contract: GUEST_VOICE_CONTRACT,
        status: 'failed',
        reason: outcome.reason,
      })
    case 'unknown_total':
      return guestVoiceAnswer({ contract: GUEST_VOICE_CONTRACT, status: 'unknown_total' })
    case 'refresh_required':
      // Only a detail checks its dates; a page read never asks for a refresh.
      throw new TypeError('A Guest voice page read asked for a refresh')
  }
}

function stopped(stop: GuestVoiceReadStop): GuestVoicePageRead {
  return { contract: GUEST_VOICE_CONTRACT, ...stop }
}

export function createReadGuestVoiceV2(
  deps: ReadGuestVoiceV2Dependencies,
): (input: ReadGuestVoiceV2Input) => Promise<GuestVoiceV2Response> {
  return (input) =>
    readGuestVoice(
      deps,
      input,
      {},
      { finish: (outcome) => pageOf(outcome, input.links, input.range), stop: stopped },
    )
}
export type ReadGuestVoiceV2 = ReturnType<typeof createReadGuestVoiceV2>
