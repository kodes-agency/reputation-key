import { describe, expect, it } from 'vitest'
import {
  REVIEW_TOPICS_V3,
  REVIEW_TOPIC_LABELS_V3 as LABEL,
} from '#/shared/analysis/review-topic-taxonomy'
import { guestVoiceTeamSummary, type TeamSummaryInput } from './guest-voice-team-summary'

const period = (assessed: number, pending: number, unavailable: number, stars = 4) => ({
  startLocalDate: '2026-10-01',
  endLocalDate: '2026-10-30',
  liveReviewCount: assessed + pending + unavailable + stars,
  textReviewCount: assessed + pending + unavailable,
  starOnlyCount: stars,
  breakdown: {
    status: 'known' as const,
    analysedTextReviewCount: assessed,
    pendingTextReviewCount: pending,
    unavailableTextReviewCount: unavailable,
  },
})

const topics = (counts: Partial<Record<string, [number, number]>> = {}) =>
  REVIEW_TOPICS_V3.map((topic) => ({
    topic,
    praiseReviews: counts[topic]?.[0] ?? 0,
    complaintReviews: counts[topic]?.[1] ?? 0,
  }))

const ONE_OF_TWELVE: TeamSummaryInput = {
  coverage: { selected: period(1, 0, 11) },
  guestsLove: [],
  fixFirst: [],
  everyTopic: topics(),
  seriousConcerns: { groupCount: 0, reviewCount: 0 },
}

describe('team summary', () => {
  it('copies the exact one-of-twelve coverage with no praise and no all-clear', () => {
    expect(guestVoiceTeamSummary(ONE_OF_TWELVE)).toBe(
      [
        'Customer voice · Oct 1 to Oct 30, 2026',
        '1 of 12 comments assessed · 0 pending · 11 unavailable',
        '4 star-only ratings without comments',
        'Serious reports: none found in the 1 assessed comment.',
      ].join('\n'),
    )
  })

  it('gives a plain zero only when every comment is assessed', () => {
    const note = guestVoiceTeamSummary({
      ...ONE_OF_TWELVE,
      coverage: { selected: period(12, 0, 0, 0) },
    })
    expect(note).toContain('Serious reports: none in this period.')
    expect(note).not.toContain('star-only')
    expect(
      guestVoiceTeamSummary({
        ...ONE_OF_TWELVE,
        coverage: {
          selected: {
            ...period(0, 0, 0),
            textReviewCount: 12,
            breakdown: { status: 'unknown' },
          },
        },
      }),
    ).toContain('Serious report count unavailable.')
    expect(
      guestVoiceTeamSummary({
        ...ONE_OF_TWELVE,
        coverage: { selected: period(0, 0, 12) },
      }),
    ).toContain('Serious reports could not be checked.')
    expect(
      guestVoiceTeamSummary({
        ...ONE_OF_TWELVE,
        coverage: { selected: period(0, 0, 0) },
      }),
    ).toContain('Serious reports: no comments in this period.')
  })

  it('names fixed topics with distinct counts for each sense of a mixed topic', () => {
    const note = guestVoiceTeamSummary({
      coverage: { selected: period(10, 2, 0, 1) },
      guestsLove: [{ topic: 'cleanliness' }, { topic: 'staff_service' }],
      fixFirst: [
        { topic: 'cleanliness' },
        { topic: 'cleanliness' },
        { topic: 'price_billing' },
        { topic: 'safety' },
      ],
      everyTopic: topics({
        cleanliness: [3, 4],
        staff_service: [5, 0],
        price_billing: [0, 1],
      }),
      seriousConcerns: { groupCount: 2, reviewCount: 9 },
    })
    expect(note).toBe(
      [
        'Customer voice · Oct 1 to Oct 30, 2026',
        '10 of 12 comments assessed · 2 pending · 0 unavailable',
        '1 star-only rating without a comment',
        `What guests praised: ${LABEL.cleanliness} — 3 reviews; ${LABEL.staff_service} — 5 reviews.`,
        `What to work on: ${LABEL.cleanliness} — 4 reviews; ${LABEL.price_billing} — 1 review.`,
        'Serious reports: 9 reviews in 2 groups.',
        'Figures can change while comments are still being assessed.',
      ].join('\n'),
    )
    expect(note).not.toContain(LABEL.safety)
  })

  it('leaves out names, manager labels, causes, item IDs, links and comparisons', () => {
    const planted = {
      ...ONE_OF_TWELVE,
      coverage: { selected: period(9, 0, 3), comparison: { status: 'not_covered' } },
      fixFirst: [
        {
          topic: 'cleanliness' as const,
          issueId: 'a0000000-0000-4000-8000-000000000001',
          title: { text: 'Maria’s east wing rooms', source: 'manager' },
          answerName: 'PERSON NAME',
          causeRows: [{ label: 'PRIVATE CAUSE', reviewCount: 3 }],
          statistics: { change: 'rising' },
        },
      ],
      watch: [{ title: { text: 'Room · 1', source: 'automatic' } }],
      whatChanged: [{ title: { text: 'Cleanliness', source: 'automatic' } }],
      staffPraise: { reviewCount: 2, inboxHref: '/inbox?propertyId=secret' },
      seriousConcerns: {
        groupCount: 1,
        reviewCount: 1,
        items: [{ key: 'other:health', title: 'Reported health concern · John' }],
      },
      latestReviews: [
        { inboxItemId: 'c0000000-0000-4000-8000-000000000001', text: 'GUEST WORDS' },
      ],
      everyTopic: topics({ cleanliness: [0, 3] }),
    }
    const note = guestVoiceTeamSummary(planted)
    expect(note).toContain(`What to work on: ${LABEL.cleanliness} — 3 reviews.`)
    expect(note).toContain('Serious reports: 1 review in 1 group.')
    for (const forbidden of [
      'Maria',
      'PERSON',
      'PRIVATE',
      'John',
      'GUEST WORDS',
      'a0000000',
      'c0000000',
      'inbox',
      'http',
      'rising',
      'more often',
      'than',
      '★',
      'Room',
    ])
      expect(note).not.toContain(forbidden)
  })

  it('withholds comparison words even when the read has a covered comparison', () => {
    const note = guestVoiceTeamSummary({
      ...ONE_OF_TWELVE,
      coverage: { selected: period(12, 0, 0, 0) },
      fixFirst: [{ topic: 'cleanliness' }],
      everyTopic: topics({ cleanliness: [0, 5] }),
    })
    expect(note).not.toMatch(/rising|falling|before|lately|more|fewer|change/iu)
  })
})
