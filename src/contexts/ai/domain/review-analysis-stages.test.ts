import { describe, expect, it } from 'vitest'
import { organizationId, propertyId } from '#/shared/domain/ids'
import {
  planReviewAnalysisHandOut,
  REVIEW_ANALYSIS_STAGE_AGE_DAYS,
  reviewAnalysisStage,
  reviewAnalysisStageRange,
  reviewAnalysisStageStarts,
  type PlanReviewAnalysisHandOutInput,
  type ReviewAnalysisBacklogHead,
  type ReviewAnalysisStage,
} from './review-analysis-stages'

const NOW = Date.parse('2026-12-04T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1_000
const RECENT_START = NOW - REVIEW_ANALYSIS_STAGE_AGE_DAYS.recent * DAY
const COMPARISON_START = NOW - REVIEW_ANALYSIS_STAGE_AGE_DAYS.comparison * DAY

const ORG_A = organizationId('org-a')
const ORG_B = organizationId('org-b')
const ORG_C = organizationId('org-c')

function property(name: string) {
  return propertyId(`property-${name}`)
}

function head(
  organization: ReturnType<typeof organizationId>,
  name: string,
  stage: ReviewAnalysisStage,
): ReviewAnalysisBacklogHead {
  return { organizationId: organization, propertyId: property(name), stage }
}

function plan(overrides: Partial<PlanReviewAnalysisHandOutInput>) {
  return planReviewAnalysisHandOut({
    heads: [],
    limit: 10,
    perProperty: 10,
    excludedOrganizationIds: [],
    excludedPropertyIds: [],
    turn: 0,
    ...overrides,
  })
}

/**
 * Claims as the pump makes them: the turn advances by one per claim and each
 * Organization's cursor by the entries it got. Returns how many Properties
 * were served at least once, each one's count, and the widest gap between two
 * Properties of one Organization.
 */
function simulateClaims(
  heads: ReadonlyArray<ReviewAnalysisBacklogHead>,
  limitFor: (turn: number) => number,
  turns: number,
) {
  const counts = new Map<string, number>(heads.map((item) => [item.propertyId, 0]))
  const cursors = new Map<ReturnType<typeof organizationId>, number>()
  for (let turn = 0; turn < turns; turn += 1) {
    const result = plan({
      heads,
      limit: limitFor(turn),
      perProperty: 31,
      turn,
      propertyCursors: cursors,
    })
    for (const item of result) {
      counts.set(item.propertyId, (counts.get(item.propertyId) ?? 0) + item.count)
      cursors.set(
        item.organizationId,
        (cursors.get(item.organizationId) ?? 0) + item.count,
      )
    }
  }
  const byOrganization = new Map<string, number[]>()
  for (const item of heads) {
    byOrganization.set(item.organizationId, [
      ...(byOrganization.get(item.organizationId) ?? []),
      counts.get(item.propertyId) ?? 0,
    ])
  }
  const gaps = [...byOrganization.values()].map(
    (values) => Math.max(...values) - Math.min(...values),
  )
  return {
    served: [...counts.values()].filter((count) => count > 0).length,
    counts,
    mostUneven: Math.max(...gaps),
  }
}

/** Planned entries per Property, by Property name. */
function countsOf(result: ReturnType<typeof plan>) {
  return Object.fromEntries(
    result.map((item) => [item.propertyId.replace('property-', ''), item.count]),
  )
}

/** Planned entries per Property and stage, as `name@stage`. */
function stageCountsOf(result: ReturnType<typeof plan>) {
  return Object.fromEntries(
    result.map((item) => [
      `${item.propertyId.replace('property-', '')}@${item.stage}`,
      item.count,
    ]),
  )
}

describe('review analysis stages', () => {
  it('keeps comparison beyond recent', () => {
    expect(REVIEW_ANALYSIS_STAGE_AGE_DAYS.comparison).toBeGreaterThan(
      REVIEW_ANALYSIS_STAGE_AGE_DAYS.recent,
    )
    expect(reviewAnalysisStageStarts(NOW)).toEqual({
      recent: new Date(RECENT_START),
      comparison: new Date(COMPARISON_START),
    })
  })

  it.each([
    ['a requested review, however old', 'interactive', COMPARISON_START - DAY, 0],
    ['a requested review without a time', 'interactive', null, 0],
    ['a review without a publication time', 'background', null, 1],
    ['a review published today', 'background', NOW, 1],
    ['a review exactly at the recent boundary', 'background', RECENT_START, 1],
    ['a review just past the recent boundary', 'background', RECENT_START - 1, 2],
    ['a review exactly at the comparison boundary', 'background', COMPARISON_START, 2],
    ['a review just past the comparison boundary', 'background', COMPARISON_START - 1, 3],
  ] as const)('puts %s in its stage', (_name, priority, reviewedAtEpochMillis, stage) => {
    expect(reviewAnalysisStage({ priority, reviewedAtEpochMillis }, NOW)).toBe(stage)
  })

  it('describes each stage as the range a query reads', () => {
    expect(reviewAnalysisStageRange(0, NOW)).toEqual({
      lane: 'interactive',
      reviewedBefore: null,
      reviewedFrom: null,
      includesUnknownTime: true,
    })
    expect(reviewAnalysisStageRange(1, NOW)).toEqual({
      lane: 'background',
      reviewedBefore: null,
      reviewedFrom: new Date(RECENT_START),
      includesUnknownTime: true,
    })
    expect(reviewAnalysisStageRange(2, NOW)).toEqual({
      lane: 'background',
      reviewedBefore: new Date(RECENT_START),
      reviewedFrom: new Date(COMPARISON_START),
      includesUnknownTime: false,
    })
    expect(reviewAnalysisStageRange(3, NOW)).toEqual({
      lane: 'background',
      reviewedBefore: new Date(COMPARISON_START),
      reviewedFrom: null,
      includesUnknownTime: false,
    })
  })

  it('agrees with the stage function at every boundary', () => {
    const times = [
      NOW,
      RECENT_START,
      RECENT_START - 1,
      COMPARISON_START,
      COMPARISON_START - 1,
    ]
    for (const reviewedAt of times) {
      const stage = reviewAnalysisStage(
        { priority: 'background', reviewedAtEpochMillis: reviewedAt },
        NOW,
      )
      const range = reviewAnalysisStageRange(stage, NOW)
      expect(
        range.reviewedFrom === null || reviewedAt >= range.reviewedFrom.getTime(),
      ).toBe(true)
      expect(
        range.reviewedBefore === null || reviewedAt < range.reviewedBefore.getTime(),
      ).toBe(true)
    }
  })
})

describe('planReviewAnalysisHandOut', () => {
  it('hands out nothing when nothing is ready or the caps are not positive', () => {
    expect(plan({ heads: [] })).toEqual([])
    expect(plan({ heads: [head(ORG_A, 'a1', 1)], limit: 0 })).toEqual([])
    expect(plan({ heads: [head(ORG_A, 'a1', 1)], perProperty: 0 })).toEqual([])
    expect(plan({ heads: [head(ORG_A, 'a1', 1)], limit: Number.NaN })).toEqual([])
  })

  it('works an Organization in its lowest stage only', () => {
    const result = plan({
      heads: [head(ORG_A, 'a1', 2), head(ORG_A, 'a2', 1), head(ORG_A, 'a3', 3)],
    })

    expect(result).toEqual([
      { organizationId: ORG_A, propertyId: property('a2'), stage: 1, count: 10 },
    ])
  })

  it('gives every Organization its own stage', () => {
    const result = plan({
      heads: [head(ORG_A, 'a1', 1), head(ORG_B, 'b1', 3), head(ORG_C, 'c1', 0)],
      limit: 3,
      perProperty: 1,
    })

    // Requested reviews are planned first, then each Organization's history.
    expect(result.map((item) => [item.organizationId, item.stage])).toEqual([
      [ORG_C, 0],
      [ORG_A, 1],
      [ORG_B, 3],
    ])
  })

  it('never plans an excluded Organization or Property', () => {
    const result = plan({
      heads: [head(ORG_A, 'a1', 1), head(ORG_B, 'b1', 1), head(ORG_B, 'b2', 1)],
      excludedOrganizationIds: [ORG_A],
      excludedPropertyIds: [property('b1')],
    })

    expect(countsOf(result)).toEqual({ b2: 10 })
  })

  it('does not let an excluded Property hold its Organization in an earlier stage', () => {
    const result = plan({
      heads: [head(ORG_A, 'refused', 1), head(ORG_A, 'a2', 2), head(ORG_A, 'a3', 3)],
      excludedPropertyIds: [property('refused')],
    })

    expect(result).toEqual([
      { organizationId: ORG_A, propertyId: property('a2'), stage: 2, count: 10 },
    ])
  })

  it("does not let one Organization's stage hold back another's", () => {
    // Organization A is stuck in stage 1: its only stage-1 Property is refused,
    // and it has nothing else. Organization B works its own later stage.
    const result = plan({
      heads: [head(ORG_A, 'refused', 1), head(ORG_B, 'b1', 3)],
      excludedPropertyIds: [property('refused')],
    })

    expect(result).toEqual([
      { organizationId: ORG_B, propertyId: property('b1'), stage: 3, count: 10 },
    ])
  })

  it('lets Organizations take turns, one entry each, whatever their size', () => {
    const big = Array.from({ length: 10 }, (_, index) => head(ORG_A, `a${index}`, 1))
    const result = plan({
      heads: [...big, head(ORG_B, 'b1', 1)],
      limit: 6,
    })

    const byOrganization = (organization: typeof ORG_A) =>
      result
        .filter((item) => item.organizationId === organization)
        .reduce((total, item) => total + item.count, 0)
    expect(byOrganization(ORG_A)).toBe(3)
    expect(byOrganization(ORG_B)).toBe(3)
  })

  it('starts with the Organization the turn names and rotates with the turn', () => {
    const heads = [head(ORG_A, 'a1', 1), head(ORG_B, 'b1', 1), head(ORG_C, 'c1', 1)]

    const first = (turn: number) =>
      plan({ heads, limit: 1, turn }).map((item) => item.organizationId)

    expect(first(0)).toEqual([ORG_A])
    expect(first(1)).toEqual([ORG_B])
    expect(first(2)).toEqual([ORG_C])
    expect(first(3)).toEqual([ORG_A])
    // The same turn always gives the same plan.
    expect(plan({ heads, limit: 2, turn: 7 })).toEqual(plan({ heads, limit: 2, turn: 7 }))
  })

  it("starts an Organization's Properties from its own cursor, whatever the turn", () => {
    const heads = [head(ORG_A, 'a1', 1), head(ORG_A, 'a2', 1), head(ORG_A, 'a3', 1)]

    const first = (cursor: number, turn = 0) =>
      countsOf(
        plan({ heads, limit: 1, turn, propertyCursors: new Map([[ORG_A, cursor]]) }),
      )

    expect(first(0)).toEqual({ a1: 1 })
    expect(first(1)).toEqual({ a2: 1 })
    expect(first(2)).toEqual({ a3: 1 })
    expect(first(3)).toEqual({ a1: 1 })
    // The turn moves the Organizations on, not an Organization's Properties.
    expect(first(1, 5)).toEqual({ a2: 1 })
    expect(countsOf(plan({ heads, limit: 1, turn: 2 }))).toEqual({ a1: 1 })
  })

  it('serves every Property in turn when fewer entries are asked for than there are Organizations', () => {
    const organizations = Array.from({ length: 10 }, (_, index) =>
      organizationId(`org-${index}`),
    )
    const heads = organizations.flatMap((organization) =>
      Array.from({ length: 10 }, (_, index) =>
        head(organization, `${organization}-${index}`, 1),
      ),
    )
    const properties = heads.length
    const fixed = simulateClaims(heads, () => 5, 2 * (properties / 5))
    expect(fixed.served).toBe(properties)
    expect(fixed.mostUneven).toBeLessThanOrEqual(1)

    // A limit that changes from one claim to the next, as the free slots do.
    const varying = simulateClaims(heads, (turn) => 1 + (turn % 8), 200)
    expect(varying.served).toBe(properties)
    expect(varying.mostUneven).toBeLessThanOrEqual(1)
  })

  it('alternates two Properties of each of two Organizations one entry at a time', () => {
    const heads = [
      head(ORG_A, 'a1', 1),
      head(ORG_A, 'a2', 1),
      head(ORG_B, 'b1', 1),
      head(ORG_B, 'b2', 1),
    ]

    const result = simulateClaims(heads, () => 1, 8)

    expect(result.served).toBe(4)
    expect(Object.fromEntries(result.counts)).toEqual({
      [property('a1')]: 2,
      [property('a2')]: 2,
      [property('b1')]: 2,
      [property('b2')]: 2,
    })
  })

  it('caps each Organization at perOrganization across its Properties', () => {
    const heads = [head(ORG_A, 'a1', 1), head(ORG_A, 'a2', 1), head(ORG_B, 'b1', 1)]

    const result = plan({ heads, limit: 10, perProperty: 10, perOrganization: 3 })

    expect(countsOf(result)).toEqual({ a1: 2, a2: 1, b1: 3 })
  })

  it('gives an Organization and a Property no more than their room', () => {
    const heads = [head(ORG_A, 'a1', 1), head(ORG_A, 'a2', 1), head(ORG_B, 'b1', 1)]

    const result = plan({
      heads,
      limit: 10,
      perProperty: 10,
      organizationRoom: new Map([[ORG_A, 3]]),
      propertyRoom: new Map([
        [property('a2'), 1],
        [property('b1'), 0],
      ]),
    })

    expect(countsOf(result)).toEqual({ a1: 2, a2: 1 })
  })

  it('spreads an Organization across its Properties before doubling up', () => {
    const heads = [head(ORG_A, 'a1', 1), head(ORG_A, 'a2', 1), head(ORG_A, 'a3', 1)]

    expect(countsOf(plan({ heads, limit: 5 }))).toEqual({ a1: 2, a2: 2, a3: 1 })
  })

  it('caps each Property at perProperty and the plan at limit', () => {
    const heads = [head(ORG_A, 'a1', 1), head(ORG_B, 'b1', 1), head(ORG_B, 'b2', 1)]

    expect(countsOf(plan({ heads, perProperty: 2, limit: 100 }))).toEqual({
      a1: 2,
      b1: 2,
      b2: 2,
    })
    const limited = plan({ heads, perProperty: 2, limit: 4 })
    expect(limited.reduce((total, item) => total + item.count, 0)).toBe(4)
  })

  it('hands a lone Property up to its share and stops', () => {
    expect(plan({ heads: [head(ORG_A, 'a1', 2)], perProperty: 3, limit: 35 })).toEqual([
      { organizationId: ORG_A, propertyId: property('a1'), stage: 2, count: 3 },
    ])
  })
  describe('a park caused by background work', () => {
    it('leaves a requested review of a background-parked Organization eligible', () => {
      const result = plan({
        heads: [head(ORG_A, 'a1', 0), head(ORG_A, 'a2', 1), head(ORG_B, 'b1', 1)],
        excludedBackgroundOrganizationIds: [ORG_A],
        limit: 20,
      })

      expect(countsOf(result)).toEqual({ a1: 10, b1: 10 })
      expect(result.find((item) => item.organizationId === ORG_A)?.stage).toBe(0)
    })

    it('leaves a requested review of a background-parked Property eligible', () => {
      const result = plan({
        heads: [head(ORG_A, 'parked', 0), head(ORG_A, 'other', 1)],
        excludedBackgroundPropertyIds: [property('parked')],
        limit: 20,
      })

      expect(stageCountsOf(result)).toEqual({ 'parked@0': 10, 'other@1': 10 })
    })

    it("still plans a background-parked Property's requested review beside its Organization's history", () => {
      const result = plan({
        heads: [head(ORG_A, 'p1', 0), head(ORG_A, 'p1', 1), head(ORG_A, 'p2', 1)],
        excludedBackgroundPropertyIds: [property('p1')],
        limit: 20,
      })

      expect(stageCountsOf(result)).toEqual({ 'p1@0': 10, 'p2@1': 10 })
    })

    it('still drops the stage 1 and later heads of a background-parked scope', () => {
      const result = plan({
        heads: [head(ORG_A, 'a1', 1), head(ORG_A, 'a2', 3), head(ORG_B, 'b1', 2)],
        excludedBackgroundOrganizationIds: [ORG_A],
        excludedBackgroundPropertyIds: [property('b1')],
      })

      expect(result).toEqual([])
    })

    it('hands out only requested reviews while background is paused', () => {
      const result = plan({
        heads: [head(ORG_A, 'a1', 0), head(ORG_B, 'b1', 1), head(ORG_C, 'c1', 3)],
        backgroundPaused: true,
      })

      expect(countsOf(result)).toEqual({ a1: 10 })
    })

    it('does not set aside a requested review for an interactive park of its own scope', () => {
      const result = plan({
        heads: [head(ORG_A, 'a1', 0), head(ORG_A, 'a2', 0)],
        excludedPropertyIds: [property('a1')],
        excludedBackgroundOrganizationIds: [ORG_A],
      })

      expect(countsOf(result)).toEqual({ a2: 10 })
    })
  })

  describe('an interactive park', () => {
    it("leaves out only the Property's requested reviews, not its history", () => {
      const result = plan({
        heads: [head(ORG_A, 'p1', 0), head(ORG_A, 'p1', 1), head(ORG_A, 'p2', 1)],
        excludedInteractivePropertyIds: [property('p1')],
        limit: 20,
      })

      expect(stageCountsOf(result)).toEqual({ 'p1@1': 10, 'p2@1': 10 })
    })

    it("leaves another Property's requested review eligible", () => {
      const result = plan({
        heads: [head(ORG_A, 'p1', 0), head(ORG_A, 'p2', 0)],
        excludedInteractivePropertyIds: [property('p1')],
      })

      expect(stageCountsOf(result)).toEqual({ 'p2@0': 10 })
    })
  })

  describe('requested reviews and history are planned apart', () => {
    const interactive = { perProperty: 2, perOrganization: 4 }

    it('gives an Organization with a requested review both its interactive and its background slots', () => {
      const result = plan({
        heads: [
          head(ORG_A, 'p1', 0),
          head(ORG_A, 'p1', 1),
          head(ORG_A, 'p2', 1),
          head(ORG_A, 'p3', 1),
        ],
        limit: 35,
        perProperty: 31,
        perOrganization: 31,
        interactive,
      })

      expect(stageCountsOf(result)).toEqual({
        'p1@0': 2,
        'p1@1': 11,
        'p2@1': 10,
        'p3@1': 10,
      })
    })

    it("sets an Organization's history stage from its history alone", () => {
      const result = plan({
        heads: [head(ORG_A, 'p1', 0), head(ORG_A, 'p2', 2), head(ORG_A, 'p3', 3)],
        limit: 20,
        interactive,
      })

      expect(stageCountsOf(result)).toEqual({ 'p1@0': 2, 'p2@2': 10 })
    })

    it('plans requested reviews first when the limit is short', () => {
      const result = plan({
        heads: [head(ORG_A, 'p1', 0), head(ORG_A, 'p1', 1), head(ORG_B, 'b1', 1)],
        limit: 3,
        interactive,
      })

      expect(stageCountsOf(result)).toEqual({ 'p1@0': 2, 'p1@1': 1 })
    })

    it("starts an Organization's requested reviews from the interactive cursor", () => {
      const heads = [head(ORG_A, 'p1', 0), head(ORG_A, 'p2', 0), head(ORG_A, 'p3', 1)]

      const result = plan({
        heads,
        limit: 2,
        interactive: { ...interactive, propertyCursors: new Map([[ORG_A, 1]]) },
        propertyCursors: new Map([[ORG_A, 0]]),
      })

      expect(stageCountsOf(result)).toEqual({ 'p2@0': 1, 'p1@0': 1 })
      expect(result[0]?.propertyId).toBe(property('p2'))
    })
  })

  describe('the interactive lane has its own caps', () => {
    const interactive = { perProperty: 2, perOrganization: 3 }

    it('limits a requested review stage by the interactive caps, not the background ones', () => {
      const heads = [head(ORG_A, 'a1', 0), head(ORG_A, 'a2', 0), head(ORG_B, 'b1', 1)]

      const result = plan({ heads, limit: 20, perProperty: 10, interactive })

      expect(countsOf(result)).toEqual({ a1: 2, a2: 1, b1: 10 })
    })

    it('limits it by the interactive room, whatever background holds', () => {
      const heads = [head(ORG_A, 'a1', 0), head(ORG_A, 'a2', 0)]

      const result = plan({
        heads,
        interactive: {
          ...interactive,
          organizationRoom: new Map([[ORG_A, 1]]),
          propertyRoom: new Map([[property('a2'), 0]]),
        },
        // Full of background work: no effect on a requested review.
        organizationRoom: new Map([[ORG_A, 0]]),
        propertyRoom: new Map([[property('a1'), 0]]),
      })

      expect(countsOf(result)).toEqual({ a1: 1 })
    })

    it('stops handing out requested reviews at the interactive global room, across Organizations', () => {
      const heads = [
        head(ORG_A, 'a1', 0),
        head(ORG_A, 'a2', 0),
        head(ORG_B, 'b1', 0),
        head(ORG_B, 'b2', 0),
        head(ORG_C, 'c1', 0),
        head(ORG_C, 'c2', 0),
      ]

      const result = plan({
        heads,
        limit: 20,
        interactive: { ...interactive, globalRoom: 4 },
      })

      const total = result.reduce((sum, item) => sum + item.count, 0)
      expect(total).toBe(4)
    })

    it('leaves history out of the interactive global room', () => {
      const heads = [head(ORG_A, 'a1', 0), head(ORG_B, 'b1', 1)]

      const result = plan({
        heads,
        limit: 20,
        perProperty: 3,
        interactive: { ...interactive, globalRoom: 0 },
      })

      expect(countsOf(result)).toEqual({ b1: 3 })
    })

    it('leaves later stages to the background caps', () => {
      const result = plan({
        heads: [head(ORG_A, 'a1', 2)],
        perProperty: 7,
        interactive,
      })

      expect(countsOf(result)).toEqual({ a1: 7 })
    })
  })
})
