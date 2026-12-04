import { describe, expect, it } from 'vitest'
import { reviewVersionKey, joinPeriod, joinWindows } from './guest-voice-v2-join.server'
import type { GuestVoiceReview } from './guest-voice-v2-facts.contracts'

const PERIOD = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' } as const

function counted(
  id: string,
  localDate: string,
  over: Partial<{
    revision: number
    sequence: number
    hasText: boolean
    rating: 1 | 2 | 3 | 4 | 5
  }> = {},
) {
  return {
    reviewId: id as never,
    sourceRevision: over.revision ?? 1,
    analysisSequence: over.sequence ?? 1,
    localDate,
    hasText: over.hasText ?? true,
    rating: over.rating ?? (5 as const),
  }
}

function analysed(
  id: string,
  localDate: string,
  over: Partial<GuestVoiceReview> = {},
): GuestVoiceReview {
  return {
    reviewId: id,
    sourceEpoch: 0,
    sourceRevision: 1,
    analysisSequence: 1,
    localDate,
    rating: 5,
    urgentReason: null,
    namesAPerson: false,
    mentions: [],
    ...over,
  }
}

describe('reviewVersionKey', () => {
  it('names a review by its id, revision and analysis sequence', () => {
    expect(
      reviewVersionKey({ reviewId: 'r', sourceRevision: 2, analysisSequence: 3 }),
    ).toBe('r:2:3')
  })
})

describe('joinPeriod', () => {
  it('counts a review when Review and the analysis agree on its version and day', () => {
    const joined = joinPeriod(
      PERIOD,
      [
        counted('a', '2026-10-05', { rating: 2 }),
        counted('b', '2026-10-06', { hasText: false }),
      ],
      [analysed('a', '2026-10-05', { rating: 2 })],
      [],
    )

    expect(joined.analysed.map((review) => review.reviewId)).toEqual(['a'])
    expect(joined.population).toEqual({ stars: [0, 1, 0, 0, 1], textReviews: 1 })
    expect(joined.awaitingAnalysis).toBe(0)
  })

  it('does not count an analysis of a version Review no longer holds, or of another day', () => {
    const joined = joinPeriod(
      PERIOD,
      [counted('a', '2026-10-05', { revision: 2 }), counted('b', '2026-10-06')],
      [
        analysed('a', '2026-10-05', { sourceRevision: 1 }),
        analysed('b', '2026-10-07'),
        analysed('gone', '2026-10-08'),
      ],
      [],
    )

    expect(joined.analysed).toEqual([])
    // Both reviews with text still wait for an analysis of what they say now.
    expect(joined.awaitingAnalysis).toBe(2)
  })

  it('leaves the days outside the period to the other period', () => {
    const joined = joinPeriod(
      PERIOD,
      [
        counted('a', '2026-09-30'),
        counted('b', '2026-10-01'),
        counted('c', '2026-11-01'),
      ],
      [
        analysed('a', '2026-09-30'),
        analysed('b', '2026-10-01'),
        analysed('c', '2026-11-01'),
      ],
      [],
    )

    expect(joined.analysed.map((review) => review.reviewId)).toEqual(['b'])
    expect(joined.population.textReviews).toBe(1)
  })

  it('does not wait on a review the analysis could not read', () => {
    const joined = joinPeriod(
      PERIOD,
      [counted('a', '2026-10-05'), counted('b', '2026-10-06')],
      [analysed('a', '2026-10-05')],
      [
        {
          reviewId: 'b',
          sourceRevision: 1,
          analysisSequence: 1,
          localDate: '2026-10-06',
        },
      ],
    )

    expect(joined.awaitingAnalysis).toBe(0)
    expect(joined.analysed).toHaveLength(1)
  })

  it('does not wait on a terminal exclusion with no analysis row', () => {
    const joined = joinWindows({
      window: PERIOD,
      before: null,
      population: [counted('unsupported', '2026-10-05')],
      facts: {
        reviews: [],
        unavailable: [
          {
            reviewId: 'unsupported',
            analysisSequence: 1,
            sourceRevision: null,
            localDate: null,
          },
        ],
      },
    })
    expect(joined.now.awaitingAnalysis).toBe(0)
    expect(joined.now.analysed).toEqual([])
    expect(joined.windowProvisional).toBe(false)
  })

  it('does not let an old terminal exclusion settle a newer sequence or another review', () => {
    const joined = joinPeriod(
      PERIOD,
      [
        counted('unsupported', '2026-10-05', { sequence: 2 }),
        counted('waiting', '2026-10-06'),
      ],
      [],
      [
        {
          reviewId: 'unsupported',
          analysisSequence: 1,
          sourceRevision: null,
          localDate: null,
        },
      ],
    )
    expect(joined.awaitingAnalysis).toBe(2)
  })

  it('does not wait on a review with only stars', () => {
    const joined = joinPeriod(
      PERIOD,
      [counted('a', '2026-10-05', { hasText: false })],
      [],
      [],
    )

    expect(joined.awaitingAnalysis).toBe(0)
    expect(joined.population).toEqual({ stars: [0, 0, 0, 0, 1], textReviews: 0 })
  })
})

describe('joinWindows', () => {
  const BEFORE = { startLocalDate: '2026-09-01', endLocalDate: '2026-09-30' } as const
  function windows(
    over: Readonly<{
      before?: typeof BEFORE | null
      analysedIds?: readonly string[]
      /** Reviews Review counted outside the two periods. */
      olderPopulation?: ReturnType<typeof counted>[]
    }> = {},
  ) {
    const analysedIds = over.analysedIds ?? ['a', 'b']
    return joinWindows({
      window: PERIOD,
      before: over.before === undefined ? BEFORE : over.before,
      population: [
        counted('a', '2026-10-05'),
        counted('b', '2026-09-12'),
        ...(over.olderPopulation ?? []),
      ],
      facts: {
        reviews: [
          ...(analysedIds.includes('a') ? [analysed('a', '2026-10-05')] : []),
          ...(analysedIds.includes('b') ? [analysed('b', '2026-09-12')] : []),
        ],
        unavailable: [],
      },
    })
  }

  it('joins the window and the period before it, each from its own days', () => {
    const joined = windows()

    expect(joined.now.analysed.map((review) => review.reviewId)).toEqual(['a'])
    expect(joined.earlier?.analysed.map((review) => review.reviewId)).toEqual(['b'])
    expect(joined.windowProvisional).toBe(false)
    expect(joined.comparisonProvisional).toBe(false)
  })

  it('has no earlier period where the year before the window is too much to read', () => {
    const joined = windows({ before: null })

    expect(joined.earlier).toBeNull()
    expect(joined.windowProvisional).toBe(false)
    expect(joined.comparisonProvisional).toBe(false)
  })

  it('has no earlier period to wait on, so only the window can hold a comparison back', () => {
    const joined = windows({ before: null, analysedIds: ['b'] })

    expect(joined.windowProvisional).toBe(true)
    expect(joined.comparisonProvisional).toBe(true)
  })

  it('is provisional in both ways while a review with text in the window waits', () => {
    const joined = windows({ analysedIds: ['b'] })

    expect(joined.windowProvisional).toBe(true)
    expect(joined.comparisonProvisional).toBe(true)
  })

  it('holds back only the comparison while a review in the period before waits', () => {
    const joined = windows({ analysedIds: ['a'] })

    expect(joined.windowProvisional).toBe(false)
    expect(joined.comparisonProvisional).toBe(true)
  })

  it('is not provisional for reviews that wait outside both periods', () => {
    // History is analysed by age stage, so the reviews behind the period before
    // the window are the last to settle and none of these figures reads them.
    const joined = windows({ olderPopulation: [counted('old', '2025-03-14')] })

    expect(joined.windowProvisional).toBe(false)
    expect(joined.comparisonProvisional).toBe(false)
  })
})
