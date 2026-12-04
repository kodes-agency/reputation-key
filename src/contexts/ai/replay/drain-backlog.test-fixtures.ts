// The drain's unit-test harness: an in-memory backlog that honours a claim's
// caps, room and exclusions, analyses the test answers, and a clock the test
// moves (sleeping moves it too). Shared by the pump's and the top-up's suites.
import { vi } from 'vitest'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { AiAdmissionScope } from '../domain/admission-lanes'
import type { AnalyzeReviewEventResult } from '../analysis/analyze-review-event.server'
import type { AdvanceReviewAnalysisEnrollmentStop } from './advance-enrollments.server'
import {
  AI_BACKLOG_DRAIN_CONCURRENCY,
  type AiReviewAnalysisBacklogEntry,
  type AiReviewAnalysisBacklogPort,
} from './contracts'
import {
  AI_BACKLOG_REFILL_BATCH,
  createDrainReviewAnalysisBacklog,
  type DrainReviewAnalysisBacklogInput,
} from './drain-backlog.server'

export const NOW = Date.parse('2026-09-15T12:00:00.000Z')
export const ORGANIZATION_ID = organizationId('drain-backlog-org')
export const PROPERTY_A = propertyId('7a000000-0000-4000-8000-000000000001')
export const PROPERTY_B = propertyId('7a000000-0000-4000-8000-000000000002')
export const CONCURRENCY = AI_BACKLOG_DRAIN_CONCURRENCY
export const BATCH = AI_BACKLOG_REFILL_BATCH

export function property(index: number) {
  return propertyId(`7a000000-0000-4000-8000-${String(index).padStart(12, '0')}`)
}

export function organization(index: number) {
  return organizationId(`drain-backlog-org-${index}`)
}

export function entry(
  index: number,
  overrides: Partial<AiReviewAnalysisBacklogEntry> = {},
): AiReviewAnalysisBacklogEntry {
  return {
    eventEnvelopeId: `7b000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_A,
    reviewId: reviewId(`7c000000-0000-4000-8000-${String(index).padStart(12, '0')}`),
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: index,
    origin: 'historical_onboarding',
    priority: 'background',
    attempts: 0,
    firstStartedAtEpochMillis: NOW - 1_000,
    ...overrides,
  }
}

/**
 * `count` entries spread over several Organizations and many Properties, so no
 * Organization or Property reaches its in-flight cap by itself.
 */
export function spread(count: number, first = 1): AiReviewAnalysisBacklogEntry[] {
  return Array.from({ length: count }, (_, offset) => {
    const index = first + offset
    return entry(index, {
      organizationId: organization(index % 4),
      propertyId: property(index),
    })
  })
}

export function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

/** Let every promise chain the pump started run to its next real wait. */
export async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

type ClaimInput = Parameters<AiReviewAnalysisBacklogPort['claimReady']>[0]

/** Whether a claim's exclusions leave this entry out of the hand-out. */
function isLeftOut(candidate: AiReviewAnalysisBacklogEntry, input: ClaimInput): boolean {
  if (input.excludedOrganizationIds.includes(candidate.organizationId)) return true
  if (input.excludedPropertyIds.includes(candidate.propertyId)) return true
  // An interactive park leaves out requested reviews only.
  if (candidate.priority !== 'background') {
    return input.excludedInteractivePropertyIds?.includes(candidate.propertyId) === true
  }
  // Background waits and a background pause leave out background work only.
  return (
    input.backgroundPaused === true ||
    input.excludedBackgroundOrganizationIds?.includes(candidate.organizationId) ===
      true ||
    input.excludedBackgroundPropertyIds?.includes(candidate.propertyId) === true
  )
}

/** The most a claim may give this entry's Property and Organization in its lane. */
function capsFor(candidate: AiReviewAnalysisBacklogEntry, input: ClaimInput) {
  // A requested review is held to the interactive caps when they are given.
  const caps =
    candidate.priority === 'background' || input.interactive === undefined
      ? input
      : input.interactive
  return {
    property: Math.min(
      caps.perProperty,
      caps.propertyRoom?.get(candidate.propertyId) ?? caps.perProperty,
    ),
    organization: Math.min(
      caps.perOrganization ?? input.limit,
      caps.organizationRoom?.get(candidate.organizationId) ?? input.limit,
    ),
  }
}

type Answer = (
  entry: AiReviewAnalysisBacklogEntry,
  index: number,
) => AnalyzeReviewEventResult | Promise<AnalyzeReviewEventResult>

/**
 * The drain over an in-memory backlog and a clock the test moves. The backlog
 * hands out its queue in order, honouring the claim's caps and exclusions; an
 * entry that is put back is not offered again in the same test.
 */
export function harness(
  queue: ReadonlyArray<AiReviewAnalysisBacklogEntry>,
  answer: Answer,
  options: Readonly<{
    /** Current policy for one Organization and Property. Allows by default. */
    authorize?: (organizationId: OrganizationId, propertyId: PropertyId) => boolean
    /** Whether sleeping moves the clock on, as real time would. It does by default. */
    clockMoves?: boolean
    /** How much sooner than asked a sleep returns, as a real timer may. */
    sleepEarlyMillis?: number
    /** Runs as each sleep begins, with the count of sleeps so far (from 1). */
    onSleep?: (sleeps: number) => void
    /**
     * An idle wait (nothing claimed is unsettled) moves the clock on at once,
     * as real time would while nothing else happens, and is counted in
     * `stats.slept`. Every other sleep, and every sleep by default, waits until
     * the test calls `tick`, which moves the clock on and wakes the sleeps that
     * have come due, so work held in flight is not overtaken by time.
     */
    autoSleep?: boolean
  }> = {},
) {
  const time = { now: NOW }
  const waiting = [...queue]
  const everything = [...queue]
  let calls = 0
  let running = 0
  const stats = { mostAtOnce: 0, slept: [] as number[] }
  /** Claimed entries not yet completed, rescheduled or released. */
  let outstanding = 0
  const sleepers: Array<{ dueAt: number; wake: () => void }> = []
  const analyzeReviewEvent = vi.fn(
    async (input: Readonly<{ eventEnvelopeId: string }>) => {
      const claimed = everything.find((e) => e.eventEnvelopeId === input.eventEnvelopeId)
      if (!claimed) throw new Error('analysed an entry nobody claimed')
      running += 1
      stats.mostAtOnce = Math.max(stats.mostAtOnce, running)
      try {
        return await answer(claimed, calls++)
      } finally {
        running -= 1
      }
    },
  )
  const backlog = {
    enqueue: vi.fn(),
    claimReady: vi.fn(async (input: ClaimInput) => {
      // Counted per lane, as the hand-out plans the two lanes apart.
      const perProperty = new Map<string, number>()
      const perOrganization = new Map<string, number>()
      const laneKey = (lane: string, scope: string) => `${lane}:${scope}`
      const taken: AiReviewAnalysisBacklogEntry[] = []
      for (const candidate of [...waiting]) {
        if (taken.length >= input.limit) break
        if (isLeftOut(candidate, input)) continue
        const caps = capsFor(candidate, input)
        const propertyKey = laneKey(candidate.priority, candidate.propertyId)
        const organizationKey = laneKey(candidate.priority, candidate.organizationId)
        const count = perProperty.get(propertyKey) ?? 0
        if (count >= caps.property) continue
        const organizationCount = perOrganization.get(organizationKey) ?? 0
        if (organizationCount >= caps.organization) continue
        perProperty.set(propertyKey, count + 1)
        perOrganization.set(organizationKey, organizationCount + 1)
        taken.push(candidate)
        waiting.splice(waiting.indexOf(candidate), 1)
      }
      outstanding += taken.length
      return taken
    }),
    requeueExpiredClaims: vi.fn(async () => 0),
    claimForReview: vi.fn(async () => queue[0] ?? null),
    complete: vi.fn(async () => {
      outstanding -= 1
    }),
    reschedule: vi.fn(async () => {
      outstanding -= 1
    }),
    release: vi.fn(async () => {
      outstanding -= 1
    }),
    readProgress: vi.fn(),
    hasPendingForReview: vi.fn(),
  } satisfies AiReviewAnalysisBacklogPort
  const logger = { warn: vi.fn() }
  const advanceEnrollment = vi.fn(
    async (
      _scope: unknown,
      _stop?: AdvanceReviewAnalysisEnrollmentStop,
    ): Promise<unknown> => ({
      status: 'waiting_for_replay',
    }),
  )
  const authorizeScope = vi.fn(
    async (organizationId: OrganizationId, propertyId: PropertyId) =>
      options.authorize?.(organizationId, propertyId) ?? true,
  )
  const backlogDrain = createDrainReviewAnalysisBacklog({
    backlog,
    analyzeReviewEvent,
    nowEpochMillis: () => time.now,
    logger,
    advanceEnrollment,
    // Sleeping moves the test's clock on, as real time would.
    sleep: async (millis: number) => {
      if (options.autoSleep !== true || outstanding > 0) {
        await new Promise<void>((wake) =>
          sleepers.push({ dueAt: time.now + millis, wake }),
        )
        return
      }
      stats.slept.push(millis)
      options.onSleep?.(stats.slept.length)
      if (options.clockMoves !== false) {
        time.now += Math.max(1, millis - (options.sleepEarlyMillis ?? 0))
      }
    },
  })
  return {
    time,
    stats,
    backlog,
    analyzeReviewEvent,
    authorizeScope,
    logger,
    advanceEnrollment,
    /** Moves the clock on and wakes the manual sleeps that have come due. */
    tick: async (millis: number) => {
      time.now += millis
      for (const sleeper of sleepers.splice(0)) {
        if (sleeper.dueAt <= time.now) sleeper.wake()
        else sleepers.push(sleeper)
      }
      await settle()
    },
    /** Work that becomes ready while the drain runs. */
    arrive: (...entries: ReadonlyArray<AiReviewAnalysisBacklogEntry>) => {
      waiting.push(...entries)
      everything.push(...entries)
    },
    /** One firing of the recurring drain, under the test's policy. */
    drain: (input: Partial<DrainReviewAnalysisBacklogInput> = {}) =>
      backlogDrain.drain({ authorizeScope, ...input }),
    drainReview: backlogDrain.drainReview,
    /** The exclusions the n-th claim passed (from 0). */
    claimInput: (index: number) => {
      const call = backlog.claimReady.mock.calls[index]
      if (!call) throw new Error(`no claim ${index}`)
      return call[0]
    },
  }
}

/**
 * Analyses the test finishes by hand: `next()` is the oldest unanswered one.
 */
export function manualAnswers() {
  const open: Array<{
    entry: AiReviewAnalysisBacklogEntry
    finish: (result: AnalyzeReviewEventResult) => void
  }> = []
  const answer: Answer = (claimed) => {
    const pending = deferred<AnalyzeReviewEventResult>()
    open.push({ entry: claimed, finish: pending.resolve })
    return pending.promise
  }
  const finish = async (count: number, result: AnalyzeReviewEventResult) => {
    for (const item of open.splice(0, count)) item.finish(result)
    await settle()
  }
  /** Finish every open analysis of an entry `which` picks. */
  const finishWhere = async (
    which: (entry: AiReviewAnalysisBacklogEntry) => boolean,
    result: AnalyzeReviewEventResult,
  ) => {
    for (const item of open.filter((candidate) => which(candidate.entry))) {
      open.splice(open.indexOf(item), 1)
      item.finish(result)
    }
    await settle()
  }
  return { answer, open, finish, finishWhere }
}

export const COMPLETED: AnalyzeReviewEventResult = { status: 'completed' }

export function busy(
  scope: AiAdmissionScope,
  retryAtEpochMillis: number,
): AnalyzeReviewEventResult {
  return {
    status: 'retry',
    retryAtEpochMillis,
    code: 'admission_busy',
    admissionScope: scope,
  }
}
