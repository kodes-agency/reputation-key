import { describe, expect, it } from 'vitest'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import {
  FRIENDLY_TOPICS,
  fixAnswer,
  praiseAnswer,
  seriousAnswer,
  seriousNoneText,
  seriousGroupText,
  remainingSeriousText,
  trendAnswer,
  trendWithheldText,
  isNeutralOnly,
  NEUTRAL_ONLY_WORDS,
  monthSupportText,
  otherConcernsLabel,
  morePraiseLabel,
  lastReportedText,
  lastMentionedText,
  ratingComparisonLabels,
  partialMonthText,
  topicStatusWords,
  periodWords,
} from './guest-voice-check-in-words'
import { GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL } from '../guest-voice-labels.contracts'
import type { GuestVoiceRatingMonth, RatingTrendPeriod } from '../contracts'

const coverage = (assessed: number, pending: number, unavailable: number) => ({
  textReviewCount: assessed + pending + unavailable,
  breakdown: {
    status: 'known' as const,
    analysedTextReviewCount: assessed,
    pendingTextReviewCount: pending,
    unavailableTextReviewCount: unavailable,
  },
})
const unknown = { textReviewCount: 12, breakdown: { status: 'unknown' as const } }

describe('friendly check-in answers', () => {
  it('covers every one of the twelve topics with the approved phrase', () => {
    expect(REVIEW_TOPICS_V3.map((topic) => FRIENDLY_TOPICS[topic])).toEqual([
      'your team',
      'waiting times',
      'booking and arrival',
      'the main service',
      'food and drink',
      'cleanliness',
      'the facilities',
      'prices',
      'the atmosphere',
      'the location',
      'safety',
      'communication',
    ])
  })
  it('takes the first three ranked items, then deduplicates topics in rank order', () => {
    expect(
      fixAnswer([
        { topic: 'cleanliness' },
        { topic: 'cleanliness' },
        { topic: 'price_billing' },
        { topic: 'safety' },
      ]),
    ).toBe('Cleanliness and prices')
    expect(
      praiseAnswer([
        { topic: 'staff_service' },
        { topic: 'location_access' },
        { topic: 'food_drink' },
      ]),
    ).toBe('Your team, the location and food and drink')
    expect(fixAnswer([])).toBe('No recurring concern stands out')
    expect(praiseAnswer([])).toBe('No repeated praise stands out')
  })
  it('counts serious reports as reviews and groups separately', () => {
    expect(seriousAnswer({ groupCount: 1, reviewCount: 1 })).toBe(
      'Yes — one serious report',
    )
    expect(seriousAnswer({ groupCount: 1, reviewCount: 3 })).toBe(
      'Yes — three serious reports in one group',
    )
    expect(seriousAnswer({ groupCount: 2, reviewCount: 9 })).toBe(
      'Yes — nine serious reports in two groups',
    )
    expect(seriousAnswer({ groupCount: 11, reviewCount: 14 })).toBe(
      'Yes — 14 serious reports in 11 groups',
    )
    expect(seriousGroupText('Reported health concern', 1)).toBe(
      'Reported health concern · 1 review',
    )
    expect(seriousGroupText('Reported safety concern', 4)).toBe(
      'Reported safety concern · 4 reviews',
    )
    expect(remainingSeriousText({ groupCount: 1, reviewCount: 1 })).toBe(
      '1 more group · 1 report',
    )
    expect(remainingSeriousText({ groupCount: 3, reviewCount: 5 })).toBe(
      '3 more groups · 5 reports',
    )
    expect(otherConcernsLabel(1)).toBe('1 other concern customers raised')
    expect(otherConcernsLabel(5)).toBe('5 other concerns customers raised')
    expect(morePraiseLabel(1)).toBe('1 more thing customers love')
    expect(morePraiseLabel(4)).toBe('4 more things customers love')
  })
  it('gives an all-clear for zero reports only when every selected comment is assessed', () => {
    expect(seriousNoneText({ coverage: coverage(12, 0, 0), window: '365d' })).toBe(
      'No serious reports in the last 12 months',
    )
    expect(seriousNoneText({ coverage: coverage(1, 0, 11), window: '365d' })).toBe(
      'None found in the 1 assessed comment · 11 not assessed',
    )
    expect(seriousNoneText({ coverage: coverage(3, 9, 0), window: '30d' })).toBe(
      'None found in the 3 assessed comments · 9 not assessed',
    )
    expect(seriousNoneText({ coverage: coverage(0, 4, 0), window: '30d' })).toBe(
      'No comments assessed yet',
    )
    expect(seriousNoneText({ coverage: coverage(0, 0, 4), window: '30d' })).toBe(
      'No comments could be assessed',
    )
    expect(seriousNoneText({ coverage: coverage(0, 0, 0), window: '30d' })).toBe(
      'No comments in this period',
    )
    expect(seriousNoneText({ coverage: unknown, window: '30d' })).toBe(
      'Serious reports can’t be checked yet',
    )
    for (const gap of [coverage(1, 0, 11), coverage(0, 4, 0), unknown])
      expect(seriousNoneText({ coverage: gap, window: '90d' })).not.toMatch(
        /^No serious/u,
      )
  })
  it('qualifies an empty recurring answer while coverage has gaps', () => {
    expect(fixAnswer([], coverage(12, 0, 0))).toBe('No recurring concern stands out')
    expect(fixAnswer([], coverage(1, 0, 11))).toBe(
      'No recurring concern stands out in the assessed comments',
    )
    expect(praiseAnswer([], coverage(3, 2, 0))).toBe(
      'No repeated praise stands out in the assessed comments',
    )
    expect(praiseAnswer([], unknown)).toBe(
      'No repeated praise stands out in the assessed comments',
    )
    expect(fixAnswer([{ topic: 'cleanliness' }], coverage(1, 0, 11))).toBe('Cleanliness')
  })
  it('describes neutral-only feedback without a warning', () => {
    expect(NEUTRAL_ONLY_WORDS).toBe(GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL)
    const neutral = {
      status: 'needs_attention' as const,
      mentionedReviewCount: 6,
      neutralOnlyReviewCount: 6,
    }
    expect(isNeutralOnly(neutral)).toBe(true)
    expect(isNeutralOnly({ ...neutral, neutralOnlyReviewCount: 5 })).toBe(false)
    expect(isNeutralOnly({ mentionedReviewCount: 0, neutralOnlyReviewCount: 0 })).toBe(
      false,
    )
  })
  it('gives each reason for withholding a trend its own words', () => {
    const part = (startLocalDate: string, endLocalDate: string, reviewCount: number) => ({
      startLocalDate,
      endLocalDate,
      reviewCount,
      averageStars: 4,
      happyReviewCount: 0,
    })
    const first = (count: number) => part('2026-07-04', '2026-09-08', count)
    const last = (count: number) => part('2026-09-09', '2026-10-01', count)
    const base = {
      before: first(40),
      recent: last(20),
      coverage: coverage(60, 0, 0),
    }
    const needs =
      'Comparing needs 20 comments dated Jul 4 to Sep 8, 2026 and 10 dated Sep 9 to Oct 1, 2026.'
    expect(
      trendWithheldText({ ...base, reason: 'too_few_reviews', before: first(10) }),
    ).toBe(`${needs} You have 10 and 20.`)
    expect(
      trendWithheldText({ ...base, reason: 'too_few_reviews', recent: last(9) }),
    ).toBe(`${needs} You have 40 and 9.`)
    expect(
      trendWithheldText({
        ...base,
        reason: 'analysis_incomplete',
        coverage: coverage(50, 10, 0),
      }),
    ).toBe('Ratings are compared once every comment in this period is assessed')
    expect(
      trendWithheldText({
        ...base,
        reason: 'analysis_incomplete',
        coverage: coverage(50, 0, 10),
      }),
    ).toBe(
      'Ratings aren’t compared because some comments in this period can’t be assessed',
    )
    expect(
      trendWithheldText({ ...base, reason: 'analysis_incomplete', coverage: unknown }),
    ).toBe('Ratings are compared once every comment in this period is assessed')
  })
  it('words a history month by what it holds and what was assessed', () => {
    expect(monthSupportText({ support: 0, assessed: 0, comments: 0 })).toBe('No comments')
    expect(
      monthSupportText({
        support: 0,
        assessed: 0,
        comments: 6,
        pending: 4,
        unavailable: 2,
      }),
    ).toBe('6 comments · none assessed yet (4 waiting, 2 unavailable)')
    expect(
      monthSupportText({
        support: 0,
        assessed: 0,
        comments: 2,
        pending: 0,
        unavailable: 2,
      }),
    ).toBe('2 comments · none assessed (2 unavailable)')
    expect(monthSupportText({ support: 2, assessed: 4, comments: 6 })).toBe(
      '2 reports among 4 assessed · 6 comments',
    )
    expect(monthSupportText({ support: 0, assessed: 6, comments: 6 })).toBe(
      '0 reports among 6 assessed',
    )
    expect(
      monthSupportText({ support: 1, assessed: 6, comments: 6, unit: 'reviews' }),
    ).toBe('1 review among 6 assessed')
    expect(monthSupportText({ support: 3, assessed: null, comments: 6 })).toBe(
      'Coverage unknown · 6 comments',
    )
  })
  it('has a factual answer for every trend verdict', () => {
    expect(
      ['improving', 'steady', 'slipping', 'not_enough'].map((v) =>
        trendAnswer(v as Parameters<typeof trendAnswer>[0]),
      ),
    ).toEqual([
      'Yes, it’s getting better',
      'About the same',
      'It’s slipping',
      'Too early to tell',
    ])
  })
  it('states exact comparison dates, counts and partial-month coverage', () => {
    expect(lastReportedText('2026-09-12')).toBe('Last reported Sep 12')
    expect(lastMentionedText('2026-09-12')).toBe('last in Sep')
    const recent: RatingTrendPeriod = {
      startLocalDate: '2026-07-04',
      endLocalDate: '2026-10-01',
      reviewCount: 40,
      averageStars: 4.6,
      happyReviewCount: 30,
    }
    expect(ratingComparisonLabels(recent)).toBe('Jul 4 to Oct 1, 2026 · 40 reviews')
    const point: GuestVoiceRatingMonth = {
      ...recent,
      month: '2026-10',
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-01',
      reviewCount: 1,
      partialStart: false,
      partialEnd: true,
    }
    expect(partialMonthText(point)).toBe('Oct: 1 review with a comment · through Oct 1')
    expect(partialMonthText({ ...point, reviewCount: 0 })).toBe(
      'Oct: no reviews with a comment · through Oct 1',
    )
    expect(partialMonthText({ ...point, reviewCount: 3 })).toBe(
      'Oct: 3 reviews with a comment · through Oct 1',
    )
    expect(periodWords('365d')).toBe('the last 12 months')
    expect(topicStatusWords.unjudged).toBe('Not enough reviews yet')
  })
})
