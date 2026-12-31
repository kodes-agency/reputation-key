// Admission and the shared periods of one interactive Guest voice read: the page and its
// details. The Monday email keeps its own path in plan-summary.server.ts, with its own
// early checks; nothing here reads whether any v3 analysis exists or how many settled.
//
// The order is the contract. The reader's grant on the Property is checked before any AI
// state is read; then the merchant's authorization, notice and provider; then Review's
// population, before anything of the analysis, because the population alone proves what a
// period holds even while the analysis is still starting. The analysis facts are read under
// the aggregate's short shared lock, which says whether the authority still stood. The
// caller then draws its answer and looks up its links, after that lock is released. Last,
// before anything leaves, the whole admission is asked again: a reader who lost the grant
// gets a refusal, never a count, even for an empty period, and an answer read under an
// authority that has since moved is read once more from the start, never spliced. A
// caller whose links found the population moved asks for that same one fresh read.
import type { AiReviewSourcePort } from '#/contexts/reputation/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { LoggerPort } from '#/shared/domain/logger.port'
import {
  getAiRuntimeCapability,
  isAiRuntimeNoticeInForce,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import type { ExampleSource } from '../application/read-models/guest-voice-v2-evidence'
import type { PropertyProcessingProfilePort } from '../analysis/property-processing-profile.port.server'
import type { AiAuthorizationPort } from '../consent/ai-authorization.port.server'
import {
  requireAiPropertyReadAccess,
  type AiPropertyAccess,
} from '../consent/ai-property-read-access.server'
import { resolveAiReadGate, type AiReadGate } from '../consent/ai-read-gate.server'
import type { GuestVoiceDates } from '../domain/guest-voice-coverage'
import type {
  AiGuestVoiceFactsPort,
  GuestVoiceFactsScope,
} from './ai-guest-voice-facts.port.server'
import type { AiPropertyCalendarPort } from './ai-property-calendar.port.server'
import type { GuestVoiceInboxSearch, GuestVoiceReadFailure } from './contracts'
import {
  GUEST_VOICE_RANGES,
  selectInteractivePopulation,
  windowStart,
  type PopulationRange,
  type SelectedPopulation,
} from './guest-voice-v2-population.server'
import type { ExampleReaders } from './guest-voice-v2-resolve.server'
import { guestVoiceScopes } from './guest-voice-v2-scopes.server'
import {
  buildCountsOnlyGuestVoicePeriod,
  buildInteractiveGuestVoicePeriod,
  interactiveFactsRequest,
  interactiveWindows,
  type GuestVoiceInteractivePeriod,
  type InteractivePeriodFacts,
  type InteractiveWindows,
} from './period.server'

export type GuestVoiceReadDependencies = Readonly<{
  propertyAccess: AiPropertyAccess
  authorization: AiAuthorizationPort
  processingProfiles: PropertyProcessingProfilePort
  calendar: AiPropertyCalendarPort
  /** Interactive reads use only the locked interactive read, never the weekly ones. */
  facts: Pick<AiGuestVoiceFactsPort, 'readInteractiveFacts'>
  reviewSources: Pick<AiReviewSourcePort, 'readTrendPopulation'>
  nowEpochMillis: () => number
  /** Where a failed facts check is reported, with identifiers only. */
  logger: Pick<LoggerPort, 'warn'>
}>

export type GuestVoiceReadInput = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  /** The reader, authorised for the Property before anything is read. */
  actor: AuthContext
  range: PopulationRange
  dates?: GuestVoiceDates
}>

/**
 * The reader's Inbox side, bound by the delivery layer to the authenticated reader and
 * the Property: the current search decision (`inbox.read` and `review.read` here), and the
 * two lookups that turn counted reviews into the items this reader may open.
 */
export type GuestVoiceLinkAccess = Readonly<{
  inboxSearch: () => Promise<GuestVoiceInboxSearch>
  readers: ExampleReaders
  /** Available to the automatic page read. Closed items remain historical evidence. */
  openItemIds?: ExampleReaders['inboxItemIds']
}>

export type GuestVoiceReadOptions = Readonly<{
  /** An issue detail also reads its monthly history. */
  withHistory?: boolean
  /**
   * A detail's check of the selected dates, before any analysis is read: a selection on
   * other dates asks for a refresh, never for a detail of a period nobody is looking at.
   */
  acceptsSelection?: (selected: GuestVoiceDates) => boolean
  /**
   * What a failed facts check becomes. The page keeps its proved counts (`counts_only`,
   * the default); a detail has nothing to prove without the facts and fails (`throw`).
   */
  factsFailure?: 'counts_only' | 'throw'
}>

/** What the analysis side of a loaded read could prove. */
export type GuestVoiceFactsState =
  /** Read under the lock; the coverage says how far it goes. */
  | 'readable'
  /** Authorised, but the Review sequence head or this profile's aggregate is missing. */
  | 'starting'
  /** The facts check failed: proved counts only. */
  | 'unreadable'

export type GuestVoiceReadContext = Readonly<{
  status: 'loaded'
  today: string
  facts: GuestVoiceFactsState
  /** Where the population was read: what the text-free source check asks again. */
  source: ExampleSource
  population: SelectedPopulation
  period: GuestVoiceInteractivePeriod
}>

/** Every way a read past its admission can go; only `loaded` carries data. */
export type GuestVoiceReadOutcome =
  | GuestVoiceReadContext
  | Readonly<{ status: 'refresh_required' | 'unknown_total' }>
  | Readonly<{
      status: 'failed'
      reason: Exclude<GuestVoiceReadFailure, 'scope_changed'>
    }>

/** The answers the final gate gives instead of the caller's. */
export type GuestVoiceReadStop =
  | Readonly<{ status: 'disabled' }>
  | Readonly<{ status: 'failed'; reason: 'scope_changed' }>

/**
 * What the caller made of an outcome: its answer, or a request for one fresh read of the
 * membership because a link found a counted source that is no longer the one read (edited,
 * moved or expired). The request shares the read's two attempts; never for a refusal.
 */
export type GuestVoiceFinish<T> =
  | Readonly<{ status: 'answered'; answer: T }>
  | Readonly<{ status: 'reread' }>

export function guestVoiceAnswer<T>(answer: T): GuestVoiceFinish<T> {
  return { status: 'answered', answer }
}

export const GUEST_VOICE_REREAD: Readonly<{ status: 'reread' }> = Object.freeze({
  status: 'reread',
})

export type GuestVoiceReadSteps<T> = Readonly<{
  /**
   * The caller's answer to an outcome, links included. It runs after the facts lock is
   * released and before the final gate, so nothing it reads leaves unless the gate holds.
   */
  finish: (outcome: GuestVoiceReadOutcome) => Promise<GuestVoiceFinish<T>>
  /** The caller's answer when AI is off or the authority would not hold still. */
  stop: (stop: GuestVoiceReadStop) => T
}>

type EnabledGate = Extract<AiReadGate, { status: 'enabled' }>
type Admission =
  | Readonly<{ status: 'admitted'; gate: EnabledGate }>
  | Readonly<{ status: 'disabled' }>
type FinalCheck =
  | Readonly<{ status: 'released' }>
  | Readonly<{ status: 'disabled' }>
  /** Another authority stands now: the next attempt reads under it. */
  | Readonly<{ status: 'moved'; gate: EnabledGate }>
type Attempt<T> = GuestVoiceFinish<T> | Readonly<{ status: 'denied' }>
type LockedFacts =
  | Readonly<{ status: 'denied' }>
  | Readonly<{
      status: 'loaded'
      state: GuestVoiceFactsState
      facts: InteractivePeriodFacts
    }>

/**
 * A read whose authority or membership moves is read once more; a second move is a
 * refusal to guess.
 */
const READ_ATTEMPTS = 2

/** The AI side of the admission: enabled, under the served notice and provider. */
async function currentGate(
  deps: GuestVoiceReadDependencies,
  input: GuestVoiceReadInput,
): Promise<Admission> {
  const gate = await resolveAiReadGate(deps, input, 'review_analysis')
  if (gate.status !== 'enabled') return { status: 'disabled' }
  const capability = getAiRuntimeCapability('review_analysis')
  const usable =
    isAiRuntimeNoticeInForce(capability, gate.authorization) &&
    gate.authorization.providerDeploymentProfileVersion ===
      capability.providerDeploymentProfileVersion
  return usable ? { status: 'admitted', gate } : { status: 'disabled' }
}

/**
 * Identity's grants as the admission asks for them. Only an Organization-wide question may
 * be answered "every Property": an assigned-set question answered without a set grants
 * nothing, so a lookup that comes back empty-handed never reads as permission.
 */
function assignedGrants(lookup: AiPropertyAccess): AiPropertyAccess {
  return async (organizationId, userId, orgWide) => {
    const granted = await lookup(organizationId, userId, orgWide)
    return granted === null && !orgWide ? [] : granted
  }
}

/** Throws `forbidden` for a reader without the grant, before any AI state is read. */
async function requireReader(
  deps: GuestVoiceReadDependencies,
  input: GuestVoiceReadInput,
): Promise<void> {
  await requireAiPropertyReadAccess(
    assignedGrants(deps.propertyAccess),
    input.actor,
    'dashboard.read',
    input,
  )
}

/**
 * Whether two admissions stand under the same authority: the same consent lineage,
 * notice, provider, source and analysis epochs, and the same profile and calendar.
 */
function sameAuthority(left: EnabledGate, right: EnabledGate): boolean {
  const a = left.authorization
  const b = right.authorization
  return (
    a.organizationId === b.organizationId &&
    a.propertyId === b.propertyId &&
    a.authorizationLineageId === b.authorizationLineageId &&
    a.authorizedSourceEpoch === b.authorizedSourceEpoch &&
    a.capabilityEpochs.review_analysis.epoch ===
      b.capabilityEpochs.review_analysis.epoch &&
    a.noticeVersion === b.noticeVersion &&
    a.noticeDigest === b.noticeDigest &&
    a.providerDeploymentProfileVersion === b.providerDeploymentProfileVersion &&
    left.profile.profileVersion === right.profile.profileVersion &&
    left.profile.sourceEpoch === right.profile.sourceEpoch &&
    left.profile.timezone === right.profile.timezone
  )
}

/**
 * The final gate, asked on every way out of an admitted read: the reader still holds the
 * grant (a refusal throws), AI is still on, and the read's authority still stands.
 */
async function finalCheck(
  deps: GuestVoiceReadDependencies,
  input: GuestVoiceReadInput,
  gate: EnabledGate,
): Promise<FinalCheck> {
  await requireReader(deps, input)
  const now = await currentGate(deps, input)
  if (now.status === 'disabled') return now
  return sameAuthority(gate, now.gate)
    ? { status: 'released' }
    : { status: 'moved', gate: now.gate }
}

/**
 * The analysis under the aggregate's lock. A missing Review head or aggregate is a read
 * still starting; a failed read is a gap in the breakdown, reported, never a zero.
 */
async function readLockedFacts(
  deps: GuestVoiceReadDependencies,
  scope: GuestVoiceFactsScope,
  population: SelectedPopulation,
  windows: InteractiveWindows,
  failure: 'counts_only' | 'throw',
): Promise<LockedFacts> {
  const request = interactiveFactsRequest(population, windows)
  try {
    const read = await deps.facts.readInteractiveFacts(
      scope,
      request.period,
      request.candidates,
    )
    switch (read.status) {
      case 'denied':
        return read
      case 'missing_review_head':
      case 'missing_aggregate':
        return {
          status: 'loaded',
          state: 'starting',
          facts: { status: 'unreadable', reason: 'starting' },
        }
      case 'readable':
        return { status: 'loaded', state: 'readable', facts: read }
    }
  } catch (error) {
    // A caller's own mistake (a malformed request) is a bug, never a gap in the figures.
    if (failure === 'throw' || error instanceof TypeError) throw error
    // No tenant identifier in a log field: the request id ties it to its read.
    deps.logger.warn(
      error instanceof Error ? { err: error } : {},
      'Guest voice facts check failed; serving proved counts only',
    )
    return {
      status: 'loaded',
      state: 'unreadable',
      facts: { status: 'unreadable', reason: 'check_failed' },
    }
  }
}

/** An Overview link has the exact length of its explicit window and cannot end in the future. */
function validSelection({ dates, range }: GuestVoiceReadInput, today: string) {
  if (!dates) return true
  if (range === 'auto' || dates.endLocalDate > today) return false
  try {
    return windowStart(dates.endLocalDate, range) === dates.startLocalDate
  } catch {
    return false
  }
}

/** One read under one admitted authority, up to the caller's answer. */
async function attemptRead<T>(
  deps: GuestVoiceReadDependencies,
  input: GuestVoiceReadInput,
  options: GuestVoiceReadOptions,
  gate: EnabledGate,
  finish: GuestVoiceReadSteps<T>['finish'],
): Promise<Attempt<T>> {
  const today = await deps.calendar.resolveLocalDate({
    reviewedAtEpochMillis: deps.nowEpochMillis(),
    timezone: gate.profile.timezone,
  })
  if (today === null || !validSelection(input, today)) {
    return finish({ status: 'failed', reason: 'calendar' })
  }
  const scopes = guestVoiceScopes(input, gate, input.dates?.endLocalDate ?? today)
  // The population first: it proves what the period holds before any analysis exists.
  const population = await selectInteractivePopulation(
    deps.reviewSources,
    scopes.population,
    input.range,
  )
  if (population.status === 'unavailable')
    return finish(
      population.reason === 'too_many_reviews'
        ? { status: 'unknown_total' }
        : { status: 'failed', reason: 'source' },
    )
  if (
    options.acceptsSelection !== undefined &&
    !options.acceptsSelection(population.selected)
  )
    return finish({ status: 'refresh_required' })
  const windows = interactiveWindows(population, { withHistory: options.withHistory })
  const locked = await readLockedFacts(
    deps,
    scopes.facts,
    population,
    windows,
    options.factsFailure ?? 'counts_only',
  )
  // The lock saw the authority gone or moved: nothing of this read is counted.
  if (locked.status === 'denied') return locked
  const period =
    locked.facts.status === 'readable'
      ? buildInteractiveGuestVoicePeriod({
          propertyId: input.propertyId,
          population,
          windows,
          facts: locked.facts,
        })
      : buildCountsOnlyGuestVoicePeriod({
          propertyId: input.propertyId,
          population,
          windows,
          reason: locked.facts.reason,
        })
  return finish({
    status: 'loaded',
    today,
    facts: locked.state,
    source: {
      sourceEpoch: scopes.population.sourceEpoch,
      timezone: scopes.population.timezone,
    },
    population,
    period,
  })
}

/**
 * One interactive read from admission to release. An initial refusal throws before
 * anything else is read; AI switched off answers `disabled`. Every answer the caller
 * draws, counts-only and empty ones included, leaves only through the final gate. An
 * authority that moves, a lock that refused under an unchanged gate, or a membership the
 * caller's links found moved is read once more from the start, under the authority that
 * stands now; a second time is `scope_changed`, which carries nothing of either read.
 */
export async function readGuestVoice<T>(
  deps: GuestVoiceReadDependencies,
  input: GuestVoiceReadInput,
  options: GuestVoiceReadOptions,
  steps: GuestVoiceReadSteps<T>,
): Promise<T> {
  await requireReader(deps, input)
  if (!GUEST_VOICE_RANGES.includes(input.range))
    throw new TypeError('Invalid Guest voice range')
  let admission = await currentGate(deps, input)
  for (let attempt = 1; ; attempt += 1) {
    if (admission.status === 'disabled') return steps.stop(admission)
    const result = await attemptRead(deps, input, options, admission.gate, steps.finish)
    const check = await finalCheck(deps, input, admission.gate)
    if (check.status === 'disabled') return steps.stop(check)
    if (check.status === 'released' && result.status === 'answered') return result.answer
    if (attempt >= READ_ATTEMPTS)
      return steps.stop({ status: 'failed', reason: 'scope_changed' })
    if (check.status === 'moved') admission = { status: 'admitted', gate: check.gate }
  }
}
