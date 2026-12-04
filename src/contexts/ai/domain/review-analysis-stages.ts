// The order Review Analysis history is worked in (ADR 0058, amendment
// 2026-12-04). An import brings years of reviews, and a page shows only the
// newest of them: Guest voice reads at most a 12-month window and the 12 months
// before it. So history is analysed in stages by the review's own age, and the
// pages a manager opens fill long before the history behind them is done.
//
// Stage 0 is a review a manager asked for (interactive priority). Stage 1 is a
// review published within `recent` days, or one whose publication time is not
// known; stage 2 reaches back to `comparison` days; stage 3 is the rest. Within
// one Organization every Property finishes a stage before any of its Properties
// starts the next. Organizations take turns, and one never waits for another
// (docs/rules.md rule 26).

import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { AiAdmissionLane } from './admission-lanes'

const DAY_MILLIS = 24 * 60 * 60 * 1_000

/**
 * How old a review may be, in days, to belong to each stage that has an end.
 * `recent` covers the longest window a page reads (365 days) and `comparison`
 * the 12 months that window is measured against (read back to about 736 days),
 * each with a few days to spare so a window counted in a Property's local days
 * is never cut at its edge. Reviews older than that feed no page.
 */
export const REVIEW_ANALYSIS_STAGE_AGE_DAYS = Object.freeze({
  recent: 372,
  comparison: 760,
})

export const REVIEW_ANALYSIS_STAGES = [0, 1, 2, 3] as const
export type ReviewAnalysisStage = (typeof REVIEW_ANALYSIS_STAGES)[number]

/** The oldest instant each bounded stage reaches back to, from `nowEpochMillis`. */
export function reviewAnalysisStageStarts(
  nowEpochMillis: number,
): Readonly<{ recent: Date; comparison: Date }> {
  return {
    recent: new Date(nowEpochMillis - REVIEW_ANALYSIS_STAGE_AGE_DAYS.recent * DAY_MILLIS),
    comparison: new Date(
      nowEpochMillis - REVIEW_ANALYSIS_STAGE_AGE_DAYS.comparison * DAY_MILLIS,
    ),
  }
}

/**
 * The stage a queued entry belongs to. An entry without a publication time (one
 * queued before the time was stored) counts as recent, so it is never left to
 * the end.
 */
export function reviewAnalysisStage(
  entry: Readonly<{ priority: AiAdmissionLane; reviewedAtEpochMillis: number | null }>,
  nowEpochMillis: number,
): ReviewAnalysisStage {
  if (entry.priority === 'interactive') return 0
  if (entry.reviewedAtEpochMillis === null) return 1
  const starts = reviewAnalysisStageStarts(nowEpochMillis)
  if (entry.reviewedAtEpochMillis >= starts.recent.getTime()) return 1
  if (entry.reviewedAtEpochMillis >= starts.comparison.getTime()) return 2
  return 3
}

/**
 * The entries one stage holds, as a query reads them: the lane they wait in and
 * the publication times they span. `reviewedBefore` is exclusive and
 * `reviewedFrom` inclusive; null leaves that side open. Only stage 1 takes an
 * entry whose publication time is unknown.
 */
export type ReviewAnalysisStageRange = Readonly<{
  lane: AiAdmissionLane
  reviewedBefore: Date | null
  reviewedFrom: Date | null
  includesUnknownTime: boolean
}>

export function reviewAnalysisStageRange(
  stage: ReviewAnalysisStage,
  nowEpochMillis: number,
): ReviewAnalysisStageRange {
  if (stage === 0) {
    return {
      lane: 'interactive',
      reviewedBefore: null,
      reviewedFrom: null,
      includesUnknownTime: true,
    }
  }
  const starts = reviewAnalysisStageStarts(nowEpochMillis)
  if (stage === 1) {
    return {
      lane: 'background',
      reviewedBefore: null,
      reviewedFrom: starts.recent,
      includesUnknownTime: true,
    }
  }
  if (stage === 2) {
    return {
      lane: 'background',
      reviewedBefore: starts.recent,
      reviewedFrom: starts.comparison,
      includesUnknownTime: false,
    }
  }
  return {
    lane: 'background',
    reviewedBefore: starts.comparison,
    reviewedFrom: null,
    includesUnknownTime: false,
  }
}

/** A Property with ready work, and the stage of the first entry it would hand out. */
export type ReviewAnalysisBacklogHead = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  stage: ReviewAnalysisStage
}>

/** How many of one Property's entries, all of one stage, a claim should take. */
export type ReviewAnalysisHandOut = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  stage: ReviewAnalysisStage
  count: number
}>

export type PlanReviewAnalysisHandOutInput = Readonly<{
  heads: ReadonlyArray<ReviewAnalysisBacklogHead>
  /** Entries in total. */
  limit: number
  /** Entries per Property. */
  perProperty: number
  /** Entries per Organization; only `limit` bounds an Organization without it. */
  perOrganization?: number
  /** Scopes the caller is waiting on: left out as if they had no work. */
  excludedOrganizationIds: ReadonlyArray<OrganizationId>
  excludedPropertyIds: ReadonlyArray<PropertyId>
  /**
   * Which Organization goes first: the plan is the same for the same `turn`,
   * and advancing it moves the first Organization on by one.
   */
  turn: number
  /**
   * Where each Organization's turn through its Properties stands: its first
   * entry goes to the Property at that offset in its rotation (0 when not
   * listed). The caller advances an Organization's cursor by the entries the
   * Organization got, so every Property in a stage comes first in turn,
   * however many Organizations share a claim.
   */
  propertyCursors?: ReadonlyMap<OrganizationId, number>
  /**
   * Entries each listed Organization or Property may still be given, beside
   * `limit` and `perProperty`: the caller's room under the in-flight caps, so
   * a hand-out never claims work the lane would refuse for being full. A scope
   * not listed is limited only by `perOrganization`, `perProperty` and `limit`.
   */
  organizationRoom?: ReadonlyMap<OrganizationId, number>
  propertyRoom?: ReadonlyMap<PropertyId, number>
  /**
   * Scopes the caller is waiting on because background work was refused there
   * (a rate or in-flight cap of the background lane). They hold back only the
   * heads of stage 1 and later: a requested review (stage 0) waits in the
   * interactive lane, whose limits are its own, so it stays eligible unless
   * its Property is in `excludedPropertyIds`.
   */
  excludedBackgroundOrganizationIds?: ReadonlyArray<OrganizationId>
  excludedBackgroundPropertyIds?: ReadonlyArray<PropertyId>
  /** Background work is paused everywhere: only requested reviews are planned. */
  backgroundPaused?: boolean
  /**
   * The interactive lane's own caps, used instead of `perProperty`,
   * `perOrganization` and the rooms for an Organization working stage 0, so a
   * requested review is neither held to the background caps nor counted
   * against background work in flight. Without it stage 0 is limited like any
   * other stage.
   */
  interactive?: Readonly<{
    perProperty: number
    perOrganization?: number
    organizationRoom?: ReadonlyMap<OrganizationId, number>
    propertyRoom?: ReadonlyMap<PropertyId, number>
    /**
     * Requested reviews the interactive lane can still take in total, across
     * Organizations (its global in-flight cap less what is held). The plan
     * gives no more stage-0 entries than this. Without it only the other
     * caps bound them.
     */
    globalRoom?: number
  }>
}>

function rotate<T>(items: ReadonlyArray<T>, turn: number): ReadonlyArray<T> {
  if (items.length === 0) return items
  const offset = ((turn % items.length) + items.length) % items.length
  return [...items.slice(offset), ...items.slice(0, offset)]
}

type OrganizationQueue = Readonly<{
  organizationId: OrganizationId
  stage: ReviewAnalysisStage
  properties: ReadonlyArray<ReviewAnalysisBacklogHead>
}>

/**
 * Each Organization's current stage and the Properties that are in it. The
 * stage is the lowest of its Properties' heads; a Property the caller is
 * waiting on has no say in it, so a refused Property never holds back the
 * Organization's other Properties. A scope waited on for background work
 * loses only its heads of stage 1 and later.
 */
function organizationQueues(
  input: PlanReviewAnalysisHandOutInput,
): ReadonlyArray<OrganizationQueue> {
  const excludedOrganizations = new Set<string>(input.excludedOrganizationIds)
  const excludedProperties = new Set<string>(input.excludedPropertyIds)
  const backgroundOrganizations = new Set<string>(
    input.excludedBackgroundOrganizationIds ?? [],
  )
  const backgroundProperties = new Set<string>(input.excludedBackgroundPropertyIds ?? [])
  const byOrganization = new Map<OrganizationId, ReviewAnalysisBacklogHead[]>()
  for (const head of input.heads) {
    if (excludedOrganizations.has(head.organizationId)) continue
    if (excludedProperties.has(head.propertyId)) continue
    if (
      head.stage > 0 &&
      (input.backgroundPaused === true ||
        backgroundOrganizations.has(head.organizationId) ||
        backgroundProperties.has(head.propertyId))
    ) {
      continue
    }
    const heads = byOrganization.get(head.organizationId) ?? []
    byOrganization.set(head.organizationId, [...heads, head])
  }
  return [...byOrganization.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([organizationId, heads]) => {
      const stage = Math.min(...heads.map((head) => head.stage)) as ReviewAnalysisStage
      const properties = heads
        .filter((head) => head.stage === stage)
        .sort((left, right) =>
          left.propertyId < right.propertyId
            ? -1
            : left.propertyId > right.propertyId
              ? 1
              : 0,
        )
      return { organizationId, stage, properties }
    })
}

/**
 * Plan one hand-out from each Property's head (ADR 0058, age stages). Every
 * Organization works its own current stage, and only its Properties in that
 * stage take part. The Organizations take turns, one entry each per turn,
 * starting from the one `turn` names; each gives its entry to its next
 * Property in rotation, starting from its own cursor. No Property gets more
 * than `perProperty` or its room, no Organization more than `perOrganization`
 * or its room, and the plan never more than `limit`. A head says only that a Property has at least
 * one entry of its stage, so a claim may find fewer than planned.
 */
export function planReviewAnalysisHandOut(
  input: PlanReviewAnalysisHandOutInput,
): ReadonlyArray<ReviewAnalysisHandOut> {
  if (
    !Number.isSafeInteger(input.limit) ||
    input.limit < 1 ||
    !Number.isSafeInteger(input.perProperty) ||
    input.perProperty < 1
  ) {
    return []
  }
  // An Organization working stage 0 is held to the interactive lane's caps.
  const capsFor = (stage: ReviewAnalysisStage) =>
    stage === 0 && input.interactive !== undefined
      ? input.interactive
      : {
          perProperty: input.perProperty,
          perOrganization: input.perOrganization,
          organizationRoom: input.organizationRoom,
          propertyRoom: input.propertyRoom,
        }
  const queues = rotate(organizationQueues(input), input.turn).map((queue) => {
    const caps = capsFor(queue.stage)
    return {
      queue,
      properties: rotate(
        queue.properties,
        input.propertyCursors?.get(queue.organizationId) ?? 0,
      ),
      next: 0,
      given: 0,
      isRequested: queue.stage === 0 && input.interactive !== undefined,
      propertyCap: (property: PropertyId) =>
        Math.min(caps.perProperty, caps.propertyRoom?.get(property) ?? caps.perProperty),
      room: Math.min(
        caps.perOrganization ?? input.limit,
        caps.organizationRoom?.get(queue.organizationId) ?? input.limit,
      ),
    }
  })
  const counts = new Map<PropertyId, number>()
  let planned = 0
  let plannedRequested = 0
  const requestedRoom = input.interactive?.globalRoom ?? Number.POSITIVE_INFINITY
  let gaveThisRound = true
  while (planned < input.limit && gaveThisRound) {
    gaveThisRound = false
    for (const organization of queues) {
      if (planned >= input.limit) break
      if (organization.given >= organization.room) continue
      if (organization.isRequested && plannedRequested >= requestedRoom) continue
      // The Organization's next Property that still has room, in rotation.
      for (let tried = 0; tried < organization.properties.length; tried += 1) {
        const head =
          organization.properties[organization.next % organization.properties.length]
        organization.next += 1
        if (head === undefined) break
        const count = counts.get(head.propertyId) ?? 0
        if (count >= organization.propertyCap(head.propertyId)) continue
        counts.set(head.propertyId, count + 1)
        organization.given += 1
        planned += 1
        if (organization.isRequested) plannedRequested += 1
        gaveThisRound = true
        break
      }
    }
  }
  return queues.flatMap(({ queue, properties }) =>
    properties
      .filter((head) => (counts.get(head.propertyId) ?? 0) > 0)
      .map((head) => ({
        organizationId: queue.organizationId,
        propertyId: head.propertyId,
        stage: queue.stage,
        count: counts.get(head.propertyId) ?? 0,
      })),
  )
}
