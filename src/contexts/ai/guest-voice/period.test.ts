import { describe, expect, it } from 'vitest'
import {
  buildCountsOnlyGuestVoicePeriod,
  buildGuestVoicePeriod,
  buildInteractiveGuestVoicePeriod,
  guestVoicePeriod,
  interactiveFactsRequest,
  interactiveWindows,
  type InteractivePeriodFacts,
} from './period.server'
import { input, review, population, groups } from './guest-voice-v2.test-fixtures'
import type {
  PopulationChoice,
  SelectedPopulation,
} from './guest-voice-v2-population.server'
import type {
  GuestVoiceCandidateOutcome,
  GuestVoiceFactsRead,
} from './ai-guest-voice-facts.port.server'
import type { GuestVoiceReview } from './guest-voice-v2-facts.contracts'

const current = review(1, { localDate: '2026-10-15' })
const earlier = review(2, { localDate: '2026-07-31' })
const choice: PopulationChoice = {
  window: '90d',
  startLocalDate: '2026-08-02',
  coveredStartLocalDate: '2025-08-02',
  reviews: population([current, earlier]),
  hasBaseline: true,
  enough: true,
}
const facts: GuestVoiceFactsRead = {
  coverage: {
    expectedAnalysisCount: 2,
    settledAnalysisCount: 2,
    awaitingAnalysisCount: 0,
  },
  reviews: [current, earlier],
  unavailable: [],
  groups: [...groups.values()],
}

describe('Guest voice page and summary periods', () => {
  it('uses the preceding year as the baseline and shifts both windows for last week', () => {
    expect(guestVoicePeriod(choice, '2026-10-30')).toEqual({
      window: { startLocalDate: '2026-08-02', endLocalDate: '2026-10-30' },
      before: { startLocalDate: '2025-08-02', endLocalDate: '2026-08-01' },
    })
    expect(guestVoicePeriod(choice, '2026-10-30', 7)).toEqual({
      window: { startLocalDate: '2026-07-26', endLocalDate: '2026-10-23' },
      before: { startLocalDate: '2025-07-26', endLocalDate: '2026-07-25' },
    })
  })

  it('builds the same counted page for the page reader and the summary', () => {
    expect(
      buildGuestVoicePeriod(
        'property',
        choice,
        facts,
        guestVoicePeriod(choice, '2026-10-30'),
      ),
    ).toEqual(input([current], { baseline: [earlier] }))
  })

  it('never invents a baseline for a truncated population', () => {
    const truncated = { ...choice, hasBaseline: false }
    const period = guestVoicePeriod(truncated, '2026-10-30')
    expect(period.before).toBeNull()
    expect(buildGuestVoicePeriod('property', truncated, facts, period).baseline).toEqual(
      [],
    )
  })

  it('withholds stale revisions and marks unsettled current reviews provisional', () => {
    const stale = { ...facts, reviews: [{ ...current, sourceRevision: 2 }, earlier] }
    const built = buildGuestVoicePeriod(
      'property',
      choice,
      stale,
      guestVoicePeriod(choice, '2026-10-30'),
    )
    expect(built.current).toEqual([])
    expect(built.population.textReviews).toBe(1)
    expect(built.windowProvisional).toBe(true)
    expect(built.comparisonProvisional).toBe(true)
  })

  it('ignores Review’s size decision, as before the interactive read', () => {
    const period = guestVoicePeriod(choice, '2026-10-30')
    const before = buildGuestVoicePeriod('property', choice, facts, period)
    for (const analysisSizeEligible of [false, null]) {
      const sized = {
        ...choice,
        reviews: choice.reviews.map((row) => ({ ...row, analysisSizeEligible })),
      }
      const after = buildGuestVoicePeriod('property', sized, facts, period)

      expect({ ...after, currentPopulation: before.currentPopulation }).toEqual(before)
    }
  })
})

describe('interactive Guest voice periods', () => {
  const END = '2026-10-30'
  const SELECTED = { startLocalDate: '2026-10-01', endLocalDate: END } as const
  const COMPARISON = { startLocalDate: '2025-10-01', endLocalDate: '2026-09-30' } as const

  /** Review's rows for analysed reviews, each within the size limits. */
  function live(reviews: readonly GuestVoiceReview[]) {
    return population(reviews).map((row) => ({ ...row, analysisSizeEligible: true }))
  }

  function starOnly(n: number, localDate: string) {
    return { ...live([review(n, { localDate })])[0]!, hasText: false, rating: 4 as const }
  }

  /** A 30-day selection ending on END, read with the year before it. */
  function selection(
    reviews: SelectedPopulation['reviews'],
    over: Partial<SelectedPopulation> = {},
  ): SelectedPopulation {
    return {
      status: 'selected',
      window: '30d',
      selected: SELECTED,
      eligibilityYear: { startLocalDate: '2025-10-31', endLocalDate: END },
      comparison: COMPARISON,
      annual: { status: 'qualified', textReviewCount: 12 },
      coveredStartLocalDate: '2024-10-31',
      reviews,
      ...over,
    }
  }

  function readable(
    reviews: readonly GuestVoiceReview[],
    outcomes: Readonly<Record<string, GuestVoiceCandidateOutcome>>,
  ): InteractivePeriodFacts {
    return {
      status: 'readable',
      reviews,
      unavailable: [],
      groups: [...groups.values()],
      outcomes: new Map(Object.entries(outcomes)),
    }
  }

  function recorded(reviews: readonly GuestVoiceReview[]) {
    return Object.fromEntries(reviews.map((fact) => [fact.reviewId, 'recorded' as const]))
  }

  function build(population: SelectedPopulation, facts: InteractivePeriodFacts) {
    return buildInteractiveGuestVoicePeriod({
      propertyId: 'property',
      population,
      windows: interactiveWindows(population),
      facts,
    })
  }

  const firstDay = review(11, { localDate: '2026-10-01' })
  const lastDayBefore = review(12, { localDate: '2026-09-30' })
  const comparisonStart = review(13, { localDate: '2025-10-01' })
  const beforeEverything = review(14, { localDate: '2025-09-30' })
  const boundaries = [firstDay, lastDayBefore, comparisonStart, beforeEverything]

  it('draws the selection, the year before it and the facts read from one snapshot', () => {
    const population = selection(live(boundaries))
    const windows = interactiveWindows(population)

    expect(windows).toEqual({
      selected: SELECTED,
      comparison: COMPARISON,
      history: null,
      facts: { startLocalDate: '2025-10-01', endLocalDate: END },
    })
    expect(interactiveFactsRequest(population, windows)).toEqual({
      period: windows.facts,
      candidates: [firstDay, lastDayBefore, comparisonStart].map((fact) => ({
        reviewId: fact.reviewId,
        sourceRevision: fact.sourceRevision,
        analysisSequence: fact.analysisSequence,
      })),
    })
  })

  it('counts each boundary day in its own period and none outside them', () => {
    const built = build(
      selection(live(boundaries)),
      readable(boundaries, recorded([firstDay, lastDayBefore, comparisonStart])),
    )

    expect(built.build.current).toEqual([firstDay])
    expect(built.build.baseline).toEqual([lastDayBefore, comparisonStart])
    expect(built.coverage.selected.textReviewCount).toBe(1)
    expect(built.coverage.comparison).toMatchObject({
      status: 'covered',
      coverage: { ...COMPARISON, textReviewCount: 2 },
    })
    expect(built.coverage.comparisonSupport).toEqual({ status: 'supported' })
    expect(built.build).toMatchObject({
      propertyId: 'property',
      window: '30d',
      ...SELECTED,
      windowProvisional: false,
      comparisonProvisional: false,
    })
    expect(built.build.groups).toEqual(groups)
  })

  it('carries twelve calendar months of history when the read holds them', () => {
    const march = review(21, { localDate: '2026-03-10' })
    const population = selection(live([firstDay, march]))
    const windows = interactiveWindows(population, { withHistory: true })

    const built = buildInteractiveGuestVoicePeriod({
      propertyId: 'property',
      population,
      windows,
      facts: readable([firstDay, march], recorded([firstDay, march])),
    })

    expect(windows.history).toEqual({
      startLocalDate: '2025-11-01',
      endLocalDate: END,
      span: 'twelve_months',
    })
    expect(windows.facts.startLocalDate).toBe('2025-10-01')
    expect(built.history?.span).toBe('twelve_months')
    expect(built.history?.months.map((month) => month.month)).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
    ])
    expect(built.history?.months[4]?.coverage).toMatchObject({
      textReviewCount: 1,
      breakdown: { status: 'known', analysedTextReviewCount: 1 },
    })
    expect(built.history?.months[11]).toMatchObject({ partialEnd: true })
    expect(built.history?.analysed).toEqual([firstDay, march])
    expect(built.selected.months).toHaveLength(1)
    expect(built.selected.months[0]?.coverage.textReviewCount).toBe(1)
  })

  it('claims no comparison and keeps history to the selection when the year was not read', () => {
    const quarter = { startLocalDate: '2026-08-02', endLocalDate: END }
    const august = review(31, { localDate: '2026-08-02' })
    const population = selection(live([august, firstDay]), {
      window: '90d',
      selected: quarter,
      comparison: null,
      annual: { status: 'unknown' },
      coveredStartLocalDate: '2026-08-02',
    })
    const windows = interactiveWindows(population, { withHistory: true })

    const built = buildInteractiveGuestVoicePeriod({
      propertyId: 'property',
      population,
      windows,
      facts: readable([august, firstDay], recorded([august, firstDay])),
    })

    expect(windows).toEqual({
      selected: quarter,
      comparison: null,
      history: { ...quarter, span: 'window_only' },
      facts: quarter,
    })
    expect(built.coverage.comparison).toEqual({ status: 'not_covered' })
    expect(built.coverage.comparisonSupport).toEqual({
      status: 'withheld',
      reason: 'not_covered',
    })
    expect(built.coverage.annual).toEqual({ status: 'unknown' })
    expect(built.build.baseline).toEqual([])
    expect(built.build.windowProvisional).toBe(false)
    expect(built.build.comparisonProvisional).toBe(true)
    expect(built.history?.months.map((month) => month.month)).toEqual([
      '2026-08',
      '2026-09',
      '2026-10',
    ])
  })

  it('holds back only the comparison while the year before still has work', () => {
    const owed = review(41, { localDate: '2026-05-05' })
    const built = build(
      selection(live([firstDay, lastDayBefore, owed])),
      readable([firstDay, lastDayBefore], {
        ...recorded([firstDay, lastDayBefore]),
        [owed.reviewId]: 'pending',
      }),
    )

    expect(built.build.windowProvisional).toBe(false)
    expect(built.build.comparisonProvisional).toBe(true)
    expect(built.coverage.comparisonSupport).toEqual({
      status: 'withheld',
      reason: 'comparison_incomplete',
    })
    expect(built.build.baseline).toEqual([lastDayBefore])
  })

  it('settles the selection once its last comment is final, gap and all', () => {
    const late = review(51, { localDate: '2026-10-20' })
    const population = selection(live([firstDay, late, lastDayBefore]))
    const analysed = [firstDay, lastDayBefore]

    const waiting = build(
      population,
      readable(analysed, { ...recorded(analysed), [late.reviewId]: 'pending' }),
    )
    const settled = build(
      population,
      readable(analysed, { ...recorded(analysed), [late.reviewId]: 'unavailable' }),
    )

    expect(waiting.build.windowProvisional).toBe(true)
    expect(waiting.coverage.selected.breakdown).toMatchObject({
      pendingTextReviewCount: 1,
    })
    expect(settled.build.windowProvisional).toBe(false)
    expect(settled.coverage.selected.breakdown).toEqual({
      status: 'known',
      analysedTextReviewCount: 1,
      pendingTextReviewCount: 0,
      unavailableTextReviewCount: 1,
    })
    // A settled gap still withholds a change.
    expect(settled.build.comparisonProvisional).toBe(true)
    expect(settled.coverage.comparisonSupport).toEqual({
      status: 'withheld',
      reason: 'selected_incomplete',
    })
    expect(settled.build.current).toEqual([firstDay])
  })

  it('keeps proved counts and no figures while the analysis cannot be read', () => {
    const population = selection(
      live([firstDay, lastDayBefore]).concat(starOnly(61, '2026-10-02')),
    )

    const built = buildCountsOnlyGuestVoicePeriod({
      propertyId: 'property',
      population,
      windows: interactiveWindows(population),
      reason: 'starting',
    })

    expect(built.coverage.selected).toEqual({
      ...SELECTED,
      liveReviewCount: 2,
      textReviewCount: 1,
      starOnlyCount: 1,
      breakdown: { status: 'unknown', reason: 'starting' },
    })
    expect(built.build).toMatchObject({
      windowProvisional: true,
      comparisonProvisional: true,
      current: [],
      baseline: [],
      population: { stars: [0, 1, 0, 1, 0], textReviews: 1 },
    })
    expect(built.build.groups.size).toBe(0)
    expect(built.build.currentPopulation).toHaveLength(2)
  })
})
