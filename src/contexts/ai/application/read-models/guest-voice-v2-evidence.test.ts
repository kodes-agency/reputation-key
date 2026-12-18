import { describe, expect, it } from 'vitest'
import {
  ISSUE,
  OTHER,
  mention,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'
import type {
  GuestVoiceMention,
  GuestVoiceReview,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import {
  NO_EXAMPLES,
  pickEvidenceCandidates,
  pickUrgentEvidenceCandidates,
  planConcernExamples,
  planIssueExamples,
  planRecentExamples,
  recentReviewsOf,
  shownExamples,
  type ExamplePlan,
  type ResolvedExamples,
} from './guest-voice-v2-evidence'

const praise = (over: Partial<GuestVoiceMention> = {}) =>
  mention({ polarity: 'positive', ...over })
const complaint = (over: Partial<GuestVoiceMention> = {}) =>
  mention({ polarity: 'negative', ...over })

const id = (n: number) => review(n).reviewId
const idsOf = (reviews: readonly Readonly<{ reviewId: string }>[]) =>
  reviews.map((entry) => entry.reviewId)

/** What a reader is shown when exactly these members pass the Inbox and Review checks. */
function shown(plan: ExamplePlan, validated: readonly GuestVoiceReview[]) {
  const valid = new Set(idsOf(validated))
  return idsOf(
    shownExamples(plan.candidates.filter((candidate) => valid.has(candidate.reviewId))),
  )
}

describe('the former picker, kept for reservations', () => {
  it('never puts forward a review that names a person', () => {
    const named = review(1, {
      namesAPerson: true,
      mentions: [complaint({ namesPerson: 'other' })],
    })
    const reviews = [named, review(2), review(3)]

    const picked = pickEvidenceCandidates(reviews, ISSUE, 'complaint')

    expect(idsOf(picked)).not.toContain(named.reviewId)
    expect(picked).toHaveLength(2)
  })

  it('keeps a review out of every pick when the mention that named a person was set aside', () => {
    // The mentions left name no one, but the review's text still holds the name.
    const setAside = review(1, {
      urgentReason: 'safety',
      namesAPerson: true,
      mentions: [complaint({ issueGroupId: OTHER, strength: 'strong' }), complaint()],
    })
    const clean = [review(2), review(3)]

    expect(
      idsOf(pickEvidenceCandidates([setAside, ...clean], ISSUE, 'complaint')),
    ).toEqual(idsOf(clean))
    expect(pickUrgentEvidenceCandidates([setAside], OTHER)).toEqual([])
  })

  it('picks the strongest, then the most recent review, at most three', () => {
    const mild = review(1, {
      localDate: '2026-10-28',
      mentions: [complaint({ strength: 'mild' })],
    })
    const strongOld = review(2, {
      localDate: '2026-09-01',
      mentions: [complaint({ strength: 'strong' })],
    })
    const strongNew = review(3, {
      localDate: '2026-10-20',
      mentions: [complaint({ strength: 'strong' })],
    })
    const clear = review(4)

    expect(
      idsOf(
        pickEvidenceCandidates([mild, strongOld, clear, strongNew], ISSUE, 'complaint'),
      ),
    ).toEqual(idsOf([strongNew, strongOld, clear]))
  })
})

describe('planIssueExamples', () => {
  it('tries the former picks first, then every other exact member once, flagged ones included', () => {
    const flagged = review(1, {
      namesAPerson: true,
      mentions: [complaint({ strength: 'strong', namesPerson: 'team_member' })],
    })
    const members = [review(2), review(3), review(4), review(5), flagged, review(2)]

    const plan = planIssueExamples(members, ISSUE, 'complaint')

    expect(idsOf(plan.candidates)).toEqual([2, 3, 4, 1, 5].map(id))
    // The flagged review says it most strongly, so it leads the display order.
    expect(plan.candidates.map((candidate) => candidate.displayRank)).toEqual([
      1, 2, 3, 0, 4,
    ])
  })

  it('keeps a full set of three reserved links ahead of a newer praise tie', () => {
    const mixed = [1, 2, 3].map((n) =>
      review(n, { mentions: [praise({ strength: 'strong' }), complaint()] }),
    )
    const wholehearted = review(4, { mentions: [praise({ strength: 'strong' })] })
    const plan = planIssueExamples([...mixed, wholehearted], ISSUE, 'praise')

    expect(shown(plan, [...mixed, wholehearted])).toEqual(idsOf(mixed))
  })

  it('gives a vacant third place to the best remaining member, shown in display order', () => {
    const mixed = [1, 2, 3].map((n) =>
      review(n, { mentions: [praise({ strength: 'strong' }), complaint()] }),
    )
    const wholehearted = review(4, { mentions: [praise({ strength: 'strong' })] })
    const plan = planIssueExamples([...mixed, wholehearted], ISSUE, 'praise')

    // The third reserved review is no longer one this reader may open.
    expect(shown(plan, [mixed[0]!, mixed[1]!, wholehearted])).toEqual([4, 1, 2].map(id))
  })

  it('prefers praise without same-issue criticism over a mixed review with the winning ID', () => {
    const mixed = review(1, { mentions: [praise(), complaint()] })
    const wholehearted = review(2, { mentions: [praise()] })

    const plan = planIssueExamples([mixed, wholehearted], ISSUE, 'praise')

    expect(shown(plan, [mixed, wholehearted])).toEqual(idsOf([wholehearted, mixed]))
  })

  it('ignores criticism of another issue', () => {
    const elsewhere = review(1, {
      mentions: [praise(), complaint({ issueGroupId: OTHER })],
    })
    const plain = review(2, { mentions: [praise()] })

    const plan = planIssueExamples([plain, elsewhere], ISSUE, 'praise')

    expect(shown(plan, [elsewhere, plain])).toEqual(idsOf([elsewhere, plain]))
  })

  it('lets a stronger or a newer mention outrank the praise preference', () => {
    const strongMixed = review(1, {
      mentions: [praise({ strength: 'strong' }), complaint()],
    })
    const clearPlain = review(2, { mentions: [praise()] })
    expect(
      shown(planIssueExamples([clearPlain, strongMixed], ISSUE, 'praise'), [
        strongMixed,
        clearPlain,
      ]),
    ).toEqual(idsOf([strongMixed, clearPlain]))

    const newerMixed = review(3, {
      localDate: '2026-10-20',
      mentions: [praise(), complaint()],
    })
    const olderPlain = review(4, { localDate: '2026-10-01', mentions: [praise()] })
    expect(
      shown(planIssueExamples([olderPlain, newerMixed], ISSUE, 'praise'), [
        newerMixed,
        olderPlain,
      ]),
    ).toEqual(idsOf([newerMixed, olderPlain]))
  })

  it('applies no mixed preference to complaints', () => {
    const alsoPraises = review(1, { mentions: [complaint(), praise()] })
    const plain = review(2)

    const plan = planIssueExamples([plain, alsoPraises], ISSUE, 'complaint')

    expect(shown(plan, [alsoPraises, plain])).toEqual(idsOf([alsoPraises, plain]))
  })

  it('reverses a praise tie when a correction moves the same-issue criticism', () => {
    const before = [
      review(1, { mentions: [praise(), complaint()] }),
      review(2, { mentions: [praise(), complaint({ issueGroupId: OTHER })] }),
    ]
    // A manager moved the first review's complaint away and the second's onto this issue.
    const after = [
      review(1, { mentions: [praise(), complaint({ issueGroupId: OTHER })] }),
      review(2, { mentions: [praise(), complaint()] }),
    ]

    expect(shown(planIssueExamples(before, ISSUE, 'praise'), before)).toEqual(
      [2, 1].map(id),
    )
    expect(shown(planIssueExamples(after, ISSUE, 'praise'), after)).toEqual(
      [1, 2].map(id),
    )
  })

  it('does not try a member without a mention of this exact issue and sense', () => {
    const neutralOnly = review(1, { mentions: [mention({ polarity: 'neutral' })] })
    const otherIssue = review(2, { mentions: [complaint({ issueGroupId: OTHER })] })

    expect(
      planIssueExamples([neutralOnly, otherIssue], ISSUE, 'complaint').candidates,
    ).toEqual([])
  })
})

describe('planConcernExamples', () => {
  const dated = (n: number, localDate: string, over: Partial<GuestVoiceReview> = {}) =>
    review(n, { localDate, urgentReason: 'health', ...over })

  it('orders a report by newest day then ascending ID, after the former picks', () => {
    const members = [
      dated(1, '2026-10-01'),
      dated(3, '2026-10-20'),
      dated(2, '2026-10-20'),
      dated(4, '2026-10-25', { namesAPerson: true }),
    ]

    const plan = planConcernExamples(members, ISSUE)

    expect(idsOf(plan.candidates)).toEqual([2, 3, 1, 4].map(id))
    expect(shown(plan, members)).toEqual([2, 3, 1].map(id))
    // The oldest report can no longer be opened: the flagged, newest report fills its place.
    expect(shown(plan, members.slice(1))).toEqual([4, 2, 3].map(id))
  })

  it('uses a reason-only report’s own members, flagged ones included', () => {
    const members = [
      dated(1, '2026-10-01', { mentions: [] }),
      dated(2, '2026-10-02', { mentions: [], namesAPerson: true }),
    ]

    const plan = planConcernExamples(members, null)

    expect(idsOf(plan.candidates)).toEqual([2, 1].map(id))
    expect(shown(plan, members)).toEqual([2, 1].map(id))
  })
})

describe('planRecentExamples', () => {
  it('orders recent rows by latest day then descending ID, keeping their source identities', () => {
    const row = (n: number, localDate: string) => ({
      reviewId: id(n),
      sourceRevision: 10 + n,
      analysisSequence: 20 + n,
      localDate,
      rating: 5 as const,
    })

    const plan = planRecentExamples([
      row(1, '2026-10-02'),
      row(2, '2026-10-01'),
      row(3, '2026-10-02'),
      row(1, '2026-10-02'),
    ])

    expect(plan.candidates).toEqual([
      { ...row(3, '2026-10-02'), displayRank: 0 },
      { ...row(1, '2026-10-02'), displayRank: 1 },
      { ...row(2, '2026-10-01'), displayRank: 2 },
    ])
  })
})

describe('links carry no words', () => {
  it('gives a place to members with missing words, uncited mentions or name flags', () => {
    const members = [
      review(1, { mentions: [complaint({ thing: null, cause: null })] }),
      review(2, { namesAPerson: true }),
      review(3, { mentions: [complaint({ namesPerson: 'other' })] }),
    ]

    const plan = planIssueExamples(members, ISSUE, 'complaint')

    expect(shown(plan, members)).toEqual([1, 2, 3].map(id))
    for (const candidate of plan.candidates) {
      expect(Object.keys(candidate).sort()).toEqual([
        'analysisSequence',
        'displayRank',
        'localDate',
        'rating',
        'reviewId',
        'sourceRevision',
      ])
    }
  })

  it('shows nothing of a member whose link was refused or whose source changed', () => {
    const lost = review(1, { localDate: '2026-10-29', rating: 1 })
    const kept = review(2, { localDate: '2026-10-02', rating: 4 })
    const plan = planIssueExamples([lost, kept], ISSUE, 'complaint')

    const examples = shownExamples(
      plan.candidates.filter((candidate) => candidate.reviewId === kept.reviewId),
    )

    expect(examples).toHaveLength(1)
    expect(examples[0]).toMatchObject({ reviewId: kept.reviewId, rating: 4 })
    expect(JSON.stringify(examples)).not.toMatch(/2026-10-29|"rating":1/)
    expect(JSON.stringify(examples)).not.toContain(lost.reviewId)
  })
})

describe('recentReviewsOf', () => {
  it('lists the permitted links as recent rows with no text, three at most', () => {
    const resolved: ResolvedExamples = {
      ...NO_EXAMPLES,
      sourceCheck: 'checked',
      examples: [1, 2, 3, 4].map((n) => ({
        inboxItemId: `item-${n}`,
        localDate: `2026-10-0${n}`,
        rating: 3,
      })),
    }

    expect(recentReviewsOf(resolved)).toEqual({
      latestReviewCount: 3,
      latestReviews: [1, 2, 3].map((n) => ({
        inboxItemId: `item-${n}`,
        reviewedAt: `2026-10-0${n}`,
        rating: 3,
        text: null,
      })),
    })
    expect(recentReviewsOf(NO_EXAMPLES)).toEqual({
      latestReviews: [],
      latestReviewCount: 0,
    })
  })
})
