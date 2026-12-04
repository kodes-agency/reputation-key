// The order Review Analysis history is worked in (ADR 0058, amendment
// 2026-12-04). An import brings years of reviews, and a page shows only the
// newest of them: Guest voice reads at most a 12-month window and the 12 months
// before it. So history is analysed in stages by the review's own age, and the
// pages a manager opens fill long before the history behind them is done.
//
// Stage 0 is a review a manager asked for (interactive priority). Stage 1 is a
// review published within `recent` days, or one whose publication time is not
// known; stage 2 reaches back to `comparison` days; stage 3 is the rest. Within
// one Organization every Property finishes a history stage before any of its
// Properties starts the next. Requested reviews are planned in their own lane
// beside history, so one never holds the Organization's history back.
// Organizations take turns, and one never waits for another (docs/rules.md
// rule 26).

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

export type ReviewAnalysisStage = 0 | 1 | 2 | 3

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

/**
 * One lane's caps: entries per Property and per Organization, the room the
 * caller has left under the lane's in-flight caps for each listed scope, and
 * where each Organization's turn through its Properties stands (its first
 * entry goes to the Property at that offset in its rotation, 0 when not
 * listed). A scope not listed in a room is limited only by the caps.
 */
export type ReviewAnalysisLaneCaps = Readonly<{
  perProperty: number
  /** Only the plan's limit bounds an Organization without it. */
  perOrganization?: number
  organizationRoom?: ReadonlyMap<OrganizationId, number>
  propertyRoom?: ReadonlyMap<PropertyId, number>
  propertyCursors?: ReadonlyMap<OrganizationId, number>
}>

export type PlanReviewAnalysisHandOutInput = Readonly<{
  /**
   * Up to two heads per Property: its best requested review (stage 0) and its
   * best history entry (stage 1 and later).
   */
  heads: ReadonlyArray<ReviewAnalysisBacklogHead>
  /** Entries in total, across both lanes. */
  limit: number
  /** History entries per Property. */
  perProperty: number
  /** History entries per Organization; only `limit` bounds an Organization without it. */
  perOrganization?: number
  /** Scopes the caller is waiting on for all their work: left out as if they had none. */
  excludedOrganizationIds: ReadonlyArray<OrganizationId>
  excludedPropertyIds: ReadonlyArray<PropertyId>
  /**
   * Which Organization goes first: the plan is the same for the same `turn`,
   * and advancing it moves the first Organization on by one.
   */
  turn: number
  /**
   * Where each Organization's turn through its Properties with history stands.
   * The caller advances an Organization's cursor by the history entries it
   * got, so every Property in a stage comes first in turn, however many
   * Organizations share a claim.
   */
  propertyCursors?: ReadonlyMap<OrganizationId, number>
  /**
   * History entries each listed Organization or Property may still be given:
   * the caller's room under the background lane's in-flight caps, so a
   * hand-out never claims work the lane would refuse for being full.
   */
  organizationRoom?: ReadonlyMap<OrganizationId, number>
  propertyRoom?: ReadonlyMap<PropertyId, number>
  /**
   * Scopes the caller is waiting on because background work was refused there
   * (a rate or in-flight cap of the background lane). They hold back only
   * history (stage 1 and later): a requested review waits in the interactive
   * lane, whose limits are its own.
   */
  excludedBackgroundOrganizationIds?: ReadonlyArray<OrganizationId>
  excludedBackgroundPropertyIds?: ReadonlyArray<PropertyId>
  /** Background work is paused everywhere: only requested reviews are planned. */
  backgroundPaused?: boolean
  /**
   * Properties the caller is waiting on because the interactive lane refused a
   * requested review there. They hold back only requested reviews (stage 0):
   * the Property's history goes on in the background lane.
   */
  excludedInteractivePropertyIds?: ReadonlyArray<PropertyId>
  /**
   * The interactive lane's own caps, room and cursors, for requested reviews,
   * so a requested review is neither held to the background caps nor counted
   * against background work in flight. Without it requested reviews take the
   * background caps, counted apart from history.
   */
  interactive?: ReviewAnalysisLaneCaps &
    Readonly<{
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

function byId(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

type OrganizationQueue = Readonly<{
  organizationId: OrganizationId
  stage: ReviewAnalysisStage
  properties: ReadonlyArray<ReviewAnalysisBacklogHead>
}>

/**
 * Each Organization's current stage in one lane and the Properties that are
 * in it, from at most one head per Property: the stage is the lowest of the
 * heads given, so only the heads the caller has not left out have a say in
 * it, and a refused Property never holds back the Organization's other
 * Properties.
 */
function organizationQueues(
  heads: ReadonlyArray<ReviewAnalysisBacklogHead>,
): ReadonlyArray<OrganizationQueue> {
  const byOrganization = new Map<OrganizationId, ReviewAnalysisBacklogHead[]>()
  for (const head of heads) {
    const organizationHeads = byOrganization.get(head.organizationId) ?? []
    byOrganization.set(head.organizationId, [...organizationHeads, head])
  }
  return [...byOrganization.entries()]
    .sort(([left], [right]) => byId(left, right))
    .map(([organizationId, organizationHeads]) => {
      const stage = Math.min(
        ...organizationHeads.map((head) => head.stage),
      ) as ReviewAnalysisStage
      const properties = organizationHeads
        .filter((head) => head.stage === stage)
        .sort((left, right) => byId(left.propertyId, right.propertyId))
      return { organizationId, stage, properties }
    })
}

/** One Organization's place in a lane's plan while the plan is built. */
type LaneOrganization = {
  readonly queue: OrganizationQueue
  readonly properties: ReadonlyArray<OrganizationQueue['properties'][number]>
  next: number
  given: number
  readonly room: number
}

/**
 * Gives one entry to the Organization's next Property that still has room, in
 * rotation. False when none of its Properties has room left.
 */
function giveToNextProperty(
  organization: LaneOrganization,
  counts: Map<PropertyId, number>,
  propertyCap: (property: PropertyId) => number,
): boolean {
  for (let tried = 0; tried < organization.properties.length; tried += 1) {
    const head =
      organization.properties[organization.next % organization.properties.length]
    organization.next += 1
    if (head === undefined) return false
    const count = counts.get(head.propertyId) ?? 0
    if (count >= propertyCap(head.propertyId)) continue
    counts.set(head.propertyId, count + 1)
    organization.given += 1
    return true
  }
  return false
}

/**
 * Plan one lane: the Organizations take turns, one entry each per turn,
 * starting from the one `turn` names; each gives its entry to its next
 * Property in rotation, starting from its own cursor. No Property gets more
 * than `perProperty` or its room, no Organization more than `perOrganization`
 * or its room, and the lane never more than `limit`.
 */
function planLane(
  queues: ReadonlyArray<OrganizationQueue>,
  caps: ReviewAnalysisLaneCaps,
  turn: number,
  limit: number,
): ReadonlyArray<ReviewAnalysisHandOut> {
  if (!(limit >= 1)) return []
  const organizations = rotate(queues, turn).map((queue): LaneOrganization => ({
    queue,
    properties: rotate(
      queue.properties,
      caps.propertyCursors?.get(queue.organizationId) ?? 0,
    ),
    next: 0,
    given: 0,
    room: Math.min(
      caps.perOrganization ?? limit,
      caps.organizationRoom?.get(queue.organizationId) ?? limit,
    ),
  }))
  const propertyCap = (property: PropertyId) =>
    Math.min(caps.perProperty, caps.propertyRoom?.get(property) ?? caps.perProperty)
  const counts = new Map<PropertyId, number>()
  let planned = 0
  let gaveThisRound = true
  while (planned < limit && gaveThisRound) {
    gaveThisRound = false
    for (const organization of organizations) {
      if (planned >= limit) break
      if (organization.given >= organization.room) continue
      if (!giveToNextProperty(organization, counts, propertyCap)) continue
      planned += 1
      gaveThisRound = true
    }
  }
  return organizations.flatMap(({ queue, properties }) =>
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

/** The heads each lane may plan, after the caller's exclusions. */
function laneHeads(input: PlanReviewAnalysisHandOutInput) {
  const excludedOrganizations = new Set<string>(input.excludedOrganizationIds)
  const excludedProperties = new Set<string>(input.excludedPropertyIds)
  const interactiveProperties = new Set<string>(
    input.excludedInteractivePropertyIds ?? [],
  )
  const backgroundOrganizations = new Set<string>(
    input.excludedBackgroundOrganizationIds ?? [],
  )
  const backgroundProperties = new Set<string>(input.excludedBackgroundPropertyIds ?? [])
  const eligible = input.heads.filter(
    (head) =>
      !excludedOrganizations.has(head.organizationId) &&
      !excludedProperties.has(head.propertyId),
  )
  return {
    requested: eligible.filter(
      (head) => head.stage === 0 && !interactiveProperties.has(head.propertyId),
    ),
    history:
      input.backgroundPaused === true
        ? []
        : eligible.filter(
            (head) =>
              head.stage > 0 &&
              !backgroundOrganizations.has(head.organizationId) &&
              !backgroundProperties.has(head.propertyId),
          ),
  }
}

/**
 * Plan one hand-out from each Property's heads (ADR 0058, age stages). The two
 * lanes are planned apart, requested reviews first. Requested reviews (stage 0)
 * are held to the interactive caps and its global room. For history, every
 * Organization works its own current stage, the lowest of its Properties'
 * history heads, and only its Properties in that stage take part; a requested
 * review has no say in that stage. A head says only that a Property has at
 * least one entry of its stage, so a claim may find fewer than planned.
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
  const background: ReviewAnalysisLaneCaps = {
    perProperty: input.perProperty,
    perOrganization: input.perOrganization,
    organizationRoom: input.organizationRoom,
    propertyRoom: input.propertyRoom,
    propertyCursors: input.propertyCursors,
  }
  const heads = laneHeads(input)
  const requested = planLane(
    organizationQueues(heads.requested),
    input.interactive ?? background,
    input.turn,
    Math.min(input.limit, input.interactive?.globalRoom ?? input.limit),
  )
  const planned = requested.reduce((total, item) => total + item.count, 0)
  const history = planLane(
    organizationQueues(heads.history),
    background,
    input.turn,
    input.limit - planned,
  )
  return [...requested, ...history]
}
