import { describe, expect, it } from 'vitest'
import {
  interactiveFactsCandidates,
  joinInteractive,
  joinPeriod,
  joinWindows,
  reviewVersionKey,
  type ClassifiedPeriod,
  type InteractiveFactsSource,
  type InteractiveJoinFacts,
} from './guest-voice-v2-join.server'
import type { GuestVoiceReview } from './guest-voice-v2-facts.contracts'
import type { GuestVoiceCandidateOutcome } from './ai-guest-voice-facts.port.server'

const PERIOD = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' } as const

function counted(
  id: string,
  localDate: string,
  over: Partial<{
    revision: number
    sequence: number
    hasText: boolean
    rating: 1 | 2 | 3 | 4 | 5
    /** Review's size decision; within the limits unless a test says otherwise. */
    sizeEligible: boolean | null | undefined
  }> = {},
) {
  return {
    reviewId: id as never,
    sourceRevision: over.revision ?? 1,
    analysisSequence: over.sequence ?? 1,
    localDate,
    hasText: over.hasText ?? true,
    rating: over.rating ?? (5 as const),
    analysisSizeEligible: 'sizeEligible' in over ? over.sizeEligible : true,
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

describe('joinInteractive', () => {
  const SELECTED = PERIOD
  const COMPARISON = { startLocalDate: '2025-10-01', endLocalDate: '2026-09-30' } as const

  function readable(
    over: Partial<{
      reviews: readonly GuestVoiceReview[]
      unavailable: InteractiveJoinFacts['unavailable']
      outcomes: Readonly<Record<string, GuestVoiceCandidateOutcome>>
    }> = {},
  ): InteractiveFactsSource {
    return {
      status: 'readable',
      facts: {
        reviews: over.reviews ?? [],
        unavailable: over.unavailable ?? [],
        outcomes: new Map(Object.entries(over.outcomes ?? {})),
      },
    }
  }

  function finalResult(id: string, localDate: string, revision = 1, sequence = 1) {
    return {
      reviewId: id,
      sourceRevision: revision,
      analysisSequence: sequence,
      localDate,
    }
  }

  /** The review ids of a period, by how each was classified. */
  function byKind(period: ClassifiedPeriod) {
    const of = (kind: string) =>
      period.reviews
        .filter((review) => review.classification.kind === kind)
        .map((review) => review.reviewId)
    return {
      assessed: of('assessed'),
      pending: of('pending'),
      unavailable: of('unavailable'),
      unknown: of('unknown'),
      starOnly: of('star_only'),
    }
  }

  it('classifies every current review once and counts each period from its own days', () => {
    const facts = [analysed('a', '2026-10-05'), analysed('b', '2026-03-12')]
    const join = joinInteractive(
      [
        counted('a', '2026-10-05'),
        counted('b', '2026-03-12'),
        counted('c', '2026-10-06'),
        counted('d', '2026-03-13'),
        counted('e', '2026-10-07', { hasText: false, rating: 2 }),
      ],
      readable({
        reviews: facts,
        outcomes: { a: 'recorded', b: 'recorded', c: 'pending', d: 'unavailable' },
      }),
    )

    const selected = join(SELECTED)
    const comparison = join(COMPARISON)

    expect(byKind(selected)).toEqual({
      assessed: ['a'],
      pending: ['c'],
      unavailable: [],
      unknown: [],
      starOnly: ['e'],
    })
    expect(selected.coverage).toEqual({
      ...SELECTED,
      liveReviewCount: 3,
      textReviewCount: 2,
      starOnlyCount: 1,
      breakdown: {
        status: 'known',
        analysedTextReviewCount: 1,
        pendingTextReviewCount: 1,
        unavailableTextReviewCount: 0,
      },
    })
    expect(selected.analysed).toEqual([facts[0]])
    expect(selected.currentPopulation.map((review) => review.reviewId)).toEqual([
      'a',
      'c',
      'e',
    ])
    expect(byKind(comparison)).toMatchObject({ assessed: ['b'], unavailable: ['d'] })
    expect(comparison.analysed).toEqual([facts[1]])
  })

  it('does not count an analysis of an older revision or sequence', () => {
    const join = joinInteractive(
      [
        counted('revised', '2026-10-05', { revision: 2 }),
        counted('resequenced', '2025-12-05', { sequence: 3 }),
      ],
      readable({
        reviews: [
          analysed('revised', '2026-10-05', { sourceRevision: 1 }),
          analysed('resequenced', '2025-12-05', { analysisSequence: 2 }),
        ],
        outcomes: { revised: 'pending', resequenced: 'pending' },
      }),
    )

    for (const period of [join(SELECTED), join(COMPARISON)]) {
      expect(period.analysed).toEqual([])
      expect(byKind(period).assessed).toEqual([])
      expect(byKind(period).pending).toHaveLength(1)
    }
  })

  it('counts a repeated analysis once and ignores one of a review that has gone', () => {
    const first = analysed('a', '2026-10-05')
    const join = joinInteractive(
      [counted('a', '2026-10-05')],
      readable({
        reviews: [first, analysed('a', '2026-10-05'), analysed('gone', '2026-10-06')],
        outcomes: { a: 'recorded' },
      }),
    )

    const selected = join(SELECTED)

    expect(selected.analysed).toEqual([first])
    expect(selected.analysed[0]).toBe(first)
    expect(selected.coverage.liveReviewCount).toBe(1)
    expect(byKind(selected).assessed).toEqual(['a'])
  })

  it('counts a comment whose text expired as a rating, never by its old analysis', () => {
    const join = joinInteractive(
      [counted('expired', '2026-10-05', { hasText: false })],
      readable({ reviews: [analysed('expired', '2026-10-05')] }),
    )

    const selected = join(SELECTED)

    expect(selected.analysed).toEqual([])
    expect(selected.coverage).toMatchObject({ textReviewCount: 0, starOnlyCount: 1 })
  })

  it('refuses contradictory records in either window', () => {
    const join = joinInteractive(
      [
        counted('both', '2026-10-05'),
        counted('moved', '2026-10-06'),
        counted('claimed', '2026-10-07'),
        counted('refuted', '2025-11-05'),
        counted('twice', '2025-11-06'),
        counted('twice', '2025-11-06', { rating: 1 }),
      ],
      readable({
        reviews: [
          analysed('both', '2026-10-05'),
          analysed('moved', '2026-10-06'),
          analysed('moved', '2026-10-09'),
          analysed('refuted', '2025-11-05'),
          analysed('twice', '2025-11-06'),
        ],
        unavailable: [finalResult('both', '2026-10-05')],
        outcomes: {
          both: 'recorded',
          moved: 'recorded',
          claimed: 'recorded',
          refuted: 'unavailable',
          twice: 'recorded',
        },
      }),
    )

    const selected = join(SELECTED)
    const comparison = join(COMPARISON)

    expect(byKind(selected).unknown).toEqual(['both', 'moved', 'claimed'])
    expect(byKind(comparison).unknown).toEqual(['refuted', 'twice'])
    for (const period of [selected, comparison]) {
      expect(period.analysed).toEqual([])
      expect(period.coverage.breakdown).toEqual({
        status: 'unknown',
        reason: 'contradiction',
      })
    }
    // A review whose rows disagree is counted once, as Review counts it first.
    expect(comparison.coverage.liveReviewCount).toBe(2)
  })

  it('collapses identical rows of one review', () => {
    const join = joinInteractive(
      [counted('a', '2026-10-05'), counted('a', '2026-10-05')],
      readable({ reviews: [analysed('a', '2026-10-05')], outcomes: { a: 'recorded' } }),
    )

    expect(join(SELECTED).coverage).toMatchObject({
      liveReviewCount: 1,
      breakdown: { status: 'known', analysedTextReviewCount: 1 },
    })
  })

  it('waits on owed work: an open operation or a failure the worker reopens', () => {
    const join = joinInteractive(
      [counted('queued', '2026-10-05'), counted('reopened', '2025-11-05')],
      readable({ outcomes: { queued: 'pending', reopened: 'pending' } }),
    )

    expect(byKind(join(SELECTED)).pending).toEqual(['queued'])
    expect(byKind(join(COMPARISON)).pending).toEqual(['reopened'])
  })

  it('settles a final refusal in either window, with or without a result row', () => {
    const join = joinInteractive(
      [
        counted('settled', '2026-10-05'),
        counted('refused', '2026-10-06'),
        counted('old-settled', '2025-11-05'),
        counted('old-refused', '2025-11-06'),
      ],
      readable({
        unavailable: [
          finalResult('refused', '2026-10-06'),
          finalResult('old-refused', '2025-11-06'),
        ],
        outcomes: {
          settled: 'unavailable',
          refused: 'recorded',
          'old-settled': 'unavailable',
          'old-refused': 'recorded',
        },
      }),
    )

    for (const period of [join(SELECTED), join(COMPARISON)]) {
      expect(period.coverage.breakdown).toEqual({
        status: 'known',
        analysedTextReviewCount: 0,
        pendingTextReviewCount: 0,
        unavailableTextReviewCount: 2,
      })
    }
  })

  it('does not let a final result of an older version settle the current one', () => {
    const join = joinInteractive(
      [counted('a', '2026-10-05', { sequence: 2 })],
      readable({
        unavailable: [finalResult('a', '2026-10-05', 1, 1)],
        outcomes: { a: 'pending' },
      }),
    )

    expect(byKind(join(SELECTED)).pending).toEqual(['a'])
  })

  it('keeps an unproved or unasked comment unknown', () => {
    const join = joinInteractive(
      [counted('timed-out', '2026-10-05'), counted('unasked', '2025-11-05')],
      readable({ outcomes: { 'timed-out': 'unknown' } }),
    )

    expect(join(SELECTED).coverage.breakdown).toEqual({
      status: 'unknown',
      reason: 'check_failed',
    })
    expect(join(COMPARISON).coverage.breakdown).toEqual({
      status: 'unknown',
      reason: 'check_failed',
    })
  })

  it('uses Review’s size decision to place a comment without a result', () => {
    const join = joinInteractive(
      [
        counted('oversized', '2026-10-05', { sizeEligible: false }),
        counted('undecided', '2025-11-05', { sizeEligible: null }),
        counted('absent', '2025-11-06', { sizeEligible: undefined }),
      ],
      readable({
        outcomes: { oversized: 'pending', undecided: 'pending', absent: 'pending' },
      }),
    )

    expect(byKind(join(SELECTED)).unavailable).toEqual(['oversized'])
    expect(byKind(join(COMPARISON)).unknown).toEqual(['undecided', 'absent'])
    expect(join(COMPARISON).coverage.breakdown).toEqual({
      status: 'unknown',
      reason: 'size_unknown',
    })
  })

  it('keeps the counts but places no comment while the analysis cannot be read', () => {
    const join = joinInteractive(
      [
        counted('a', '2026-10-05'),
        counted('b', '2026-10-06', { hasText: false }),
        counted('c', '2025-11-05'),
      ],
      { status: 'unreadable', reason: 'starting' },
    )

    expect(join(SELECTED)).toMatchObject({
      analysed: [],
      coverage: {
        liveReviewCount: 2,
        textReviewCount: 1,
        starOnlyCount: 1,
        breakdown: { status: 'unknown', reason: 'starting' },
      },
    })
    expect(join(COMPARISON).coverage.breakdown).toEqual({
      status: 'unknown',
      reason: 'starting',
    })
  })
})

describe('interactiveFactsCandidates', () => {
  it('asks once for each comment in a joined period, exactly as Review issued it', () => {
    const candidates = interactiveFactsCandidates(
      [
        counted('a', '2026-10-05', { revision: 2, sequence: 3 }),
        counted('a', '2026-10-05', { revision: 2, sequence: 3 }),
        counted('stars', '2026-10-06', { hasText: false }),
        counted('older', '2024-01-01'),
        counted('earlier', '2025-11-05'),
        counted('split', '2026-10-07'),
        counted('split', '2026-10-08'),
      ],
      [PERIOD, { startLocalDate: '2025-10-01', endLocalDate: '2026-09-30' }],
    )

    expect(candidates).toEqual([
      { reviewId: 'a', sourceRevision: 2, analysisSequence: 3 },
      { reviewId: 'earlier', sourceRevision: 1, analysisSequence: 1 },
    ])
  })
})
