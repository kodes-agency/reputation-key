import { describe, expect, it } from 'vitest'
import {
  guestVoiceCoverage,
  type PeriodCoverage,
} from '../../domain/guest-voice-coverage'
import {
  assembleGuestVoiceV2,
  guestVoiceClaimsContext,
  projectGuestVoiceClaims,
  type GuestVoiceBuildInput,
  type GuestVoiceClaimsPeriod,
} from './guest-voice-v2-build'
import { issueCauseRows, topicIssueRows } from './guest-voice-v2-sections'
import {
  ISSUE,
  OTHER,
  group,
  groups as GROUPS,
  input,
  mention,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'

/** The build with every selected comment assessed and no year before it read. */
function period(build: GuestVoiceBuildInput): GuestVoiceClaimsPeriod {
  const comments = build.current.length
  const selected: PeriodCoverage = {
    startLocalDate: build.startLocalDate,
    endLocalDate: build.endLocalDate,
    liveReviewCount: comments,
    textReviewCount: comments,
    starOnlyCount: 0,
    breakdown: {
      status: 'known',
      analysedTextReviewCount: comments,
      pendingTextReviewCount: 0,
      unavailableTextReviewCount: 0,
    },
  }
  return {
    build,
    coverage: guestVoiceCoverage({
      selected,
      comparison: null,
      annual: { status: 'qualified', textReviewCount: null },
    }),
  }
}

/** A review of the room issue giving these causes, one mention each. */
const causes = (n: number, ...given: readonly string[]) =>
  review(n, {
    mentions: given.map((cause, mentionOrdinal) => mention({ cause, mentionOrdinal })),
  })

describe('section totals and summary populations', () => {
  it('preserves list caps and exposes exact eligible totals while topics deduplicate overlapping issues', () => {
    const groups = new Map(
      Array.from({ length: 30 }, (_, n) => [String(n), { ...group, id: String(n) }]),
    )
    const complaints = Array.from({ length: 9 }, (_, n) =>
      [0, 1, 2].map((k) =>
        review(n * 3 + k, { mentions: [mention({ issueGroupId: String(n) })] }),
      ),
    ).flat()
    const praise = Array.from({ length: 7 }, (_, n) =>
      [0, 1, 2].map((k) =>
        review(100 + n * 3 + k, {
          mentions: [mention({ issueGroupId: String(n + 9), polarity: 'positive' })],
        }),
      ),
    ).flat()
    const watch = Array.from({ length: 14 }, (_, n) =>
      review(200 + n, { mentions: [mention({ issueGroupId: String(n + 16) })] }),
    )
    const read = assembleGuestVoiceV2(
      input([...complaints, ...praise, ...watch], { groups }),
    ).read
    expect(read.sectionTotals).toEqual({ fixFirst: 9, guestsLove: 7, watch: 14 })
    expect(read.remainingCounts).toEqual({ fixFirst: 1, guestsLove: 2, watch: 2 })
    const claims = projectGuestVoiceClaims(
      period(input([...complaints, ...praise, ...watch], { groups })),
    )
    expect([claims.sectionTotals, claims.remainingCounts]).toEqual([
      read.sectionTotals,
      read.remainingCounts,
    ])
    expect([read.fixFirst.length, read.guestsLove.length, read.watch.length]).toEqual([
      8, 5, 12,
    ])
    const overlap = review(300, {
      mentions: [
        mention(),
        mention({ issueGroupId: OTHER }),
        mention({ polarity: 'positive' }),
      ],
    })
    const topic = assembleGuestVoiceV2(input([overlap])).read.everyTopic.find(
      (t) => t.topic === 'cleanliness',
    )
    expect(topic).toMatchObject({
      complaintReviews: 1,
      praiseReviews: 1,
      assessment: { mentionedReviewCount: 1, mixedReviewCount: 1 },
    })
  })
  it('keeps happy-share ordering ahead of unjudged topics with taxonomy order breaking ties', () => {
    const current = Array.from({ length: 6 }, (_, n) =>
      review(n, {
        mentions: [
          mention({ topic: 'staff_service', polarity: 'positive' }),
          mention({ topic: 'price_billing', polarity: n < 3 ? 'positive' : 'negative' }),
          mention({ topic: 'food_drink', polarity: n < 4 ? 'positive' : 'negative' }),
          mention({ topic: 'cleanliness', polarity: 'negative' }),
        ],
      }),
    )
    expect(
      assembleGuestVoiceV2(input(current))
        .read.everyTopic.slice(0, 4)
        .map((t) => [t.topic, t.assessment.status]),
    ).toEqual([
      ['cleanliness', 'needs_attention'],
      ['price_billing', 'mixed'],
      ['food_drink', 'doing_well'],
      ['staff_service', 'great'],
    ])
  })
})

describe('cause rows', () => {
  it('counts each review once per row and keeps two unlisted causes of one review in one row', () => {
    const build = input([
      causes(1, 'dusty', 'dusty'),
      causes(2, 'dusty', 'stained'),
      causes(3, 'stained', 'smelled of smoke', 'mouldy curtains'),
    ])
    const card = projectGuestVoiceClaims(period(build)).fixFirst[0]
    const weekly = assembleGuestVoiceV2(build).read.fixFirst[0]

    // Two of three reviews say dusty: the headline keeps to the object.
    expect(card?.title).toEqual({ text: 'Room', source: 'automatic' })
    expect(card?.causeRows).toEqual([
      { label: 'Dusty', reviewCount: 2 },
      { label: 'Stained', reviewCount: 2 },
      { label: 'Other details', reviewCount: 1 },
    ])
    // The Monday card keeps its own title and causes.
    expect(weekly?.title).toBe('Room — dusty')
    expect(weekly?.causes).toEqual([
      'Dusty',
      'Stained',
      'Mouldy curtains',
      'Smelled of smoke',
    ])
  })

  it('names a cause in the headline only while every counted review gives it', () => {
    const agreed = input([
      causes(1, 'dusty'),
      causes(2, 'dusty', 'stained'),
      causes(3, 'dusty'),
    ])
    // A correction changes one review's cause.
    const changed = input([
      causes(1, 'dusty'),
      causes(2, 'dusty', 'stained'),
      causes(3, 'stained'),
    ])

    expect(projectGuestVoiceClaims(period(agreed)).fixFirst[0]).toMatchObject({
      title: { text: 'Room — dusty', source: 'automatic' },
      causeRows: [
        { label: 'Dusty', reviewCount: 3 },
        { label: 'Stained', reviewCount: 1 },
      ],
    })
    expect(projectGuestVoiceClaims(period(changed)).fixFirst[0]).toMatchObject({
      title: { text: 'Room', source: 'automatic' },
      causeRows: [
        { label: 'Dusty', reviewCount: 2 },
        { label: 'Stained', reviewCount: 2 },
      ],
    })
  })

  it('places other details by its support, last on a tie, and shows four on a card', () => {
    const build = input([
      causes(1, 'dusty', 'stained'),
      causes(2, 'dusty', 'stained'),
      causes(3, 'dusty', 'dirty'),
      causes(4, 'dust', 'smelled of smoke'),
      causes(5, 'musty', 'peeling paint', 'cracked tiles'),
    ])
    const rows = [
      { label: 'Dusty', reviewCount: 3 },
      { label: 'Stained', reviewCount: 2 },
      { label: 'Other details', reviewCount: 2 },
      { label: 'Dirty', reviewCount: 1 },
      { label: 'Dust', reviewCount: 1 },
      { label: 'Musty', reviewCount: 1 },
    ]
    const context = guestVoiceClaimsContext(period(build))

    expect(issueCauseRows(context, ISSUE, 'complaint', 'cleanliness', Infinity)).toEqual(
      rows,
    )
    expect(
      projectGuestVoiceClaims(period(build), { context }).fixFirst[0]?.causeRows,
    ).toEqual(rows.slice(0, 4))
  })
})

describe('topic issue rows', () => {
  it('lists each named issue of a topic with its own rows, hidden ones too, and unassigned mentions last', () => {
    const groups = new Map(GROUPS)
    groups.set(OTHER, { ...group, id: OTHER, hidden: true })
    const build = input(
      [
        causes(1, 'dusty'),
        causes(2, 'dusty'),
        review(3, { mentions: [mention({ issueGroupId: OTHER, cause: 'stained' })] }),
        review(4, { mentions: [mention({ issueGroupId: null, cause: 'dust' })] }),
        review(5, { mentions: [mention({ issueGroupId: null, cause: 'gross' })] }),
        review(6, { mentions: [mention({ polarity: 'neutral', topic: 'safety' })] }),
      ],
      { groups },
    )
    const context = guestVoiceClaimsContext(period(build))

    expect(topicIssueRows(context, 'cleanliness', 'complaint')).toEqual([
      {
        issueId: ISSUE,
        name: { text: 'Room · 1', source: 'automatic' },
        reviewCount: 2,
        causeRows: [{ label: 'Dusty', reviewCount: 2 }],
      },
      {
        issueId: OTHER,
        name: { text: 'Room · 2', source: 'automatic' },
        reviewCount: 1,
        causeRows: [{ label: 'Stained', reviewCount: 1 }],
      },
      {
        issueId: null,
        name: { text: 'Cleanliness', source: 'automatic' },
        reviewCount: 2,
        causeRows: [
          { label: 'Dust', reviewCount: 1 },
          { label: 'Other details', reviewCount: 1 },
        ],
      },
    ])
    expect(topicIssueRows(context, 'cleanliness', 'praise')).toEqual([])
    // A neutral mention supports no issue row and stays in the topic's tally.
    expect(topicIssueRows(context, 'safety', 'complaint')).toEqual([])
    expect(
      assembleGuestVoiceV2(build).read.everyTopic.find((row) => row.topic === 'safety'),
    ).toMatchObject({
      neutralReviews: 1,
      assessment: { mentionedReviewCount: 1, neutralOnlyReviewCount: 1 },
    })
  })

  it('folds groups with no manager name and no reviewed object word into the last row', () => {
    const third = 'a0000000-0000-4000-8000-000000000003'
    const named = 'a0000000-0000-4000-8000-000000000004'
    const groups = new Map([
      ...GROUPS,
      [OTHER, { ...group, id: OTHER, canonicalThing: 'mila' }],
      [third, { ...group, id: third, canonicalThing: null }],
      [named, { ...group, id: named, canonicalThing: null, displayName: 'Curtains' }],
    ])
    const of = (issueGroupId: string, mentionOrdinal = 0) =>
      mention({ issueGroupId, cause: 'dusty', mentionOrdinal })
    const build = input(
      [
        causes(1, 'dusty'),
        review(2, { mentions: [of(OTHER), of(third, 1)] }),
        review(3, { mentions: [of(OTHER)] }),
        review(4, { mentions: [of(third)] }),
        review(5, { mentions: [of(named)] }),
      ],
      { groups },
    )
    const rows = topicIssueRows(
      guestVoiceClaimsContext(period(build)),
      'cleanliness',
      'complaint',
    )

    // The merged row has the most support and still stands last.
    expect(rows.map((row) => [row.issueId, row.name.text, row.reviewCount])).toEqual([
      [ISSUE, 'Room', 1],
      [named, 'Curtains', 1],
      [null, 'Cleanliness', 3],
    ])
    expect(rows.at(-1)?.causeRows).toEqual([{ label: 'Dusty', reviewCount: 3 }])
  })
})
