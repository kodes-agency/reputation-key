import { describe, expect, it } from 'vitest'
import type {
  ReviewPolarityV3,
  ReviewStrengthV3,
} from '#/shared/analysis/review-analysis-v3'
import type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
import {
  guestVoiceCoverage,
  type GuestVoiceCoverage,
  type PeriodCoverage,
} from '../../domain/guest-voice-coverage'
import {
  assembleGuestVoiceV2,
  projectGuestVoiceClaims,
  type GuestVoiceBuildInput,
} from './guest-voice-v2-build'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceMention,
  GuestVoiceReview,
  StarValue,
} from '../../guest-voice/guest-voice-v2-facts.contracts'

// Issues of an invented hotel. The ids are the shape of a real one and nothing else.
const AC = 'a0000000-0000-4000-8000-000000000001'
const SHOWER = 'a0000000-0000-4000-8000-000000000002'
const STAFF = 'a0000000-0000-4000-8000-000000000003'
const NOISE = 'a0000000-0000-4000-8000-000000000004'
const RAILING = 'a0000000-0000-4000-8000-000000000005'
const BREAKFAST = 'a0000000-0000-4000-8000-000000000006'

function group(
  id: string,
  topic: ReviewTopicV3,
  canonicalThing: string | null,
  over: Partial<GuestVoiceIssueGroup> = {},
): GuestVoiceIssueGroup {
  return { id, topic, canonicalThing, displayName: null, hidden: false, ...over }
}

const GROUPS: ReadonlyMap<string, GuestVoiceIssueGroup> = new Map(
  [
    group(AC, 'facilities_equipment', 'air conditioning'),
    group(SHOWER, 'facilities_equipment', 'shower'),
    group(STAFF, 'staff_service', null),
    group(NOISE, 'atmosphere_noise', 'street noise'),
    group(RAILING, 'safety', 'balcony railing'),
    group(BREAKFAST, 'food_drink', 'breakfast'),
  ].map((entry) => [entry.id, entry]),
)

type MentionSpec = Readonly<{
  group: string
  topic: ReviewTopicV3
  polarity: ReviewPolarityV3
  cause?: string | null
  strength?: ReviewStrengthV3
  namesPerson?: GuestVoiceMention['namesPerson']
}>

const complaint = (
  groupId: string,
  topic: ReviewTopicV3,
  cause: string | null = null,
  strength: ReviewStrengthV3 = 'clear',
): MentionSpec => ({ group: groupId, topic, polarity: 'negative', cause, strength })

const praise = (
  groupId: string,
  topic: ReviewTopicV3,
  cause: string | null = null,
  namesPerson: GuestVoiceMention['namesPerson'] = null,
): MentionSpec => ({ group: groupId, topic, polarity: 'positive', cause, namesPerson })

let counter = 0
function review(
  rating: StarValue,
  mentions: readonly MentionSpec[],
  over: Partial<GuestVoiceReview> = {},
): GuestVoiceReview {
  counter += 1
  return {
    reviewId: `b0000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    sourceEpoch: 0,
    sourceRevision: 1,
    analysisSequence: counter,
    localDate: '2026-10-10',
    rating,
    urgentReason: null,
    namesAPerson: mentions.some((spec) => (spec.namesPerson ?? null) !== null),
    mentions: mentions.map((spec, index) => ({
      mentionOrdinal: index,
      topic: spec.topic,
      polarity: spec.polarity,
      strength: spec.strength ?? 'clear',
      thing: null,
      cause: spec.cause ?? null,
      issueGroupId: spec.group,
      namesPerson: spec.namesPerson ?? null,
    })),
    ...over,
  }
}

/** n reviews of the same shape. */
function many(n: number, make: (index: number) => GuestVoiceReview) {
  return Array.from({ length: n }, (_, index) => make(index))
}

// 40 reviews with text and 20 with only stars in the window.
const STARS_OF_THE_WINDOW = [4, 6, 8, 18, 24] as const

function input(over: Partial<GuestVoiceBuildInput> = {}): GuestVoiceBuildInput {
  return {
    propertyId: '11111111-1111-4111-8111-111111111111',
    window: '90d',
    startLocalDate: '2026-08-02',
    endLocalDate: '2026-10-30',
    windowProvisional: false,
    comparisonProvisional: false,
    currentPopulation: [],
    population: { stars: STARS_OF_THE_WINDOW, textReviews: 40 },
    groups: GROUPS,
    current: [],
    baseline: [],
    ...over,
  }
}

// The selected dates of `input()` and the 365 days before them.
const SELECTED_DATES = { startLocalDate: '2026-08-02', endLocalDate: '2026-10-30' }
const COMPARISON_DATES = { startLocalDate: '2025-08-02', endLocalDate: '2026-08-01' }

function counts(
  dates: Readonly<{ startLocalDate: string; endLocalDate: string }>,
  comments: number,
  assessed: number,
  pending = 0,
): PeriodCoverage {
  return {
    ...dates,
    liveReviewCount: comments,
    textReviewCount: comments,
    starOnlyCount: 0,
    breakdown: {
      status: 'known',
      analysedTextReviewCount: assessed,
      pendingTextReviewCount: pending,
      unavailableTextReviewCount: comments - assessed - pending,
    },
  }
}

function coverage(
  selected: PeriodCoverage,
  comparison: PeriodCoverage | null,
): GuestVoiceCoverage {
  return guestVoiceCoverage({
    selected,
    comparison,
    annual: { status: 'qualified', textReviewCount: null },
  })
}

/** Every comment of both periods assessed. */
function whole(build: GuestVoiceBuildInput): GuestVoiceCoverage {
  return coverage(
    counts(SELECTED_DATES, build.current.length, build.current.length),
    counts(COMPARISON_DATES, build.baseline.length, build.baseline.length),
  )
}

const ids = (items: readonly Readonly<{ issueId: string }>[]) =>
  items.map((item) => item.issueId)

/**
 * 60 assessed reviews against 480 the year before: complaints about the air
 * conditioning rose, praise for staff fell, and two problems are named once each.
 */
function moves(over: Partial<GuestVoiceBuildInput> = {}): GuestVoiceBuildInput {
  const before = many(480, (index) =>
    review(
      5,
      index < 24
        ? [complaint(AC, 'facilities_equipment')]
        : index < 84
          ? [complaint(SHOWER, 'facilities_equipment')]
          : [praise(STAFF, 'staff_service')],
    ),
  )
  const current = [
    ...many(20, () => review(2, [complaint(AC, 'facilities_equipment', 'not working')])),
    ...many(40, (index) =>
      review(
        5,
        index < 20
          ? [praise(STAFF, 'staff_service', 'friendly')]
          : index === 20
            ? [complaint(NOISE, 'atmosphere_noise', 'loud music')]
            : index === 21
              ? [complaint(SHOWER, 'facilities_equipment')]
              : [],
      ),
    ),
  ]
  return input({
    population: { stars: [0, 20, 0, 0, 40], textReviews: 60 },
    current,
    baseline: before,
    ...over,
  })
}

describe('assembleGuestVoiceV2', () => {
  it('ranks a problem named in three reviews and keeps one or two on the watch list', () => {
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          ...many(3, () =>
            review(2, [complaint(AC, 'facilities_equipment', 'not working')]),
          ),
          ...many(2, () =>
            review(3, [complaint(SHOWER, 'facilities_equipment', 'cold')]),
          ),
          review(1, [complaint(NOISE, 'atmosphere_noise', 'loud')]),
        ],
      }),
    )

    expect(read.fixFirst.map((item) => item.title)).toEqual([
      'Air conditioning — not working',
    ])
    expect(read.fixFirst[0]).toMatchObject({
      issueId: AC,
      topic: 'facilities_equipment',
      causes: ['Not working'],
      urgentReason: null,
    })
    expect(read.watch).toMatchObject([
      {
        issueId: SHOWER,
        title: 'Shower — cold',
        topic: 'facilities_equipment',
        reviewCount: 2,
      },
      {
        issueId: NOISE,
        title: 'Street noise — loud',
        topic: 'atmosphere_noise',
        reviewCount: 1,
      },
    ])
  })

  it('ranks Fix first by the stars at stake, not by how often an issue is named', () => {
    // Shower: four reviews of 1 star. Air conditioning: five reviews of 4 stars, which cost little.
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          ...many(4, () => review(1, [complaint(SHOWER, 'facilities_equipment')])),
          ...many(5, () => review(4, [complaint(AC, 'facilities_equipment')])),
        ],
      }),
    )

    expect(read.fixFirst.map((item) => item.issueId)).toEqual([SHOWER, AC])
    expect(read.fixFirst[0]?.statistics.upTo).toBeGreaterThan(
      read.fixFirst[1]?.statistics.upTo ?? 0,
    )
  })

  it('counts a review that names an issue twice once', () => {
    const { read } = assembleGuestVoiceV2(
      input({
        current: many(3, () =>
          review(2, [
            complaint(AC, 'facilities_equipment', 'not working'),
            complaint(AC, 'facilities_equipment', 'noisy'),
          ]),
        ),
      }),
    )

    expect(read.fixFirst[0]?.statistics.reviewCount).toBe(3)
    expect(read.fixFirst[0]?.causes).toEqual(['Noisy', 'Not working'])
  })

  it('names an issue by what a manager called it, else the thing, else the topic', () => {
    const named = new Map(GROUPS)
    named.set(
      AC,
      group(AC, 'facilities_equipment', 'air conditioning', { displayName: 'Room AC' }),
    )
    const { read } = assembleGuestVoiceV2(
      input({
        groups: named,
        current: [
          ...many(3, () => review(2, [complaint(AC, 'facilities_equipment')])),
          ...many(3, () => review(2, [complaint(STAFF, 'staff_service')])),
        ],
      }),
    )

    expect(read.fixFirst.map((item) => item.title).sort()).toEqual([
      'Room AC',
      'Staff and service',
    ])
  })

  it('leaves a hidden issue out of every ranking but keeps it in the topic row', () => {
    const hiddenGroups = new Map(GROUPS)
    hiddenGroups.set(
      AC,
      group(AC, 'facilities_equipment', 'air conditioning', { hidden: true }),
    )
    const { read } = assembleGuestVoiceV2(
      input({
        groups: hiddenGroups,
        current: many(4, () => review(2, [complaint(AC, 'facilities_equipment')])),
      }),
    )

    expect(read.fixFirst).toEqual([])
    expect(read.watch).toMatchObject([])
    expect(
      read.everyTopic
        .filter((row) => row.statistics.reviewCount > 0)
        .map((row) => [row.topic, row.complaintReviews]),
    ).toEqual([['facilities_equipment', 4]])
  })

  it('lists praise from three reviews, most named first', () => {
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          ...many(5, () => review(5, [praise(STAFF, 'staff_service')])),
          ...many(3, () => review(5, [praise(BREAKFAST, 'food_drink', 'fresh')])),
          ...many(2, () => review(5, [praise(AC, 'facilities_equipment')])),
        ],
      }),
    )

    expect(read.guestsLove.map((item) => item.title)).toEqual([
      'Staff and service',
      'Breakfast — fresh',
    ])
    expect(read.guestsLove[0]?.statistics.shareText).toBe('5 of 10')
  })

  it('says how many reviews praise a team member by name, and nothing else about them', () => {
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          review(5, [praise(STAFF, 'staff_service', null, 'team_member')]),
          review(5, [praise(STAFF, 'staff_service', null, 'team_member')]),
          review(5, [praise(STAFF, 'staff_service', null, 'other')]),
          review(2, [
            { ...complaint(STAFF, 'staff_service'), namesPerson: 'team_member' },
          ]),
        ],
      }),
    )

    expect(read.staffPraise).toEqual({
      reviewCount: 2,
      inboxHref:
        '/inbox?propertyId=11111111-1111-4111-8111-111111111111&since=2026-08-02&until=2026-10-30',
    })
  })

  it('has no staff line when no review praises a team member by name', () => {
    const { read } = assembleGuestVoiceV2(
      input({ current: [review(5, [praise(STAFF, 'staff_service')])] }),
    )

    expect(read.staffPraise).toBeNull()
  })

  it('puts an Urgent review above everything, under the problem it reports, with its reason', () => {
    const urgent = review(
      1,
      [
        complaint(RAILING, 'safety', 'loose', 'strong'),
        complaint(AC, 'facilities_equipment', 'not working'),
      ],
      { urgentReason: 'safety' },
    )
    const { read } = assembleGuestVoiceV2(input({ current: [urgent] }))

    expect(read.urgent).toHaveLength(1)
    expect(read.urgent[0]).toMatchObject({
      issueId: RAILING,
      title: 'Balcony railing — loose',
      topic: 'safety',
      urgentReason: 'safety',
      causes: ['Loose'],
    })
    expect(read.urgentOtherCount).toBeUndefined()
  })

  it('floats an issue with an Urgent review to the top of Fix first', () => {
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          ...many(5, () => review(1, [complaint(SHOWER, 'facilities_equipment')])),
          ...many(3, () => review(4, [complaint(AC, 'facilities_equipment')])),
          review(4, [complaint(AC, 'facilities_equipment')], { urgentReason: 'health' }),
        ],
      }),
    )

    expect(read.fixFirst.map((item) => item.issueId)).toEqual([AC, SHOWER])
    expect(read.fixFirst[0]?.urgentReason).toBe('health')
  })

  it('shows the most severe reason when one issue has Urgent reviews of several kinds', () => {
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          review(1, [complaint(AC, 'facilities_equipment')], {
            urgentReason: 'legal_threat',
          }),
          review(1, [complaint(AC, 'facilities_equipment')], { urgentReason: 'safety' }),
        ],
      }),
    )

    expect(read.urgent).toHaveLength(1)
    expect(read.urgent[0]?.urgentReason).toBe('safety')
  })

  it('does not drop an Urgent review that names no problem: it is counted as other', () => {
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          review(1, [], { urgentReason: 'legal_threat' }),
          review(1, [praise(STAFF, 'staff_service')], { urgentReason: 'discrimination' }),
        ],
      }),
    )

    expect(read.urgent).toEqual([])
    expect(read.urgentOtherCount).toBe(2)
  })

  it('keeps an Urgent review visible when a manager has hidden its issue', () => {
    const hiddenGroups = new Map(GROUPS)
    hiddenGroups.set(
      RAILING,
      group(RAILING, 'safety', 'balcony railing', { hidden: true }),
    )
    const { read } = assembleGuestVoiceV2(
      input({
        groups: hiddenGroups,
        current: [
          review(1, [complaint(RAILING, 'safety', 'loose')], { urgentReason: 'safety' }),
        ],
      }),
    )

    expect(read.urgent.map((item) => item.issueId)).toEqual([RAILING])
    expect(read.watch).toMatchObject([])
  })

  it('reports the moves the engine calls likely, bad news before good', () => {
    const { read } = assembleGuestVoiceV2(moves())

    expect(
      read.whatChanged.map((item) => [item.issueId, item.change, item.polarity]),
    ).toEqual([
      [AC, 'rising', 'complaint'],
      [STAFF, 'falling', 'praise'],
    ])
    expect(read.whatChanged.every((item) => item.evidenceLevel === 'likely')).toBe(true)
    expect(read.inShort.map((line) => line.kind)).toEqual([
      'fix_first',
      'protect',
      'change',
    ])
  })

  it('reports a problem that eased as good news, once it still has four reviews to stand on', () => {
    const before = many(480, (index) =>
      review(5, index < 120 ? [complaint(SHOWER, 'facilities_equipment')] : []),
    )
    const current = [
      ...many(4, () => review(2, [complaint(SHOWER, 'facilities_equipment')])),
      ...many(56, () => review(5, [])),
    ]
    const { read } = assembleGuestVoiceV2(
      input({
        currentPopulation: [],
        population: { stars: [0, 4, 0, 0, 56], textReviews: 60 },
        current,
        baseline: before,
      }),
    )

    expect(
      read.whatChanged.map((item) => [item.issueId, item.change, item.polarity]),
    ).toEqual([[SHOWER, 'falling', 'complaint']])
  })

  it('does not report a move for a problem the window names in fewer than four reviews', () => {
    const before = many(480, (index) =>
      review(5, index < 120 ? [complaint(SHOWER, 'facilities_equipment')] : []),
    )
    const current = [
      ...many(2, () => review(2, [complaint(SHOWER, 'facilities_equipment')])),
      ...many(58, () => review(5, [])),
    ]
    const { read } = assembleGuestVoiceV2(
      input({
        currentPopulation: [],
        population: { stars: [0, 2, 0, 0, 58], textReviews: 60 },
        current,
        baseline: before,
      }),
    )

    expect(read.whatChanged).toEqual([])
  })

  it('claims no change while reviews are still being analysed', () => {
    const { read } = assembleGuestVoiceV2(
      moves({ windowProvisional: true, comparisonProvisional: true }),
    )

    expect(read.windowProvisional).toBe(true)
    expect(read.comparisonProvisional).toBe(true)
    expect(read.whatChanged).toEqual([])
    expect(read.fixFirst[0]?.statistics.change).toBe('unknown')
    expect(read.inShort.map((line) => line.kind)).toEqual(['fix_first', 'protect'])
  })

  it('reports every topic named, the most named first, with praise, complaint and neutral reviews', () => {
    const neutral: MentionSpec = {
      group: BREAKFAST,
      topic: 'food_drink',
      polarity: 'neutral',
    }
    const { read } = assembleGuestVoiceV2(
      input({
        current: [
          review(5, [
            praise(STAFF, 'staff_service'),
            complaint(AC, 'facilities_equipment'),
          ]),
          review(4, [praise(STAFF, 'staff_service')]),
          review(3, [neutral]),
          review(2, [
            complaint(AC, 'facilities_equipment'),
            praise(AC, 'facilities_equipment'),
          ]),
        ],
      }),
    )

    expect(
      read.everyTopic
        .filter((row) => row.statistics.reviewCount > 0)
        .map((row) => [
          row.topic,
          row.praiseReviews,
          row.complaintReviews,
          row.neutralReviews,
          row.statistics.reviewCount,
        ]),
    ).toEqual([
      ['staff_service', 2, 0, 0, 2],
      ['food_drink', 0, 0, 1, 1],
      ['facilities_equipment', 1, 2, 0, 2],
    ])
  })

  it('states what the window holds, and counts the reviews with only stars', () => {
    const { read } = assembleGuestVoiceV2(input())

    expect(read).toMatchObject({
      status: 'ready',
      readModelVersion: 'guest-voice-read-v2',
      statisticsVersion: 'guest-voice-statistics-v2',
      window: '90d',
      startLocalDate: '2026-08-02',
      endLocalDate: '2026-10-30',
      dataThroughLocalDate: '2026-10-30',
      basis: { textReviewCount: 40, starOnlyCount: 20 },
      fixFirst: [],
      watch: [],
      guestsLove: [],
      whatChanged: [],
      inShort: [],
      staffPraise: null,
    })
  })

  it('sends the Monday read alone, with no review put forward to quote', () => {
    const built = assembleGuestVoiceV2(
      input({
        current: many(3, () =>
          review(2, [complaint(AC, 'facilities_equipment', 'not working')]),
        ),
      }),
    )

    expect(Object.keys(built)).toEqual(['read'])
    expect(built.read.fixFirst.map((item) => item.issueId)).toEqual([AC])
  })
})

describe('projectGuestVoiceClaims', () => {
  it('keeps every list in the Monday order and labels only what was selected', () => {
    const build = moves()
    const { read } = assembleGuestVoiceV2(build)
    const claims = projectGuestVoiceClaims({ build, coverage: whole(build) })

    expect(ids(read.fixFirst)).toEqual([AC])
    expect(ids(read.guestsLove)).toEqual([STAFF])
    expect(ids(read.watch)).toEqual([SHOWER, NOISE])
    expect(ids(read.whatChanged)).toEqual([AC, STAFF])
    expect(ids(claims.fixFirst)).toEqual(ids(read.fixFirst))
    expect(ids(claims.guestsLove)).toEqual(ids(read.guestsLove))
    expect(ids(claims.watch)).toEqual(ids(read.watch))
    expect(ids(claims.whatChanged)).toEqual(ids(read.whatChanged))
    expect(claims.sectionTotals).toEqual(read.sectionTotals)
    expect(claims.remainingCounts).toEqual(read.remainingCounts)
    expect(claims.fixFirst[0]).toEqual({
      issueId: AC,
      topic: 'facilities_equipment',
      answerName: 'Facilities and equipment',
      title: { text: 'Air conditioning — not working', source: 'automatic' },
      lastMentionedLocalDate: '2026-10-10',
      statistics: read.fixFirst[0]?.statistics,
      causeRows: [{ label: 'Not working', reviewCount: 20 }],
      urgentReason: null,
    })
    expect(claims.guestsLove[0]).toMatchObject({
      title: { text: 'Staff and service — friendly', source: 'automatic' },
      causeRows: [{ label: 'Friendly', reviewCount: 20 }],
    })
    // Watch keeps the weekly titles' order; an unlisted cause never reaches a label.
    expect(claims.watch.map((card) => card.title.text)).toEqual([
      'Shower',
      'Street noise',
    ])
    expect(claims.whatChanged.map((card) => [card.issueId, card.change])).toEqual([
      [AC, 'rising'],
      [STAFF, 'falling'],
    ])
    expect(claims.inShort.map((line) => line.text)).toEqual([
      'Air conditioning is the top problem: 20 of 60 assessed reviews.',
      'Staff and service is what customers praise most: 20 of 60 assessed reviews.',
      'Air conditioning complaints are rising: 20 of 60 assessed reviews now, more often than in the 12 months before.',
    ])
    // No guest's words, review ids, quotes or legacy cause strings travel.
    expect(JSON.stringify(claims)).not.toMatch(/loud music|b0000000-|"causes"|"quote"/)
  })

  it('keeps thirteen tied Watch entries in their twelve Monday places under new labels', () => {
    // Every object is unlisted, so every label falls back to the same topic and is told
    // apart by issue-id order: the reverse of the internal titles' order.
    const widgets = Array.from({ length: 13 }, (_, index) => ({
      id: `c0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      thing: `${String.fromCharCode(109 - index)}-widget`,
    }))
    const groups = new Map(GROUPS)
    for (const widget of widgets)
      groups.set(widget.id, group(widget.id, 'facilities_equipment', widget.thing))
    const build = input({
      groups,
      current: widgets.map((widget) =>
        review(2, [complaint(widget.id, 'facilities_equipment')]),
      ),
    })
    const { read } = assembleGuestVoiceV2(build)
    const claims = projectGuestVoiceClaims({ build, coverage: whole(build) })

    expect(read.watch.map((item) => item.title)).toEqual(
      'ABCDEFGHIJKL'.split('').map((letter) => `${letter}-widget`),
    )
    expect(ids(claims.watch)).toEqual(ids(read.watch))
    expect(claims.watch.map((card) => card.title.text)).toEqual(
      Array.from(
        { length: 12 },
        (_, index) => `Facilities and equipment · ${13 - index}`,
      ),
    )
    expect(claims.sectionTotals.watch).toBe(13)
    expect(claims.remainingCounts.watch).toBe(1)
  })

  it('keeps a hidden urgent issue in serious reports alone and takes each card’s reason from its concern groups', () => {
    const groups = new Map(GROUPS)
    groups.set(RAILING, group(RAILING, 'safety', 'balcony railing', { hidden: true }))
    // Each urgent review reports the railing first and also the air conditioning.
    const build = input({
      groups,
      current: many(3, () =>
        review(
          1,
          [
            complaint(RAILING, 'safety', 'loose', 'strong'),
            complaint(AC, 'facilities_equipment', 'not working'),
          ],
          { urgentReason: 'safety' },
        ),
      ),
    })
    const { read } = assembleGuestVoiceV2(build)
    const claims = projectGuestVoiceClaims({ build, coverage: whole(build) })

    expect(ids(read.urgent)).toEqual([RAILING])
    expect(read.fixFirst.map((item) => [item.issueId, item.urgentReason])).toEqual([
      [AC, 'safety'],
    ])
    expect(claims.fixFirst.map((card) => [card.issueId, card.urgentReason])).toEqual([
      [AC, null],
    ])
    expect(claims).not.toHaveProperty('urgent')
    expect(claims).not.toHaveProperty('urgentOtherCount')
    expect(claims.seriousConcerns).toEqual({
      items: [
        {
          key: `issue:${RAILING}:safety`,
          issueId: RAILING,
          urgentReason: 'safety',
          topic: 'safety',
          title: 'Reported safety concern',
          issueName: { text: 'Safety', source: 'automatic' },
          reviewCount: 3,
          lastReportedLocalDate: '2026-10-10',
        },
      ],
      additionalItems: [],
      groupCount: 1,
      reviewCount: 3,
      remainingGroupCount: 0,
      remainingReviewCount: 0,
      coverage: 'complete',
    })
  })

  it.each([
    ['the selected dates still wait', counts(SELECTED_DATES, 62, 60, 2), 480],
    ['the year before holds an unassessed comment', counts(SELECTED_DATES, 60, 60), 481],
    ['the year before was not read', counts(SELECTED_DATES, 60, 60), null],
  ] as const)('claims no change when %s', (_, selected, comparisonComments) => {
    const build = moves()
    const claims = projectGuestVoiceClaims({
      build,
      coverage: coverage(
        selected,
        comparisonComments === null
          ? null
          : counts(COMPARISON_DATES, comparisonComments, 480),
      ),
    })

    expect(assembleGuestVoiceV2(build).read.whatChanged).not.toEqual([])
    expect(claims.whatChanged).toEqual([])
    expect(claims.inShort.map((line) => line.kind)).toEqual(['fix_first', 'protect'])
    for (const statistics of [
      ...claims.fixFirst.map((card) => card.statistics),
      ...claims.guestsLove.map((card) => card.statistics),
      ...claims.everyTopic.map((row) => row.statistics),
    ])
      expect(statistics.change).toBe('unknown')
    expect(JSON.stringify(claims)).not.toMatch(/rising|falling|more often|less often/)
  })

  it('links staff praise to the Inbox search only for a reader who may search', () => {
    const build = input({
      current: [review(5, [praise(STAFF, 'staff_service', null, 'team_member')])],
    })
    const period = { build, coverage: whole(build) }

    expect(projectGuestVoiceClaims(period).staffPraise).toEqual({
      reviewCount: 1,
      inboxHref: null,
    })
    expect(
      projectGuestVoiceClaims(period, { inboxSearch: 'permitted' }).staffPraise,
    ).toEqual({
      reviewCount: 1,
      inboxHref:
        '/inbox?propertyId=11111111-1111-4111-8111-111111111111&since=2026-08-02&until=2026-10-30',
    })
  })
})
