import { describe, expect, it } from 'vitest'
import {
  annualEligibility,
  classifyComment,
  comparisonSupport,
  countsOnlyCoverage,
  coverageByMonth,
  coverageWithin,
  guestVoiceCoverage,
  hasPendingWork,
  isFullyAssessed,
  isSettled,
  permitsAllClear,
  unknownComment,
  type ClassifiedReview,
  type CommentClassification,
  type CommentEvidence,
  type PeriodCoverage,
} from './guest-voice-coverage'

const OCTOBER = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' } as const

const STAR_ONLY = { kind: 'star_only' } as const
const ASSESSED = { kind: 'assessed' } as const
const PENDING = { kind: 'pending' } as const
const UNAVAILABLE = { kind: 'unavailable' } as const

function evidence(over: Partial<CommentEvidence> = {}): CommentEvidence {
  return {
    hasText: true,
    analysisSizeEligible: true,
    results: [],
    outcome: 'pending',
    conflicting: false,
    ...over,
  }
}

const READY = { status: 'ready', sameDay: true } as const
const FINAL = { status: 'unavailable', sameDay: true } as const

function reviews(
  classifications: readonly CommentClassification[],
  localDate = '2026-10-15',
): readonly ClassifiedReview[] {
  return classifications.map((classification, index) => ({
    reviewId: `r${index}`,
    localDate,
    classification,
  }))
}

function coverage(classifications: readonly CommentClassification[]): PeriodCoverage {
  return coverageWithin(reviews(classifications), OCTOBER)
}

/** Every live review is a comment or a rating; a known breakdown sums to the comments. */
function expectCountEquation(period: PeriodCoverage) {
  expect(period.textReviewCount + period.starOnlyCount).toBe(period.liveReviewCount)
  if (period.breakdown.status !== 'known') return
  expect(
    period.breakdown.analysedTextReviewCount +
      period.breakdown.pendingTextReviewCount +
      period.breakdown.unavailableTextReviewCount,
  ).toBe(period.textReviewCount)
}

describe('classifyComment', () => {
  it('leaves a review with only stars out of every comment count', () => {
    expect(classifyComment(evidence({ hasText: false, results: [READY] }))).toEqual(
      STAR_ONLY,
    )
  })

  it('assesses a comment with a ready result for its exact version and day', () => {
    expect(classifyComment(evidence({ results: [READY], outcome: 'recorded' }))).toEqual(
      ASSESSED,
    )
    // Newer work owed since Review was read does not unsettle the version it counted.
    expect(classifyComment(evidence({ results: [READY], outcome: 'pending' }))).toEqual(
      ASSESSED,
    )
    // A ready result needs no size decision to be counted.
    expect(
      classifyComment(evidence({ results: [READY], analysisSizeEligible: null })),
    ).toEqual(ASSESSED)
  })

  it('makes a proved size refusal or a final result unavailable', () => {
    expect(
      classifyComment(evidence({ analysisSizeEligible: false, outcome: 'pending' })),
    ).toEqual(UNAVAILABLE)
    expect(
      classifyComment(
        evidence({ results: [FINAL], analysisSizeEligible: null, outcome: 'recorded' }),
      ),
    ).toEqual(UNAVAILABLE)
  })

  it('counts owed work as pending and a final settlement as unavailable', () => {
    expect(classifyComment(evidence({ outcome: 'pending' }))).toEqual(PENDING)
    expect(classifyComment(evidence({ outcome: 'unavailable' }))).toEqual(UNAVAILABLE)
  })

  it('cannot place a comment the store did not prove', () => {
    expect(classifyComment(evidence({ outcome: 'unknown' }))).toEqual(
      unknownComment('check_failed'),
    )
    expect(classifyComment(evidence({ outcome: null }))).toEqual(
      unknownComment('check_failed'),
    )
  })

  it('cannot tell an oversized comment from owed work without a size decision', () => {
    for (const analysisSizeEligible of [null, undefined]) {
      expect(classifyComment(evidence({ analysisSizeEligible }))).toEqual(
        unknownComment('size_unknown'),
      )
    }
  })

  it('refuses contradictory records instead of picking one', () => {
    const contradiction = unknownComment('contradiction')
    expect(classifyComment(evidence({ results: [READY, FINAL] }))).toEqual(contradiction)
    expect(
      classifyComment(evidence({ results: [{ status: 'ready', sameDay: false }] })),
    ).toEqual(contradiction)
    expect(
      classifyComment(evidence({ results: [READY], outcome: 'unavailable' })),
    ).toEqual(contradiction)
    expect(classifyComment(evidence({ results: [READY], outcome: 'unknown' }))).toEqual(
      contradiction,
    )
    // The store says a result is recorded, yet none matches this version and day.
    expect(classifyComment(evidence({ outcome: 'recorded' }))).toEqual(contradiction)
    expect(classifyComment(evidence({ results: [READY], conflicting: true }))).toEqual(
      contradiction,
    )
  })
})

describe('coverageWithin', () => {
  it('has a known, empty breakdown for a period without reviews', () => {
    const period = coverage([])

    expect(period).toEqual({
      ...OCTOBER,
      liveReviewCount: 0,
      textReviewCount: 0,
      starOnlyCount: 0,
      breakdown: {
        status: 'known',
        analysedTextReviewCount: 0,
        pendingTextReviewCount: 0,
        unavailableTextReviewCount: 0,
      },
    })
    expectCountEquation(period)
  })

  it('counts ratings without comments beside an empty comment breakdown', () => {
    const period = coverage([STAR_ONLY, STAR_ONLY, STAR_ONLY])

    expect(period.liveReviewCount).toBe(3)
    expect(period.textReviewCount).toBe(0)
    expect(period.starOnlyCount).toBe(3)
    expect(period.breakdown).toMatchObject({
      status: 'known',
      analysedTextReviewCount: 0,
    })
    expectCountEquation(period)
  })

  it('sums a mixed breakdown to the comments, ratings apart', () => {
    const period = coverage([
      ASSESSED,
      ASSESSED,
      PENDING,
      UNAVAILABLE,
      STAR_ONLY,
      STAR_ONLY,
    ])

    expect(period.liveReviewCount).toBe(6)
    expect(period.textReviewCount).toBe(4)
    expect(period.breakdown).toEqual({
      status: 'known',
      analysedTextReviewCount: 2,
      pendingTextReviewCount: 1,
      unavailableTextReviewCount: 1,
    })
    expectCountEquation(period)
  })

  it('counts an assessed comment that names no issue as assessed', () => {
    // Mentions never enter the rule: a comment that raised nothing was still read.
    const period = coverage([ASSESSED, ASSESSED])

    expect(period.breakdown).toMatchObject({ analysedTextReviewCount: 2 })
    expect(isFullyAssessed(period)).toBe(true)
    expectCountEquation(period)
  })

  it('settles a period whose every comment is unavailable, with nothing assessed', () => {
    const period = coverage([UNAVAILABLE, UNAVAILABLE, STAR_ONLY])

    expect(period.breakdown).toEqual({
      status: 'known',
      analysedTextReviewCount: 0,
      pendingTextReviewCount: 0,
      unavailableTextReviewCount: 2,
    })
    expect(isSettled(period)).toBe(true)
    expect(isFullyAssessed(period)).toBe(false)
    expectCountEquation(period)
  })

  it('reports the first reason when comments cannot be placed', () => {
    expect(
      coverage([
        ASSESSED,
        unknownComment('size_unknown'),
        unknownComment('contradiction'),
      ]).breakdown,
    ).toEqual({ status: 'unknown', reason: 'contradiction' })
    expect(
      coverage([unknownComment('contradiction'), unknownComment('check_failed')])
        .breakdown,
    ).toEqual({ status: 'unknown', reason: 'check_failed' })
    expect(
      coverage([unknownComment('check_failed'), unknownComment('starting')]).breakdown,
    ).toEqual({ status: 'unknown', reason: 'starting' })
  })

  it('keeps proved counts when the breakdown is unknown', () => {
    const period = coverage([ASSESSED, unknownComment('size_unknown'), STAR_ONLY])

    expect(period).toMatchObject({
      liveReviewCount: 3,
      textReviewCount: 2,
      starOnlyCount: 1,
      breakdown: { status: 'unknown', reason: 'size_unknown' },
    })
    expectCountEquation(period)
  })

  it('counts only the reviews on the period’s days, both ends included', () => {
    const period = coverageWithin(
      [
        { reviewId: 'before', localDate: '2026-09-30', classification: PENDING },
        { reviewId: 'first', localDate: '2026-10-01', classification: ASSESSED },
        { reviewId: 'last', localDate: '2026-10-31', classification: ASSESSED },
        { reviewId: 'after', localDate: '2026-11-01', classification: PENDING },
      ],
      OCTOBER,
    )

    expect(period.textReviewCount).toBe(2)
    expect(isFullyAssessed(period)).toBe(true)
  })
})

describe('coverageByMonth', () => {
  it('counts each month from the same classifications, in the order given', () => {
    const months = [
      { startLocalDate: '2026-09-15', endLocalDate: '2026-09-30', label: 'September' },
      { startLocalDate: '2026-10-01', endLocalDate: '2026-10-14', label: 'October' },
    ]
    const classified: readonly ClassifiedReview[] = [
      { reviewId: 'a', localDate: '2026-09-14', classification: PENDING },
      { reviewId: 'b', localDate: '2026-09-15', classification: ASSESSED },
      { reviewId: 'c', localDate: '2026-10-02', classification: UNAVAILABLE },
      { reviewId: 'd', localDate: '2026-10-03', classification: STAR_ONLY },
    ]

    const [september, october] = coverageByMonth(classified, months)

    expect(september?.label).toBe('September')
    expect(september?.coverage).toMatchObject({
      startLocalDate: '2026-09-15',
      endLocalDate: '2026-09-30',
      liveReviewCount: 1,
      breakdown: { status: 'known', analysedTextReviewCount: 1 },
    })
    expect(october?.coverage).toMatchObject({
      liveReviewCount: 2,
      textReviewCount: 1,
      starOnlyCount: 1,
      breakdown: { status: 'known', unavailableTextReviewCount: 1 },
    })
  })
})

describe('countsOnlyCoverage', () => {
  const rows = [
    { localDate: '2026-10-02', hasText: true },
    { localDate: '2026-10-03', hasText: false },
    { localDate: '2026-11-03', hasText: true },
  ]

  it('keeps the proved counts and makes every comment unknown for one reason', () => {
    expect(countsOnlyCoverage(rows, OCTOBER, 'starting')).toEqual({
      ...OCTOBER,
      liveReviewCount: 2,
      textReviewCount: 1,
      starOnlyCount: 1,
      breakdown: { status: 'unknown', reason: 'starting' },
    })
  })

  it('still knows that a period without comments has nothing to assess', () => {
    const period = countsOnlyCoverage([rows[1]!], OCTOBER, 'check_failed')

    expect(period.breakdown.status).toBe('known')
    expect(isSettled(period)).toBe(true)
    expect(permitsAllClear(period, 0)).toBe(false)
  })
})

describe('annualEligibility', () => {
  it('gives the total only when the whole year was read', () => {
    expect(annualEligibility({ commentsRead: 10, coversYear: true })).toEqual({
      status: 'qualified',
      textReviewCount: 10,
    })
    expect(annualEligibility({ commentsRead: 9, coversYear: true })).toEqual({
      status: 'below_ten',
      textReviewCount: 9,
    })
    expect(annualEligibility({ commentsRead: 0, coversYear: true })).toEqual({
      status: 'below_ten',
      textReviewCount: 0,
    })
  })

  it('lets ten comments in fewer days qualify, and never counts a part of the year', () => {
    expect(annualEligibility({ commentsRead: 10, coversYear: false })).toEqual({
      status: 'qualified',
      textReviewCount: null,
    })
    expect(annualEligibility({ commentsRead: 9, coversYear: false })).toEqual({
      status: 'unknown',
    })
  })
})

describe('settlement and the all-clear', () => {
  it('waits only on a known breakdown with work owed', () => {
    expect(hasPendingWork(coverage([ASSESSED, PENDING]))).toBe(true)
    expect(isSettled(coverage([ASSESSED, PENDING]))).toBe(false)
    expect(hasPendingWork(coverage([PENDING, unknownComment('check_failed')]))).toBe(
      false,
    )
    expect(isSettled(coverage([PENDING, unknownComment('check_failed')]))).toBe(false)
    expect(isSettled(coverage([]))).toBe(true)
  })

  it('says nothing serious only when every comment was assessed', () => {
    expect(permitsAllClear(coverage([ASSESSED, ASSESSED, STAR_ONLY]), 0)).toBe(true)
    expect(permitsAllClear(coverage([ASSESSED, ASSESSED]), 1)).toBe(false)
  })

  it('keeps a settled gap from reading as all clear', () => {
    const gap = coverage([ASSESSED, UNAVAILABLE])

    expect(isSettled(gap)).toBe(true)
    expect(permitsAllClear(gap, 0)).toBe(false)
  })

  it('has no all-clear without comments or with an unknown breakdown', () => {
    expect(permitsAllClear(coverage([STAR_ONLY]), 0)).toBe(false)
    expect(permitsAllClear(coverage([]), 0)).toBe(false)
    expect(permitsAllClear(coverage([ASSESSED, unknownComment('size_unknown')]), 0)).toBe(
      false,
    )
  })
})

describe('comparisonSupport', () => {
  const whole = coverage([ASSESSED, ASSESSED])

  it('supports a change only with both periods read whole and fully assessed', () => {
    expect(
      comparisonSupport(whole, { status: 'covered', coverage: coverage([ASSESSED]) }),
    ).toEqual({ status: 'supported' })
  })

  it('never compares against a year that was not read', () => {
    expect(comparisonSupport(whole, { status: 'not_covered' })).toEqual({
      status: 'withheld',
      reason: 'not_covered',
    })
  })

  it('never compares against an empty or ratings-only year', () => {
    for (const baseline of [coverage([]), coverage([STAR_ONLY, STAR_ONLY])]) {
      expect(comparisonSupport(whole, { status: 'covered', coverage: baseline })).toEqual(
        {
          status: 'withheld',
          reason: 'comparison_empty',
        },
      )
    }
  })

  it('never compares against a year with a gap, settled or not', () => {
    for (const baseline of [
      coverage([ASSESSED, UNAVAILABLE]),
      coverage([ASSESSED, PENDING]),
      coverage([ASSESSED, unknownComment('check_failed')]),
    ]) {
      expect(comparisonSupport(whole, { status: 'covered', coverage: baseline })).toEqual(
        {
          status: 'withheld',
          reason: 'comparison_incomplete',
        },
      )
    }
  })

  it('names the selected side first when both have gaps', () => {
    const baseline = { status: 'covered', coverage: coverage([PENDING]) } as const

    expect(comparisonSupport(coverage([ASSESSED, PENDING]), baseline)).toEqual({
      status: 'withheld',
      reason: 'selected_incomplete',
    })
    expect(comparisonSupport(coverage([STAR_ONLY]), baseline)).toEqual({
      status: 'withheld',
      reason: 'selected_empty',
    })
  })
})

describe('guestVoiceCoverage', () => {
  const annual = { status: 'qualified', textReviewCount: 12 } as const

  it('carries the selection, the comparison year and the annual answer apart', () => {
    const selected = coverage([ASSESSED])
    const comparison = coverage([ASSESSED, ASSESSED])

    expect(guestVoiceCoverage({ selected, comparison, annual })).toEqual({
      selected,
      comparison: { status: 'covered', coverage: comparison },
      comparisonSupport: { status: 'supported' },
      annual,
    })
  })

  it('withholds a change when the comparison year was not read', () => {
    const result = guestVoiceCoverage({
      selected: coverage([ASSESSED]),
      comparison: null,
      annual: { status: 'unknown' },
    })

    expect(result.comparison).toEqual({ status: 'not_covered' })
    expect(result.comparisonSupport).toEqual({
      status: 'withheld',
      reason: 'not_covered',
    })
    expect(result.annual).toEqual({ status: 'unknown' })
  })
})
