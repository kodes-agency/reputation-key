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
import type { AdvanceReviewAnalysisEnrollmentStop } from './advance-enrollments.server'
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
const ADMISSION_UNAVAILABLE_CODE = 'admission_unavailable'
const LANGUAGE_RUNTIME_UNAVAILABLE_CODE = 'language_runtime_unavailable'
const PROPERTY_PROFILE_CODE_PREFIX = 'property_profile_'
/** Thrown entries logged one by one in a pump; the rest are counted in one summary. */
const FAILURE_LOG_LIMIT_PER_PUMP = 5
const DEFERRED_RETRY_DELAY_MILLIS = 30_000
/**
 * How long an entry held by a stop waits before it is asked about again:
 * refused by current policy, or met by a stopped AI execution control. Lifting
 * either stop resumes the analysis within a minute. The drain leaves the
 * refused Property, or with a stopped control all claiming, alone as long.
 */
export const HELD_RETRY_DELAY_MILLIS = 60_000
/**
 * Longest the pump sleeps at once while it waits, with nothing in flight, for
 * a busy scope's retry time, so it sees a deadline or a shutdown within it.
 * It is also how long after a claim that came back short the pump asks again
 * whatever has finished meanwhile: work made ready anywhere is handed out
 * within one slice, never held until a slow call settles.
 */
export const IDLE_CHECK_MILLIS = 1_000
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
   * enrollment sweep. Optional; the sweep does it too. The pump hands it its
   * own stop, so a top-up in progress starts no further page once the job is
   * aborted or the worker closes.
   */
  advanceEnrollment?: (
    scope: PropertyScope,
    stop?: AdvanceReviewAnalysisEnrollmentStop,
  ) => Promise<unknown>
  /** Waits `millis` of real time. Optional; tests pass one that moves their clock. */
  sleep?: (millis: number) => Promise<void>
}>

type EntryOutcome =
  | Readonly<{ kind: 'completed' }>
  | Readonly<{ kind: 'rescheduled'; retryAtEpochMillis: number; code?: string }>
  | Readonly<{ kind: 'busy'; retryAtEpochMillis: number; scope: AiAdmissionScope }>
  | Readonly<{ kind: 'stopped'; retryAtEpochMillis: number }>
  | Readonly<{ kind: 'failed' }>

/**
 * The thrown attempts of one pump. `record` says whether this one is logged on
 * its own (the first few); the rest are counted by error name and `summarize`
 * writes them as one line at the end of the pump. Names only, never messages.
 */
type FailureLog = Readonly<{
  record: (error: unknown) => boolean
  summarize: (logger: Pick<LoggerPort, 'warn'> | undefined) => void
}>

function createFailureLog(): FailureLog {
  let total = 0
  let logged = 0
  const errorNames = new Set<string>()
  return {
    record(error) {
      total += 1
      errorNames.add(error instanceof Error ? error.name : 'non-Error')
      if (logged >= FAILURE_LOG_LIMIT_PER_PUMP) return false
      logged += 1
      return true
    },
    summarize(logger) {
      if (total <= logged) return
      logger?.warn(
        { failed: total, logged, omitted: total - logged, errorNames: [...errorNames] },
        'AI review analysis backlog entries failed',
      )
    },
  }
}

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

/** The earliest wait still running at `nowEpochMillis`, or null. */
function earliestWaitEnd(
  waits: ReadonlyArray<ReadonlyMap<unknown, number>>,
  nowEpochMillis: number,
): number | null {
  const ends = waits.flatMap((wait) =>
    [...wait.values()].filter((until) => until > nowEpochMillis),
  )
  return ends.length === 0 ? null : Math.min(...ends)
}

/** Moves a key's count by `delta`, forgetting it at zero. */
function addTo<K>(counts: Map<K, number>, key: K, delta: number): void {
  const next = (counts.get(key) ?? 0) + delta
  if (next === 0) counts.delete(key)
  else counts.set(key, next)
}

function sumOf(counts: ReadonlyMap<unknown, number>): number {
  let total = 0
  for (const count of counts.values()) total += count
  return total
}

/** The room each key has left under `cap`, given what it holds. */
function roomUnder<K>(held: ReadonlyMap<K, number>, cap: number): Map<K, number> {
  return new Map([...held].map(([key, count]) => [key, Math.max(0, cap - count)]))
}

/** Entries in flight per Organization and per Property, in each lane. */
type HeldInFlight = Readonly<
  Record<
    AiAdmissionLane,
    Readonly<{
      organizations: Map<OrganizationId, number>
      properties: Map<PropertyId, number>
    }>
  >
>

/** The stops a pump hands its top-ups. Undefined when the pump has neither. */
function topUpStop(
  input: DrainReviewAnalysisBacklogInput,
): AdvanceReviewAnalysisEnrollmentStop | undefined {
  if (input.signal === undefined && input.isClosing === undefined) return undefined
  return {
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(input.isClosing === undefined ? {} : { isClosing: input.isClosing }),
  }
}

/**
 * Drain Review Analysis waiting in the backlog (ADR 0058). A drain is a pump:
 * it keeps up to `AI_BACKLOG_DRAIN_CONCURRENCY` analyses in flight through the
 * ordinary analysis use case, and never more for one Organization or Property
 * than the lane's in-flight cap for it, refilling freed slots in batches from
 * the age-staged hand-out, for a claim window; then it claims nothing more and
 * lets the analyses in flight finish. One pump runs per process.
 *
 * A refusal never makes a tight loop. A busy lane leaves its scope alone until
 * the lane's retry time: the global background lane pauses all history (a
 * requested review is still claimed), an Organization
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
  const sleep =
    dependencies.sleep ??
    ((millis: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, millis).unref()
      }))

  /**
   * Scopes the drain is waiting on, kept for the life of the process: until
   * each time, the hand-out leaves them out.
   */
  const waits = {
    /** The global background lane was busy: no background claiming. */
    laneBusyUntil: 0,
    /** An AI execution control was stopped: no claiming. */
    stoppedUntil: 0,
    /** Background-lane refusals: they hold back history, never a requested review. */
    busyOrganizations: new Map<OrganizationId, number>(),
    busyProperties: new Map<PropertyId, number>(),
    /**
     * A requested review's own lane was busy at its Property: holds back its
     * requested reviews only, never its history.
     */
    busyInteractiveProperties: new Map<PropertyId, number>(),
    refusedProperties: new Map<PropertyId, number>(),
  }
  /** Advances the hand-out's rotation of Organizations from one claim to the next. */
  let turn = 0
  /**
   * Where each Organization's rotation through its Properties stands, one per
   * lane, moved on by the entries of that lane the Organization was handed, so
   * each of its Properties comes first in turn however often the Organization
   * is served.
   */
  const propertyCursors = {
    background: new Map<OrganizationId, number>(),
    interactive: new Map<OrganizationId, number>(),
  }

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
    failures?: FailureLog,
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
          : {
              kind: 'rescheduled',
              retryAtEpochMillis: result.retryAtEpochMillis,
              code: result.code,
            }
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
      // code, and a thrown value that is not an Error is left out. A failure
      // that hits every entry would log hundreds of lines a second, so a pump
      // logs the first few and counts the rest for its one summary line.
      if (failures === undefined || failures.record(error)) {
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
      }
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
   * settles again inside its interval waits for the interval's end. Only the
   * pump runs it, and only while it claims: once the job is aborted, the
   * worker closes or the claim window ends, no further advance starts, and
   * the Properties still due wait for the next pump. A failure loses nothing:
   * the enrollment sweep advances every Property too. Identifiers only.
   */
  const topUp = {
    due: new Map<PropertyId, PropertyScope>(),
    lastAdvancedAt: new Map<PropertyId, number>(),
    running: null as Promise<void> | null,
    /**
     * Whether the chain may start another advance: only while the pump that
     * owns it is claiming. Due Properties left then wait for the next pump.
     */
    mayStart: (): boolean => false,
    /**
     * The pump's stop, handed to each advance so it ends between pages when the
     * job aborts or the worker closes. Undefined when the pump has neither.
     */
    stop: undefined as AdvanceReviewAnalysisEnrollmentStop | undefined,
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

  /** Advance one Property's enrollment; a failure is logged, never thrown. */
  async function advanceEnrollment(
    scope: PropertyScope,
    stop?: AdvanceReviewAnalysisEnrollmentStop,
  ): Promise<void> {
    try {
      await (stop === undefined
        ? dependencies.advanceEnrollment?.(scope)
        : dependencies.advanceEnrollment?.(scope, stop))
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

  async function runTopUps(): Promise<void> {
    for (
      let scope = topUp.mayStart() ? nextTopUp() : undefined;
      scope !== undefined;
      scope = topUp.mayStart() ? nextTopUp() : undefined
    ) {
      topUp.due.delete(scope.propertyId)
      topUp.lastAdvancedAt.set(scope.propertyId, now())
      await advanceEnrollment(scope, topUp.stop)
    }
  }

  function kickTopUps(): void {
    if (dependencies.advanceEnrollment === undefined || topUp.running !== null) return
    if (!topUp.mayStart() || nextTopUp() === undefined) return
    topUp.running = runTopUps().finally(() => {
      topUp.running = null
    })
  }

  function topUpAfterSettling(scope: PropertyScope): void {
    if (dependencies.advanceEnrollment === undefined) return
    topUp.due.set(scope.propertyId, scope)
    kickTopUps()
  }

  /**
   * A retry before any provider attempt that is not a lane refusal leaves
   * nothing in the lane's own accounting, so it would be asked again as fast
   * as slots free. Two causes repeat for every entry they touch: the lane's
   * store is unavailable, or the process's language runtime does not match the
   * pinned catalogue (every review in this process meets it too); all
   * background work waits then, as for a busy global lane. The third is a
   * Property's profile that is not readable yet (that Property waits). Any other retry keeps its entry's own retry time and no wait.
   */
  function waitOnRetryCause(
    entry: AiReviewAnalysisBacklogEntry,
    code: string | undefined,
    retryAtEpochMillis: number,
  ): void {
    const isProfileCause = code?.startsWith(PROPERTY_PROFILE_CODE_PREFIX) === true
    const isProcessCause =
      code === ADMISSION_UNAVAILABLE_CODE || code === LANGUAGE_RUNTIME_UNAVAILABLE_CODE
    if (!isProcessCause && !isProfileCause) return
    if (entry.priority === 'interactive') {
      waitUntil(waits.busyInteractiveProperties, entry.propertyId, retryAtEpochMillis)
    } else if (isProfileCause) {
      waitUntil(waits.busyProperties, entry.propertyId, retryAtEpochMillis)
    } else {
      waits.laneBusyUntil = Math.max(waits.laneBusyUntil, retryAtEpochMillis)
    }
  }

  /** Records a refusal or a stop as a wait on its scope. */
  function waitOn(entry: AiReviewAnalysisBacklogEntry, outcome: EntryOutcome): void {
    if (outcome.kind === 'stopped') {
      waits.stoppedUntil = Math.max(waits.stoppedUntil, outcome.retryAtEpochMillis)
      return
    }
    if (outcome.kind === 'rescheduled') {
      waitOnRetryCause(entry, outcome.code, outcome.retryAtEpochMillis)
      return
    }
    if (outcome.kind !== 'busy') return
    // A requested review waits in the interactive lane, which history does
    // not use: its refusal holds back only its own Property's requested
    // reviews, and no background wait is made of it.
    if (entry.priority === 'interactive') {
      waitUntil(
        waits.busyInteractiveProperties,
        entry.propertyId,
        outcome.retryAtEpochMillis,
      )
      return
    }
    const scope = outcome.scope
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
   * claimed, the time to put it back for, without asking the lane again. A
   * requested review answers only to its own lane's wait; history to the
   * background lane's.
   */
  function busyUntil(entry: AiReviewAnalysisBacklogEntry): number | null {
    const at = now()
    const until =
      entry.priority === 'interactive'
        ? (waits.busyInteractiveProperties.get(entry.propertyId) ?? 0)
        : Math.max(
            waits.laneBusyUntil,
            waits.busyOrganizations.get(entry.organizationId) ?? 0,
            waits.busyProperties.get(entry.propertyId) ?? 0,
          )
    return until > at ? until : null
  }

  /** Whether all claiming waits: a stopped AI execution control. */
  function claimingPaused(): boolean {
    return waits.stoppedUntil > now()
  }

  /**
   * Whether history waits: the global background lane is busy. Requested
   * reviews are still claimed, for their own lane has room of its own.
   */
  function backgroundPaused(): boolean {
    return waits.laneBusyUntil > now()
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
    failures: FailureLog,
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
    const outcome = await run(entry, entry.priority, failures)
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
   * What one claim asks the hand-out for: at most `free` entries, each lane
   * held to its in-flight caps less what the pump already holds there, with
   * the scopes still waiting left out.
   */
  function claimRequest(
    free: number,
    claimedAt: number,
    held: HeldInFlight,
  ): Parameters<AiReviewAnalysisBacklogPort['claimReady']>[0] {
    return {
      nowEpochMillis: claimedAt,
      leaseMillis: AI_BACKLOG_CLAIM_LEASE_MILLIS,
      perProperty: AI_ADMISSION_IN_FLIGHT.property.background,
      perOrganization: AI_ADMISSION_IN_FLIGHT.organization.background,
      limit: free,
      // Scopes waiting for a retry time that policy gave: all their
      // work waits.
      excludedOrganizationIds: [],
      excludedPropertyIds: stillWaiting(waits.refusedProperties, claimedAt),
      // Scopes the background lane refused: history waits, a requested
      // review does not.
      excludedBackgroundOrganizationIds: stillWaiting(waits.busyOrganizations, claimedAt),
      excludedBackgroundPropertyIds: stillWaiting(waits.busyProperties, claimedAt),
      backgroundPaused: backgroundPaused(),
      // Properties whose requested review the interactive lane refused:
      // their requested reviews wait, their history does not.
      excludedInteractivePropertyIds: stillWaiting(
        waits.busyInteractiveProperties,
        claimedAt,
      ),
      turn,
      propertyCursors: new Map(propertyCursors.background),
      organizationRoom: roomUnder(
        held.background.organizations,
        AI_ADMISSION_IN_FLIGHT.organization.background,
      ),
      propertyRoom: roomUnder(
        held.background.properties,
        AI_ADMISSION_IN_FLIGHT.property.background,
      ),
      interactive: {
        perProperty: AI_ADMISSION_IN_FLIGHT.property.interactive,
        perOrganization: AI_ADMISSION_IN_FLIGHT.organization.interactive,
        organizationRoom: roomUnder(
          held.interactive.organizations,
          AI_ADMISSION_IN_FLIGHT.organization.interactive,
        ),
        propertyRoom: roomUnder(
          held.interactive.properties,
          AI_ADMISSION_IN_FLIGHT.property.interactive,
        ),
        globalRoom: Math.max(
          0,
          AI_ADMISSION_IN_FLIGHT.global.interactive -
            sumOf(held.interactive.organizations),
        ),
        propertyCursors: new Map(propertyCursors.interactive),
      },
    }
  }

  /**
   * Lets top-ups start only while this pump claims, and hands them its stops;
   * the Properties left wait for the next pump.
   */
  function openTopUps(
    input: DrainReviewAnalysisBacklogInput,
    claimingEndsAt: number,
  ): void {
    topUp.mayStart = () =>
      input.signal?.aborted !== true &&
      input.isClosing?.() !== true &&
      now() < claimingEndsAt
    topUp.stop = topUpStop(input)
    kickTopUps()
  }

  /**
   * The pump. `inFlight` holds the claimed entries being worked; each that
   * finishes frees its slot and wakes the loop, which claims again once a
   * batch of slots is free. After a claim that came back short (the ready
   * work the hand-out may give is running low) it waits for a further batch to
   * finish before asking again, so a thin backlog is not asked once per slot,
   * or for one slice (`IDLE_CHECK_MILLIS`) to pass, whichever comes first, so
   * work made ready anywhere meanwhile is not held for a slow call.
   * The loop ends when claiming has stopped, or a claim finds nothing, and
   * nothing is in flight, unless a busy scope's retry time falls inside the
   * claim window: then it waits a slice at a time, claiming after each, until
   * that time has passed.
   */
  async function pump(input: DrainReviewAnalysisBacklogInput): Promise<DrainCounts> {
    const counts: DrainCounts = { ...NOTHING_DRAINED }
    const failures = createFailureLog()
    const startedAt = now()
    const claimingEndsAt = startedAt + AI_BACKLOG_CLAIM_WINDOW_MILLIS
    await dependencies.backlog.requeueExpiredClaims({ nowEpochMillis: startedAt })

    const inFlight = new Set<string>()
    /**
     * Entries in flight per Organization and per Property, in each lane. The
     * hand-out never gives a scope more than its lane's in-flight cap allows
     * (history the background lane's, a requested review the interactive
     * lane's, each counted apart as the lane counts them), so the pump's own
     * claims are never refused for a full scope, and a refusal it does meet
     * (a rate, or another process's work) is the lane's to time.
     */
    const held: HeldInFlight = {
      background: {
        organizations: new Map<OrganizationId, number>(),
        properties: new Map<PropertyId, number>(),
      },
      interactive: {
        organizations: new Map<OrganizationId, number>(),
        properties: new Map<PropertyId, number>(),
      },
    }
    const heldIn = (lane: AiAdmissionLane) => held[lane]
    const state = {
      failure: null as Readonly<{ error: unknown }> | null,
      cameBackShort: false,
      finishedSinceClaim: 0,
      /** Claims made so far, so a slice timer knows which claim it belongs to. */
      claims: 0,
      /** A slice passed since the last claim, which came back short. */
      sliceDue: false,
      sliceArmed: false,
      /** The idle wait in progress: its length when read and what it has slept. */
      idle: null as { waitMillis: number; sleptMillis: number } | null,
      wake: () => {},
    }
    const claimingOpen = () =>
      state.failure === null &&
      input.signal?.aborted !== true &&
      input.isClosing?.() !== true &&
      now() < claimingEndsAt &&
      !claimingPaused()
    openTopUps(input, claimingEndsAt)
    const wantsClaim = () => {
      const free = AI_BACKLOG_DRAIN_CONCURRENCY - inFlight.size
      if (free <= 0 || !claimingOpen()) return false
      if (inFlight.size === 0) return true
      // A claim that came back short is asked again after one slice, whatever
      // has finished: new work anywhere is then picked up, never held for a
      // slow call. At most one claim per slice, so it cannot spin.
      if (state.cameBackShort && state.sliceDue) return true
      return (
        free >= AI_BACKLOG_REFILL_BATCH &&
        (!state.cameBackShort || state.finishedSinceClaim >= AI_BACKLOG_REFILL_BATCH)
      )
    }
    /**
     * With nothing in flight and nothing handed out, wait one slice for the
     * earliest busy Organization or Property to be askable again, when that is
     * before claiming stops, then let the loop claim again: work another
     * Organization or a requested review made ready meanwhile is handed out
     * within a slice, not after the whole wait. A refusal's retry time is
     * exact, so its scope resumes on time rather than at the next firing. It
     * goes on until that time has passed (a claim then finds nothing waiting
     * and the pump ends), claiming stops, or the slices it has slept add up to
     * the wait it first read and one slice more: a timer that fires a
     * millisecond early does not end the pump, and a clock that stands still
     * cannot spin it. False when the pump should end.
     */
    const idleSlice = async (): Promise<boolean> => {
      const retryAt = earliestWaitEnd(
        [waits.busyOrganizations, waits.busyProperties, waits.busyInteractiveProperties],
        now(),
      )
      if (retryAt === null || retryAt >= claimingEndsAt || !claimingOpen()) return false
      state.idle ??= { waitMillis: retryAt - now(), sleptMillis: 0 }
      if (state.idle.sleptMillis >= state.idle.waitMillis + IDLE_CHECK_MILLIS)
        return false
      const slice = Math.min(retryAt - now(), IDLE_CHECK_MILLIS)
      state.idle.sleptMillis += slice
      await sleep(slice)
      return true
    }
    /**
     * After a short claim, wakes the loop once a slice has passed, so it
     * claims again without a batch having finished. One timer per claim; a
     * timer of an earlier claim does nothing.
     */
    const armSlice = () => {
      if (!state.cameBackShort || state.sliceArmed || !claimingOpen()) return
      state.sliceArmed = true
      const claim = state.claims
      const armedAt = now()
      void sleep(IDLE_CHECK_MILLIS).then(() => {
        // A clock that has not moved at all did not time a slice: ignore the
        // timer rather than let a broken clock make the pump spin.
        if (state.claims !== claim || now() <= armedAt) return
        state.sliceDue = true
        state.wake()
      })
    }
    const start = (entry: AiReviewAnalysisBacklogEntry) => {
      const lane = heldIn(entry.priority)
      inFlight.add(entry.eventEnvelopeId)
      addTo(lane.organizations, entry.organizationId, 1)
      addTo(lane.properties, entry.propertyId, 1)
      void work(entry, input, counts, failures)
        .catch((error: unknown) => {
          state.failure ??= { error }
        })
        .finally(() => {
          inFlight.delete(entry.eventEnvelopeId)
          addTo(lane.organizations, entry.organizationId, -1)
          addTo(lane.properties, entry.propertyId, -1)
          state.finishedSinceClaim += 1
          state.wake()
        })
    }

    /**
     * One claim: starts what it hands out and records it. False when the pump
     * should end: the claim found nothing, nothing is in flight, and no busy
     * scope's retry time is left to wait for inside the claim window.
     */
    const claimAndStart = async (): Promise<boolean> => {
      const free = AI_BACKLOG_DRAIN_CONCURRENCY - inFlight.size
      const claimedAt = now()
      let entries: ReadonlyArray<AiReviewAnalysisBacklogEntry> = []
      try {
        entries = await dependencies.backlog.claimReady(
          claimRequest(free, claimedAt, held),
        )
      } catch (error) {
        state.failure ??= { error }
      }
      turn += 1
      counts.claimed += entries.length
      for (const entry of entries) {
        addTo(propertyCursors[entry.priority], entry.organizationId, 1)
      }
      state.cameBackShort = entries.length < free
      state.finishedSinceClaim = 0
      state.claims += 1
      state.sliceDue = false
      state.sliceArmed = false
      for (const entry of entries) start(entry)
      if (entries.length === 0 && inFlight.size === 0) return idleSlice()
      state.idle = null
      return true
    }

    for (;;) {
      if (wantsClaim()) {
        if (await claimAndStart()) continue
        break
      }
      if (inFlight.size === 0) break
      armSlice()
      await new Promise<void>((resolve) => {
        state.wake = resolve
      })
    }
    // Only the top-up already running is waited for; due Properties left are
    // the next pump's.
    topUp.mayStart = () => false
    await topUp.running
    failures.summarize(dependencies.logger)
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
        // Its own Property only, directly: this job is scoped to one tenant,
        // so it never runs or waits for the pump's top-ups of others.
        await advanceEnrollment({
          organizationId: entry.organizationId,
          propertyId: entry.propertyId,
        })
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
