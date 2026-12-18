import { describe, expect, it } from 'vitest'
import type { ReviewTopicV3 } from '../contracts'
import {
  commentsPhrase,
  isAllAssessed,
  monthLabel,
  patternBasisSentence,
  reportsPhrase,
  reviewDay,
  reviewsPhrase,
  starOnlyPhrase,
  topicLabel,
  windowDates,
  windowSentence,
} from './guest-voice-words'

const TOPICS: readonly ReviewTopicV3[] = [
  'staff_service',
  'speed_waiting',
  'booking_arrival',
  'main_service',
  'food_drink',
  'cleanliness',
  'facilities_equipment',
  'price_billing',
  'atmosphere_noise',
  'location_access',
  'safety',
  'communication',
]

describe('topic and reason words', () => {
  it('labels each of the twelve topics once, in sentence case', () => {
    const labels = TOPICS.map(topicLabel)

    expect(new Set(labels).size).toBe(12)
    expect(labels).toContain('Facilities and equipment')
    expect(labels).toContain('The main service')
    for (const label of labels) expect(label).toMatch(/^[A-Z][^A-Z]*$/u)
  })
})

describe('counts and averages', () => {
  it('counts a review in the singular and groups thousands', () => {
    expect(reviewsPhrase(1)).toBe('1 review')
    expect(reviewsPhrase(0)).toBe('0 reviews')
    expect(reviewsPhrase(1234)).toBe('1,234 reviews')
  })
})

describe('windowSentence', () => {
  const base = {
    selection: 'automatic',
    window: '90d',
    textReviewCount: 128,
    starOnlyCount: 96,
  } as const

  it('names an automatic window and why it was chosen', () => {
    expect(windowSentence(base)).toBe(
      'Last 90 days, chosen because it holds 128 comments (plus 96 star-only ratings).',
    )
  })

  it('leaves out star-only ratings when there are none and counts one in the singular', () => {
    expect(windowSentence({ ...base, starOnlyCount: 0 })).toBe(
      'Last 90 days, chosen because it holds 128 comments.',
    )
    expect(windowSentence({ ...base, textReviewCount: 1, starOnlyCount: 1 })).toBe(
      'Last 90 days, chosen because it holds 1 comment (plus 1 star-only rating).',
    )
  })

  it('says why the automatic window is the whole year when no shorter one holds enough', () => {
    expect(
      windowSentence({ ...base, window: '365d', textReviewCount: 36, starOnlyCount: 14 }),
    ).toBe(
      'Last 12 months, chosen because no shorter period holds enough comments. It holds 36 comments (plus 14 star-only ratings).',
    )
    expect(
      windowSentence({ ...base, window: '365d', textReviewCount: 80, starOnlyCount: 0 }),
    ).toBe('Last 12 months, chosen because it holds 80 comments.')
  })

  it('names the 90-day fallback as a fallback, not a choice', () => {
    expect(
      windowSentence({
        ...base,
        selection: 'automatic_fallback_90d',
        textReviewCount: 9000,
        starOnlyCount: 0,
      }),
    ).toBe(
      'Last 90 days, used because longer periods hold more reviews than one read covers. It holds 9,000 comments.',
    )
  })

  it('describes a chosen window by its count alone, with no short-range warning', () => {
    expect(
      windowSentence({ ...base, selection: 'chosen', window: '30d', textReviewCount: 4 }),
    ).toBe('Last 30 days. It holds 4 comments (plus 96 star-only ratings).')
    for (const textReviewCount of [0, 1, 4, 9]) {
      const sentence = windowSentence({
        selection: 'chosen',
        window: '30d',
        textReviewCount,
        starOnlyCount: 0,
      })
      expect(sentence).not.toMatch(/too few|patterns/iu)
    }
    expect(
      windowSentence({
        selection: 'chosen',
        window: '30d',
        textReviewCount: 0,
        starOnlyCount: 3,
      }),
    ).toBe('Last 30 days. It holds no comments (plus 3 star-only ratings).')
  })
})

describe('patternBasisSentence', () => {
  const end = '2026-10-30'

  it('explains patterns from the year when four selected comments hold three complaints', () => {
    const sentence = patternBasisSentence({
      annual: { status: 'qualified', textReviewCount: 12 },
      selectedCommentCount: 4,
      selectedStarOnlyCount: 0,
      endLocalDate: end,
    })
    expect(sentence).toBe(
      'Patterns use the 12 months to Oct 30, 2026, which hold 12 comments.',
    )
    expect(`${reviewsPhrase(3)} of ${commentsPhrase(4)}`).toBe('3 reviews of 4 comments')
  })

  it('withholds patterns for nine comments in a complete year', () => {
    expect(
      patternBasisSentence({
        annual: { status: 'below_ten', textReviewCount: 9 },
        selectedCommentCount: 4,
        selectedStarOnlyCount: 2,
        endLocalDate: end,
      }),
    ).toBe(
      'Too few comments to spot patterns: the 12 months to Oct 30, 2026 hold 9. Patterns need at least 10.',
    )
  })

  it('never turns an unknown year into a count', () => {
    const sentence = patternBasisSentence({
      annual: { status: 'unknown' },
      selectedCommentCount: 4,
      selectedStarOnlyCount: 0,
      endLocalDate: end,
    })
    expect(sentence).toBe(
      'Patterns aren’t shown because the comments in the 12 months to Oct 30, 2026 couldn’t be counted.',
    )
    expect(sentence.replace('12 months', '').replace(/Oct 30, 2026/u, '')).not.toMatch(
      /\d/u,
    )
  })

  it('credits a shorter window that already proves ten comments', () => {
    expect(
      patternBasisSentence({
        annual: { status: 'qualified', textReviewCount: null },
        selectedCommentCount: 10,
        selectedStarOnlyCount: 0,
        endLocalDate: end,
      }),
    ).toBe('Patterns are shown because this period alone holds 10 comments.')
  })

  it('says a ratings-only period has no comments to find patterns in', () => {
    for (const annual of [
      { status: 'qualified', textReviewCount: 40 },
      { status: 'unknown' },
    ] as const)
      expect(
        patternBasisSentence({
          annual,
          selectedCommentCount: 0,
          selectedStarOnlyCount: 5,
          endLocalDate: end,
        }),
      ).toBe(
        'This period has star ratings only, so there are no comments to find patterns in.',
      )
    expect(
      patternBasisSentence({
        annual: { status: 'below_ten', textReviewCount: 0 },
        selectedCommentCount: 0,
        selectedStarOnlyCount: 0,
        endLocalDate: end,
      }),
    ).toBe('This period has no comments to find patterns in.')
  })
})

describe('coverage words', () => {
  it('counts comments, star-only ratings and reports in the singular and plural', () => {
    expect(commentsPhrase(1)).toBe('1 comment')
    expect(commentsPhrase(1234)).toBe('1,234 comments')
    expect(starOnlyPhrase(1)).toBe('1 star-only rating')
    expect(starOnlyPhrase(4)).toBe('4 star-only ratings')
    expect(reportsPhrase(1)).toBe('1 report')
    expect(reportsPhrase(9)).toBe('9 reports')
  })

  it('treats only a fully assessed, non-empty period as all assessed', () => {
    const counts = (assessed: number, pending: number, unavailable: number) => ({
      textReviewCount: assessed + pending + unavailable,
      breakdown: {
        status: 'known' as const,
        analysedTextReviewCount: assessed,
        pendingTextReviewCount: pending,
        unavailableTextReviewCount: unavailable,
      },
    })
    expect(isAllAssessed(counts(12, 0, 0))).toBe(true)
    expect(isAllAssessed(counts(1, 0, 11))).toBe(false)
    expect(isAllAssessed(counts(11, 1, 0))).toBe(false)
    expect(isAllAssessed(counts(0, 0, 0))).toBe(false)
    expect(isAllAssessed({ textReviewCount: 12, breakdown: { status: 'unknown' } })).toBe(
      false,
    )
  })
})

describe('dates', () => {
  it('prints the days the window covers', () => {
    expect(windowDates('2026-07-31', '2026-10-29')).toBe('Jul 31 to Oct 29, 2026')
    expect(windowDates('2025-12-18', '2026-12-17')).toBe('Dec 18, 2025 to Dec 17, 2026')
    expect(windowDates('bad', '2026-10-29')).toBeNull()
  })

  it('prints the day of a review given as a day or as an instant', () => {
    expect(reviewDay('2026-10-18')).toBe('Oct 18, 2026')
    expect(reviewDay('2026-10-18T21:30:00.000Z')).toBe('Oct 18, 2026')
    expect(reviewDay('not a date')).toBeNull()
  })

  it('names a series month for a bar and for a sentence', () => {
    expect(monthLabel('2026-10')).toEqual({ short: 'Oct', long: 'October 2026' })
    expect(monthLabel('2025-01')).toEqual({ short: 'Jan', long: 'January 2025' })
  })
})
