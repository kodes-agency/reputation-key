import {
  AI_BACKLOG_CLAIM_LEASE_MILLIS,
  AI_BACKLOG_CLAIM_WINDOW_MILLIS,
  AI_BACKLOG_DRAIN_CONCURRENCY,
} from './contracts'
import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import type { LoggerPort } from '#/shared/domain/logger.port'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
  type AiAdmissionLane,
  type AiAdmissionScope,
} from '../domain/admission-lanes'
import type {
  AiReviewAnalysisBacklogEntry,
  AiReviewAnalysisBacklogPort,
} from './contracts'
import {
  AI_BACKFILL_OPERATION_HORIZON_MILLIS,
  type AnalyzeReviewEventInput,
  type AnalyzeReviewEventResult,
} from '../analysis/analyze-review-event.server'

/**
 * Free slots worth one claim. Slots are refilled in batches, one claim
 * statement per batch, never one per freed slot: about an eighth of the slots,
 * so on average only a few stand empty while a batch gathers.
 */
export const AI_BACKLOG_REFILL_BATCH = Math.max(
  1,
  Math.ceil(AI_BACKLOG_DRAIN_CONCURRENCY / 8),
)
/** Spacing after an unexpected failure, so a poisoned entry cannot spin. */
const FAILURE_RETRY_DELAY_MILLIS = 60_000
const DEFERRED_RETRY_DELAY_MILLIS = 30_000
/**
 * How long an entry held by a stop waits before it is asked about again:
 * refused by current policy, or met by a stopped AI execution control. Lifting
 * either stop resumes the analysis within a minute. The drain leaves the
 * refused Property, or with a stopped control all claiming, alone as long.
 */
export const HELD_RETRY_DELAY_MILLIS = 60_000
/** How often the drain tops up one Property's enrollment, at most. */
export const ENROLLMENT_TOP_UP_INTERVAL_MILLIS = 10_000

export type DrainReviewAnalysisBacklogResult = Readonly<{
  claimed: number
  completed: number
  rescheduled: number
  /** Entries returned to the queue because their lane was busy. */
  waitingForLane: number
  failed: number
  /**
   * Entries left queued because current policy refuses their Organization or
   * Property. Not attempted and not settled: they run once the stop is lifted.
   */
  denied: number
  /**
   * Entries left queued because an AI execution control (global, provider or
   * capability) does not accept work. Not attempted and not settled: they run
   * once the control is restored.
   */
  stopped: number
}>

/**
 * Current platform policy for one concrete Organization and Property: the kill
 * switch, a suspension, the allowlist (ADR 0032). Throws when policy cannot be
 * read, which fails the drain for a queue retry rather than skipping an entry.
 */
export type AuthorizeReviewAnalysisScope = (
  organizationId: OrganizationId,
  propertyId: PropertyId,
) => Promise<boolean>

export type DrainReviewAnalysisBacklogInput = Readonly<{
  /**
   * The recurring drain is tenant-cross, so the dispatch gate admitted its
   * firing without asking about any tenant. Each claimed entry is decided here,
   * for its own Organization and Property, before it is analysed.
   */
  authorizeScope: AuthorizeReviewAnalysisScope
  /** The job's deadline signal: once it aborts the drain claims nothing more. */
  signal?: AbortSignal
  /** True once the worker has begun shutting down: claim nothing more. */
  isClosing?: () => boolean
}>

export type RequestReviewAnalysisResult =
  | Readonly<{ status: 'completed' }>
  | Readonly<{ status: 'waiting'; retryAtEpochMillis: number }>
  | Readonly<{ status: 'not_pending' }>
  | Readonly<{ status: 'failed' }>

type PropertyScope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
}>

export type DrainReviewAnalysisBacklogDependencies = Readonly<{
  backlog: AiReviewAnalysisBacklogPort
  analyzeReviewEvent: (
    input: AnalyzeReviewEventInput,
  ) => Promise<AnalyzeReviewEventResult>
  nowEpochMillis: () => number
  /**
   * Records an entry whose attempt threw. Optional so existing constructions
   * keep working; without it the drain behaves exactly as before and says
   * nothing.
   */
  logger?: Pick<LoggerPort, 'warn'>
  /**
   * Advances the Property's first-enablement enrollment once some of its
   * analyses settle: it pins the Property's next history into the backlog and
   * records it caught up when its last review settles, rather than at the next
   * enrollment sweep. Optional; the sweep does it too.
   */
  advanceEnrollment?: (scope: PropertyScope) => Promise<unknown>
}>

type EntryOutcome =
  | Readonly<{ kind: 'completed' }>
  | Readonly<{ kind: 'rescheduled'; retryAtEpochMillis: number }>
  | Readonly<{ kind: 'busy'; retryAtEpochMillis: number; scope: AiAdmissionScope }>
  | Readonly<{ kind: 'stopped'; retryAtEpochMillis: number }>
  | Readonly<{ kind: 'failed' }>

type DrainCounts = {
  claimed: number
  completed: number
  rescheduled: number
  waitingForLane: number
  failed: number
  denied: number
  stopped: number
}

const NOTHING_DRAINED: DrainReviewAnalysisBacklogResult = Object.freeze({
  claimed: 0,
  completed: 0,
  rescheduled: 0,
  waitingForLane: 0,
  failed: 0,
  denied: 0,
  stopped: 0,
})

/** Keys whose wait has not ended yet, forgetting the ones that have. */
function stillWaiting<K>(waits: Map<K, number>, nowEpochMillis: number): K[] {
  for (const [key, until] of waits) {
    if (until <= nowEpochMillis) waits.delete(key)
  }
  return [...waits.keys()]
}

function waitUntil<K>(waits: Map<K, number>, key: K, untilEpochMillis: number): void {
  waits.set(key, Math.max(waits.get(key) ?? 0, untilEpochMillis))
}

/**
 * Drain Review Analysis waiting in the backlog (ADR 0058). A drain is a pump:
 * it keeps up to `AI_BACKLOG_DRAIN_CONCURRENCY` analyses in flight through the
 * ordinary analysis use case, refilling freed slots in batches from the
 * age-staged hand-out, for a claim window; then it claims nothing more and
 * lets the analyses in flight finish. One pump runs per process.
 *
 * A refusal never makes a tight loop. A busy lane leaves its scope alone until
 * the lane's retry time: the global lane pauses all claiming, an Organization
 * or a Property is left out of the hand-out. An entry current policy refuses is
 * returned untried and its Property left out for a minute; an entry that meets
 * a stopped AI execution control is returned untried and all claiming pauses
 * for a minute. These waits outlive one drain, so the next firing does not ask
 * again before they end. Any settled outcome removes the entry.
 */
export function createDrainReviewAnalysisBacklog(
  dependencies: DrainReviewAnalysisBacklogDependencies,
) {
  const now = () => dependencies.nowEpochMillis()

  /**
   * Scopes the drain is waiting on, kept for the life of the process: until
   * each time, the hand-out leaves them out.
   */
  const waits = {
    /** The global lane was busy: no claiming. */
    laneBusyUntil: 0,
    /** An AI execution control was stopped: no claiming. */
    stoppedUntil: 0,
    busyOrganizations: new Map<OrganizationId, number>(),
    busyProperties: new Map<PropertyId, number>(),
    refusedProperties: new Map<PropertyId, number>(),
  }
  /** Advances the hand-out's rotation from one claim to the next. */
  let turn = 0

  /**
   * Return an entry a stop holds to the queue, untried: no attempt counted,
   * nothing settled, and no horizon running while it waits. Answers when it is
   * asked about again.
   */
  async function hold(entry: AiReviewAnalysisBacklogEntry): Promise<number> {
    const heldAt = now()
    const retryAtEpochMillis = heldAt + HELD_RETRY_DELAY_MILLIS
    await dependencies.backlog.release({
      eventEnvelopeId: entry.eventEnvelopeId,
      organizationId: entry.organizationId,
      nextAttemptAtEpochMillis: retryAtEpochMillis,
      nowEpochMillis: heldAt,
    })
    return retryAtEpochMillis
  }

  async function run(
    entry: AiReviewAnalysisBacklogEntry,
    lane: AiAdmissionLane,
  ): Promise<EntryOutcome> {
    try {
      const result = await dependencies.analyzeReviewEvent({
        organizationId: entry.organizationId,
        propertyId: entry.propertyId,
        reviewId: entry.reviewId,
        sourceEpoch: entry.sourceEpoch,
        sourceRevision: entry.sourceRevision,
        analysisSequence: entry.analysisSequence,
        eventEnvelopeId: entry.eventEnvelopeId,
        disposition: 'pending',
        // The horizon starts when the drainer first takes the entry, not when
        // the review was imported: waiting in the queue is not a stuck attempt.
        eventRecordedAtEpochMillis: entry.firstStartedAtEpochMillis,
        operationHorizonMillis: AI_BACKFILL_OPERATION_HORIZON_MILLIS,
        execution: 'execute',
        lane,
        ...(lane === 'interactive'
          ? { admissionHeadroom: AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM }
          : {}),
      })
      if (result.status === 'stopped') {
        // An operator stopped the AI execution controls. The analysis claimed
        // and settled nothing, so the entry goes back as a policy refusal does.
        return { kind: 'stopped', retryAtEpochMillis: await hold(entry) }
      }
      const answeredAt = now()
      if (result.status === 'retry') {
        await dependencies.backlog.reschedule({
          eventEnvelopeId: entry.eventEnvelopeId,
          organizationId: entry.organizationId,
          nextAttemptAtEpochMillis: result.retryAtEpochMillis,
          nowEpochMillis: answeredAt,
        })
        return result.code === 'admission_busy'
          ? {
              kind: 'busy',
              retryAtEpochMillis: result.retryAtEpochMillis,
              // A refusal always names its scope; without one, wait on the
              // narrowest, which still cannot loop: it is left out until then.
              scope: result.admissionScope ?? 'property',
            }
          : { kind: 'rescheduled', retryAtEpochMillis: result.retryAtEpochMillis }
      }
      if (result.status === 'deferred') {
        const retryAtEpochMillis = answeredAt + DEFERRED_RETRY_DELAY_MILLIS
        await dependencies.backlog.reschedule({
          eventEnvelopeId: entry.eventEnvelopeId,
          organizationId: entry.organizationId,
          nextAttemptAtEpochMillis: retryAtEpochMillis,
          nowEpochMillis: answeredAt,
        })
        return { kind: 'rescheduled', retryAtEpochMillis }
      }
      await dependencies.backlog.complete({
        eventEnvelopeId: entry.eventEnvelopeId,
        organizationId: entry.organizationId,
      })
      return { kind: 'completed' }
    } catch (error) {
      // The entry comes back after the delay whatever went wrong, so this line
      // is the only place an operator can see which entry keeps failing
      // (`attempts` counts its reschedules) and why. Identifiers only (AI
      // invariant 12): the shared logger reduces an Error to its name and
      // code, and a thrown value that is not an Error is left out.
      dependencies.logger?.warn(
        {
          ...(error instanceof Error ? { err: error } : {}),
          eventEnvelopeId: entry.eventEnvelopeId,
          organizationId: entry.organizationId,
          propertyId: entry.propertyId,
          reviewId: entry.reviewId,
          attempts: entry.attempts,
          lane,
        },
        'AI review analysis backlog entry failed',
      )
      const failedAt = now()
      await dependencies.backlog
        .reschedule({
          eventEnvelopeId: entry.eventEnvelopeId,
          organizationId: entry.organizationId,
          nextAttemptAtEpochMillis: failedAt + FAILURE_RETRY_DELAY_MILLIS,
          nowEpochMillis: failedAt,
        })
        .catch(() => undefined)
      return { kind: 'failed' }
    }
  }

  /**
   * The enrollment top-up. A Property whose analyses settle has its
   * first-enablement enrollment advanced, which records it caught up and pins
   * its next pages of history into the backlog: at most once per
   * `ENROLLMENT_TOP_UP_INTERVAL_MILLIS` per Property, one Property at a time,
   * beside the analyses and never in the way of a refill. A Property that
   * settles again inside its interval waits for the interval's end. A failure
   * loses nothing: the enrollment sweep advances every Property too.
   * Identifiers only.
   */
  const topUp = {
    due: new Map<PropertyId, PropertyScope>(),
    lastAdvancedAt: new Map<PropertyId, number>(),
    running: null as Promise<void> | null,
  }

  function nextTopUp(): PropertyScope | undefined {
    const at = now()
    for (const [property, advancedAt] of topUp.lastAdvancedAt) {
      if (at - advancedAt >= ENROLLMENT_TOP_UP_INTERVAL_MILLIS) {
        topUp.lastAdvancedAt.delete(property)
      }
    }
    for (const scope of topUp.due.values()) {
      if (!topUp.lastAdvancedAt.has(scope.propertyId)) return scope
    }
    return undefined
  }

  async function runTopUps(advance: (scope: PropertyScope) => Promise<unknown>) {
    for (let scope = nextTopUp(); scope !== undefined; scope = nextTopUp()) {
      topUp.due.delete(scope.propertyId)
      topUp.lastAdvancedAt.set(scope.propertyId, now())
      try {
        await advance(scope)
      } catch (error) {
        dependencies.logger?.warn(
          {
            ...(error instanceof Error ? { err: error } : {}),
            organizationId: scope.organizationId,
            propertyId: scope.propertyId,
          },
          'AI review analysis enrollment advance failed',
        )
      }
    }
  }

  function kickTopUps(): void {
    const advance = dependencies.advanceEnrollment
    if (advance === undefined || topUp.running !== null) return
    if (nextTopUp() === undefined) return
    topUp.running = runTopUps(advance).finally(() => {
      topUp.running = null
    })
  }

  function topUpAfterSettling(scope: PropertyScope): void {
    if (dependencies.advanceEnrollment === undefined) return
    topUp.due.set(scope.propertyId, scope)
    kickTopUps()
  }

  /** Every top-up that is due now has run. */
  async function topUpsDone(): Promise<void> {
    kickTopUps()
    while (topUp.running !== null) {
      await topUp.running
      kickTopUps()
    }
  }

  /** Records a refusal or a stop as a wait on its scope. */
  function waitOn(entry: AiReviewAnalysisBacklogEntry, outcome: EntryOutcome): void {
    if (outcome.kind === 'stopped') {
      waits.stoppedUntil = Math.max(waits.stoppedUntil, outcome.retryAtEpochMillis)
      return
    }
    if (outcome.kind !== 'busy') return
    // A requested review waits in the interactive lane, which history does
    // not use: its refusal holds back only its own Property.
    const scope = entry.priority === 'interactive' ? 'property' : outcome.scope
    if (scope === 'global') {
      waits.laneBusyUntil = Math.max(waits.laneBusyUntil, outcome.retryAtEpochMillis)
    } else if (scope === 'organization') {
      waitUntil(waits.busyOrganizations, entry.organizationId, outcome.retryAtEpochMillis)
    } else {
      waitUntil(waits.busyProperties, entry.propertyId, outcome.retryAtEpochMillis)
    }
  }

  /**
   * When a scope this entry belongs to became busy after the entry was
   * claimed, the time to put it back for, without asking the lane again.
   */
  function busyUntil(entry: AiReviewAnalysisBacklogEntry): number | null {
    const at = now()
    const until = Math.max(
      waits.laneBusyUntil,
      waits.busyOrganizations.get(entry.organizationId) ?? 0,
      waits.busyProperties.get(entry.propertyId) ?? 0,
    )
    return until > at ? until : null
  }

  /** Whether all claiming waits: a busy global lane or a stopped control. */
  function claimingPaused(): boolean {
    const at = now()
    return waits.laneBusyUntil > at || waits.stoppedUntil > at
  }

  /**
   * One claimed entry, start to finish: current policy first, then a scope
   * that became busy meanwhile, then the analysis. Throws only when policy
   * cannot be read.
   */
  async function work(
    entry: AiReviewAnalysisBacklogEntry,
    input: DrainReviewAnalysisBacklogInput,
    counts: DrainCounts,
  ): Promise<void> {
    // Asked outside `run`, so a policy that cannot be read fails the drain
    // instead of being recorded as this entry's failed attempt. The entry then
    // stays claimed until its lease lapses.
    if (!(await input.authorizeScope(entry.organizationId, entry.propertyId))) {
      // The analysis use case checks the merchant's consent and the AI
      // controls, not platform policy: with those open it would make the
      // provider call. So a refused entry never reaches it: it goes back
      // untried and is analysed once the stop is lifted. Its Property is left
      // out until then.
      counts.denied += 1
      waitUntil(waits.refusedProperties, entry.propertyId, await hold(entry))
      return
    }
    if (waits.stoppedUntil > now()) {
      // A control was found stopped after this entry was claimed.
      counts.stopped += 1
      await hold(entry)
      return
    }
    const parkedUntil = busyUntil(entry)
    if (parkedUntil !== null) {
      // Its lane became full after the claim: put it back for the lane's
      // retry time instead of asking again.
      counts.waitingForLane += 1
      await dependencies.backlog.reschedule({
        eventEnvelopeId: entry.eventEnvelopeId,
        organizationId: entry.organizationId,
        nextAttemptAtEpochMillis: parkedUntil,
        nowEpochMillis: now(),
      })
      return
    }
    const outcome = await run(entry, entry.priority)
    waitOn(entry, outcome)
    if (outcome.kind === 'completed') {
      counts.completed += 1
      topUpAfterSettling({
        organizationId: entry.organizationId,
        propertyId: entry.propertyId,
      })
    } else if (outcome.kind === 'rescheduled') {
      counts.rescheduled += 1
    } else if (outcome.kind === 'failed') {
      counts.failed += 1
    } else if (outcome.kind === 'stopped') {
      counts.stopped += 1
    } else {
      counts.waitingForLane += 1
    }
  }

  /**
   * The pump. `inFlight` holds the claimed entries being worked; each that
   * finishes frees its slot and wakes the loop, which claims again once a
   * batch of slots is free. After a claim that came back short (the ready
   * work the hand-out may give is running low) it waits for a further batch to
   * finish before asking again, so a thin backlog is not asked once per slot.
   * The loop ends when claiming has stopped, or a claim finds nothing, and
   * nothing is in flight.
   */
  async function pump(input: DrainReviewAnalysisBacklogInput): Promise<DrainCounts> {
    const counts: DrainCounts = { ...NOTHING_DRAINED }
    const startedAt = now()
    const claimingEndsAt = startedAt + AI_BACKLOG_CLAIM_WINDOW_MILLIS
    await dependencies.backlog.requeueExpiredClaims({ nowEpochMillis: startedAt })
    kickTopUps()

    const inFlight = new Set<string>()
    const state = {
      failure: null as Readonly<{ error: unknown }> | null,
      cameBackShort: false,
      finishedSinceClaim: 0,
      wake: () => {},
    }
    const claimingOpen = () =>
      state.failure === null &&
      input.signal?.aborted !== true &&
      input.isClosing?.() !== true &&
      now() < claimingEndsAt &&
      !claimingPaused()
    const wantsClaim = () => {
      const free = AI_BACKLOG_DRAIN_CONCURRENCY - inFlight.size
      if (free <= 0 || !claimingOpen()) return false
      if (inFlight.size === 0) return true
      return (
        free >= AI_BACKLOG_REFILL_BATCH &&
        (!state.cameBackShort || state.finishedSinceClaim >= AI_BACKLOG_REFILL_BATCH)
      )
    }
    const start = (entry: AiReviewAnalysisBacklogEntry) => {
      inFlight.add(entry.eventEnvelopeId)
      void work(entry, input, counts)
        .catch((error: unknown) => {
          state.failure ??= { error }
        })
        .finally(() => {
          inFlight.delete(entry.eventEnvelopeId)
          state.finishedSinceClaim += 1
          state.wake()
        })
    }

    for (;;) {
      if (wantsClaim()) {
        const free = AI_BACKLOG_DRAIN_CONCURRENCY - inFlight.size
        const claimedAt = now()
        let entries: ReadonlyArray<AiReviewAnalysisBacklogEntry> = []
        try {
          entries = await dependencies.backlog.claimReady({
            nowEpochMillis: claimedAt,
            leaseMillis: AI_BACKLOG_CLAIM_LEASE_MILLIS,
            perProperty: AI_ADMISSION_IN_FLIGHT.property.background,
            limit: free,
            // Scopes waiting for a retry time. An Organization or Property
            // past its in-flight cap is the lane's to refuse, which then
            // leaves it out here until its retry time.
            excludedOrganizationIds: stillWaiting(waits.busyOrganizations, claimedAt),
            excludedPropertyIds: [
              ...stillWaiting(waits.busyProperties, claimedAt),
              ...stillWaiting(waits.refusedProperties, claimedAt),
            ],
            turn,
          })
        } catch (error) {
          state.failure ??= { error }
        }
        turn += 1
        counts.claimed += entries.length
        state.cameBackShort = entries.length < free
        state.finishedSinceClaim = 0
        for (const entry of entries) start(entry)
        if (entries.length === 0 && inFlight.size === 0) break
        continue
      }
      if (inFlight.size === 0) break
      await new Promise<void>((resolve) => {
        state.wake = resolve
      })
    }
    await topUpsDone()
    if (state.failure !== null) throw state.failure.error
    return counts
  }

  // One pump per process at a time: a firing that lands while an earlier
  // drain is still pumping leaves the backlog to it.
  let draining = false

  return Object.freeze({
    async drain(
      input: DrainReviewAnalysisBacklogInput,
    ): Promise<DrainReviewAnalysisBacklogResult> {
      if (draining) return NOTHING_DRAINED
      draining = true
      try {
        if (claimingPaused()) return NOTHING_DRAINED
        return await pump(input)
      } finally {
        draining = false
      }
    },

    /**
     * Analyse one waiting review now, ahead of the queue, on the interactive
     * lane with headroom left for reply drafts. A busy lane leaves the entry
     * queued with interactive priority, so the next drain takes it first, and
     * a stopped AI execution control leaves it queued untried. Its job is
     * Property-scoped, so the dispatch gate has already decided policy for
     * this Organization and Property.
     */
    async drainReview(
      input: Readonly<{
        organizationId: OrganizationId
        propertyId: PropertyId
        reviewId: ReviewId
      }>,
    ): Promise<RequestReviewAnalysisResult> {
      const entry = await dependencies.backlog.claimForReview({
        ...input,
        nowEpochMillis: dependencies.nowEpochMillis(),
        leaseMillis: AI_BACKLOG_CLAIM_LEASE_MILLIS,
      })
      if (entry === null) return { status: 'not_pending' }
      const outcome = await run(entry, 'interactive')
      if (outcome.kind === 'completed') {
        topUpAfterSettling({
          organizationId: entry.organizationId,
          propertyId: entry.propertyId,
        })
        await topUpsDone()
        return { status: 'completed' }
      }
      if (outcome.kind === 'failed') return { status: 'failed' }
      return { status: 'waiting', retryAtEpochMillis: outcome.retryAtEpochMillis }
    },
  })
}

export type DrainReviewAnalysisBacklog = ReturnType<
  typeof createDrainReviewAnalysisBacklog
>
