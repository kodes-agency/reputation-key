import { describe, expect, it } from 'vitest'
import { addDays } from '../../guest-voice/local-date.contracts'
import { projectGuestVoiceClaims } from './guest-voice-v2-build'
import {
  ratingComparisonPeriods,
  ratingMonthSeries,
  buildRatingTrend,
} from './guest-voice-v2-rating-trend'
import {
  SELECTED,
  interactivePeriod,
  population,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'

/** Review's rows for these reviews, each with its size decision stated. */
const sized = (reviews: Parameters<typeof population>[0]) =>
  population(reviews).map((row) => ({ ...row, analysisSizeEligible: true }))

/**
 * Three-star comments of the selection: `before` in its earlier part and `recent` in its
 * last 22 days (2026-10-09 to 2026-10-30).
 */
const comments = (before: number, recent: number) => [
  ...Array.from({ length: before }, (_, i) =>
    review(i + 1, { localDate: '2026-09-01', rating: 3 }),
  ),
  ...Array.from({ length: recent }, (_, i) =>
    review(101 + i, { localDate: '2026-10-20', rating: 3 }),
  ),
]

describe('fixed rating periods and calendar series', () => {
  it.each([
    [30, 7],
    [90, 22],
    [180, 45],
    [365, 90],
  ])('splits %i inclusive days into a fixed recent %i', (days, recentDays) => {
    const endLocalDate = '2026-10-30'
    const split = ratingComparisonPeriods({
      startLocalDate: addDays(endLocalDate, -(days - 1)),
      endLocalDate,
    })
    expect(split.recent.startLocalDate).toBe(addDays(endLocalDate, -(recentDays - 1)))
    expect(split.before.endLocalDate).toBe(addDays(split.recent.startLocalDate, -1))
  })
  it('includes 13 overlapping months, leap February, gaps and exact edge bounds', () => {
    const months = ratingMonthSeries([], {
      startLocalDate: '2023-10-31',
      endLocalDate: '2024-10-29',
    })
    expect(months).toHaveLength(13)
    expect(months[0]).toMatchObject({
      month: '2023-10',
      partialStart: true,
      partialEnd: false,
      startLocalDate: '2023-10-31',
    })
    expect(months.find((m) => m.month === '2024-02')).toMatchObject({
      endLocalDate: '2024-02-29',
      partialStart: false,
      partialEnd: false,
      averageStars: null,
      reviewCount: 0,
    })
    expect(months.at(-1)).toMatchObject({ partialEnd: true, endLocalDate: '2024-10-29' })
  })
  it('uses raw comment ratings including unanalysed comments, excluding star-only and outside days', () => {
    const raw = population([
      review(1, { rating: 1 }),
      review(2, { rating: 5 }),
      review(3, { rating: 5 }),
    ])
    const trend = buildRatingTrend(
      [
        ...raw,
        { ...raw[0]!, hasText: false },
        ...population([review(4, { localDate: '2026-07-31' })]),
      ],
      { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' },
      { selectedPeriodComplete: true },
    )
    expect(trend.months[0]).toMatchObject({
      reviewCount: 3,
      averageStars: 11 / 3,
      happyReviewCount: 2,
      partialEnd: false,
    })
    expect(trend.recent.reviewCount + trend.before.reviewCount).toBe(3)
    expect(trend.population).toBe('current_reviews_with_text')
  })
})

describe('the rating verdict', () => {
  it.each([
    [19, 10, 'too_few_reviews'],
    [20, 9, 'too_few_reviews'],
    [20, 10, 'assessed'],
  ])(
    'needs 20 earlier and 10 recent comments: %i and %i give %s',
    (before, recent, reason) => {
      const trend = buildRatingTrend(sized(comments(before, recent)), SELECTED, {
        selectedPeriodComplete: true,
      })

      expect(trend).toMatchObject({
        reason,
        before: { reviewCount: before },
        recent: { reviewCount: recent },
      })
    },
  )

  it('waits for every selected comment, while the months count every live one', () => {
    const late = review(201, { localDate: '2026-10-21', rating: 1 })
    const { ratingTrend } = projectGuestVoiceClaims(
      interactivePeriod({ assessed: comments(20, 10), pending: [late] }),
    )

    expect(ratingTrend).toMatchObject({
      verdict: 'not_enough',
      reason: 'analysis_incomplete',
      recent: { reviewCount: 11 },
    })
    expect(ratingTrend.months.find((m) => m.month === '2026-10')?.reviewCount).toBe(11)
  })

  it('never waits for the year before the selection, nor counts it', () => {
    const earlier = (n: number) => review(n, { localDate: '2026-05-01', rating: 5 })
    for (const period of [
      interactivePeriod({ assessed: comments(20, 10), comparisonCovered: false }),
      interactivePeriod({
        assessed: [...comments(20, 10), earlier(301)],
        pending: [earlier(302)],
      }),
    ]) {
      expect(projectGuestVoiceClaims(period).ratingTrend).toMatchObject({
        verdict: 'steady',
        reason: 'assessed',
        before: { reviewCount: 20 },
        recent: { reviewCount: 10 },
      })
    }
  })
})
