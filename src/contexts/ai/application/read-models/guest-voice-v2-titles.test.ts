import { describe, expect, it } from 'vitest'
import { causeCounts } from './guest-voice-v2-causes'
import { tallyIssues } from './guest-voice-v2-tally'
import {
  interactiveCauseRows,
  interactiveConcernLabels,
  interactiveIssueLabels,
  issueAnswerName,
  issueDisplayTitle,
  issueTitles,
} from './guest-voice-v2-titles'
import { isApprovedAutomaticLabel } from '../../guest-voice/guest-voice-labels.contracts'
import type { GuestVoiceIssueGroup } from '../../guest-voice/guest-voice-v2-facts.contracts'
import {
  ISSUE,
  OTHER,
  group,
  groups,
  mention,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'

describe('issue titles', () => {
  it('counts causes once per review, respects manager names, keeps polarity titles separate', () => {
    const tallies = tallyIssues([
      review(1, {
        mentions: [
          mention(),
          mention(),
          mention({ polarity: 'positive', cause: 'comfortable' }),
        ],
      }),
      review(2, { mentions: [mention({ cause: 'worn furniture' })] }),
    ])
    const complaint = tallies.get(`${ISSUE}:complaint`)!
    expect(causeCounts(complaint)).toEqual([
      { cause: 'musty smell', reviewCount: 1 },
      { cause: 'worn furniture', reviewCount: 1 },
    ])
    expect(issueDisplayTitle(group, complaint)).toBe('Room — musty smell')
    expect(issueDisplayTitle({ ...group, displayName: 'Our ROOM' }, complaint)).toBe(
      'Our ROOM',
    )
    expect(issueDisplayTitle({ ...group, displayName: ' ' }, complaint)).toBe(
      'Room — musty smell',
    )
    expect(issueAnswerName(group, complaint)).toBe('Cleanliness')
    expect(issueDisplayTitle(group, tallies.get(`${ISSUE}:praise`)!)).toBe(
      'Room — comfortable',
    )
  })
  it('disambiguates automatic titles and never alters duplicate manager renames', () => {
    const tallies = [
      ...tallyIssues([
        review(1),
        review(2, { mentions: [mention({ issueGroupId: OTHER })] }),
      ]).values(),
    ]
    const titles = issueTitles(tallies, groups)
    expect([...titles]).toEqual([
      [ISSUE, 'Room — musty smell (Cleanliness) · 00000001'],
      [OTHER, 'Room — musty smell (Cleanliness) · 00000002'],
    ])
    expect([
      ...issueTitles(
        tallies,
        new Map([...groups].map(([id, g]) => [id, { ...g, displayName: 'Same' }])),
      ).values(),
    ]).toEqual(['Same', 'Same'])
  })
})

it('uses topic labels before id suffixes, independent of tally order', () => {
  const third = 'a0000000-0000-4000-8000-000000000003'
  const crossTopic = new Map([
    ...groups,
    [third, { ...group, id: third, topic: 'facilities_equipment' as const }],
  ])
  const tallies = [
    ...tallyIssues([
      review(1),
      review(2, { mentions: [mention({ issueGroupId: OTHER })] }),
      review(3, {
        mentions: [mention({ issueGroupId: third, topic: 'facilities_equipment' })],
      }),
    ]).values(),
  ]
  const expected = new Map([
    [ISSUE, 'Room — musty smell (Cleanliness) · 00000001'],
    [OTHER, 'Room — musty smell (Cleanliness) · 00000002'],
    [third, 'Room — musty smell (Facilities and equipment)'],
  ])
  expect(issueTitles(tallies, crossTopic)).toEqual(expected)
  expect(issueTitles([...tallies].reverse(), crossTopic)).toEqual(expected)
})

describe('interactive labels, applied after selection', () => {
  const third = 'a0000000-0000-4000-8000-000000000003'
  const labelsOf = (
    reviews: Parameters<typeof tallyIssues>[0],
    issueGroups: ReadonlyMap<string, GuestVoiceIssueGroup> = groups,
  ) => interactiveIssueLabels(tallyIssues(reviews).values(), issueGroups)
  const complaint = (id: string) => `${id}:complaint`

  it('names a tabled cause only when every counted review gives it', () => {
    const unanimous = labelsOf([
      review(1, {
        mentions: [mention({ cause: 'dusty' }), mention({ cause: 'Dusty ' })],
      }),
      review(2, {
        mentions: [mention({ cause: 'dusty' }), mention({ cause: 'stained' })],
      }),
    ])
    expect(unanimous.get(complaint(ISSUE))).toEqual({
      title: { text: 'Room — dusty', source: 'automatic' },
      name: { text: 'Room', source: 'automatic' },
    })
    const minority = labelsOf([
      review(1, { mentions: [mention({ cause: 'dusty' })] }),
      review(2, { mentions: [mention({ cause: 'dusty' })] }),
      review(3, { mentions: [mention({ cause: 'stained' })] }),
    ])
    expect(minority.get(complaint(ISSUE))?.title.text).toBe('Room')
  })

  it('applies the same rule to a corrected cause and withholds unlisted words', () => {
    // A manager's corrected cause reaches the facts as the effective cause.
    const corrected = labelsOf([
      review(1, { mentions: [mention({ cause: 'dirty' })] }),
      review(2, { mentions: [mention({ cause: 'dirty' })] }),
    ])
    expect(corrected.get(complaint(ISSUE))?.title.text).toBe('Room — dirty')
    const unlisted = labelsOf([
      review(1, { mentions: [mention({ cause: 'musty smell' })] }),
      review(2, { mentions: [mention({ cause: 'musty smell' })] }),
    ])
    expect(unlisted.get(complaint(ISSUE))?.title.text).toBe('Room')
    const wrongSense = labelsOf([
      review(1, { mentions: [mention({ polarity: 'positive', cause: 'dusty' })] }),
    ])
    expect(wrongSense.get(`${ISSUE}:praise`)?.title.text).toBe('Room')
  })

  it('rejects planted names in the object or the cause and sensitive singletons', () => {
    const planted = new Map([
      [ISSUE, { ...group, canonicalThing: 'mila' }],
      [OTHER, { ...group, id: OTHER, canonicalThing: 'room mila' }],
      [
        third,
        {
          ...group,
          id: third,
          topic: 'staff_service' as const,
          canonicalThing: 'assistant mila',
        },
      ],
    ])
    const labels = labelsOf(
      [
        review(1, { mentions: [mention({ cause: 'mila' })] }),
        review(2, { mentions: [mention({ issueGroupId: OTHER, cause: 'dusty mila' })] }),
        review(3, {
          mentions: [
            mention({
              issueGroupId: third,
              topic: 'staff_service',
              cause: 'health disclosure',
            }),
          ],
        }),
      ],
      planted,
    )
    expect(labels.get(complaint(ISSUE))?.title.text).toBe('Cleanliness · 1')
    expect(labels.get(complaint(OTHER))?.title.text).toBe('Cleanliness · 2')
    expect(labels.get(complaint(third))?.title.text).toBe('Staff and service')
    for (const label of labels.values()) {
      expect(label.title.text).not.toMatch(/mila|chef|health|disclosure/iu)
      expect(isApprovedAutomaticLabel(label.title.text)).toBe(true)
      expect(isApprovedAutomaticLabel(label.name.text)).toBe(true)
    }
  })

  it('keeps an explicit rename verbatim and marked as the manager’s', () => {
    const renamed = new Map([
      [ISSUE, { ...group, displayName: 'Our ROOM' }],
      [OTHER, { ...group, id: OTHER }],
    ])
    const labels = labelsOf(
      [
        review(1, { mentions: [mention({ cause: 'dusty' })] }),
        review(2, { mentions: [mention({ issueGroupId: OTHER, cause: 'dusty' })] }),
      ],
      renamed,
    )
    expect(labels.get(complaint(ISSUE))).toEqual({
      title: { text: 'Our ROOM', source: 'manager' },
      name: { text: 'Our ROOM', source: 'manager' },
    })
    expect(labels.get(complaint(OTHER))?.title).toEqual({
      text: 'Room — dusty',
      source: 'automatic',
    })
  })

  it('tells duplicate fallbacks apart by topic, then number, in issue-id order', () => {
    const shower = { ...group, canonicalThing: 'shower' }
    const crossTopic = new Map([
      [ISSUE, shower],
      [OTHER, { ...shower, id: OTHER }],
      [third, { ...shower, id: third, topic: 'facilities_equipment' as const }],
    ])
    const reviews = [
      review(1),
      review(2, { mentions: [mention({ issueGroupId: OTHER })] }),
      review(3, {
        mentions: [mention({ issueGroupId: third, topic: 'facilities_equipment' })],
      }),
    ]
    const expected = {
      [complaint(ISSUE)]: 'Shower (Cleanliness) · 1',
      [complaint(OTHER)]: 'Shower (Cleanliness) · 2',
      [complaint(third)]: 'Shower (Facilities and equipment)',
    }
    const text = (labels: ReturnType<typeof labelsOf>) =>
      Object.fromEntries([...labels].map(([key, l]) => [key, l.title.text]))
    expect(text(labelsOf(reviews, crossTopic))).toEqual(expected)
    expect(text(labelsOf([...reviews].reverse(), crossTopic))).toEqual(expected)
  })

  it('labels hidden issues and keeps each sense separate', () => {
    const hidden = new Map([
      [ISSUE, group],
      [OTHER, { ...group, id: OTHER, hidden: true }],
    ])
    const labels = labelsOf(
      [
        review(1, {
          mentions: [mention(), mention({ polarity: 'positive', cause: null })],
        }),
        review(2, { mentions: [mention({ issueGroupId: OTHER })] }),
      ],
      hidden,
    )
    expect(labels.get(complaint(OTHER))?.title.text).toBe('Room · 2')
    expect(labels.get(`${ISSUE}:praise`)?.title.text).toBe('Room')
  })

  it('leaves the weekly titles unchanged', () => {
    const tally = tallyIssues([
      review(1, { mentions: [mention({ cause: 'mila' })] }),
    ]).get(complaint(ISSUE))!
    expect(issueDisplayTitle(group, tally)).toBe('Room — mila')
  })
})

describe('interactive concern labels', () => {
  it('lead with the fixed reason and tell groups apart across the whole set', () => {
    const labels = interactiveConcernLabels([
      { key: 'other:health', issueId: null, urgentReason: 'health', topic: null },
      {
        key: `issue:${OTHER}:health`,
        issueId: OTHER,
        urgentReason: 'health',
        topic: 'cleanliness',
      },
      {
        key: `issue:${ISSUE}:health`,
        issueId: ISSUE,
        urgentReason: 'health',
        topic: 'cleanliness',
      },
      {
        key: `issue:${ISSUE}:safety`,
        issueId: ISSUE,
        urgentReason: 'safety',
        topic: 'cleanliness',
      },
    ])
    expect(Object.fromEntries(labels)).toEqual({
      'other:health': 'Reported health concern · 1',
      [`issue:${ISSUE}:health`]: 'Reported health concern · 2',
      [`issue:${OTHER}:health`]: 'Reported health concern · 3',
      [`issue:${ISSUE}:safety`]: 'Reported safety concern',
    })
  })

  it('adds the topic when it separates groups', () => {
    const labels = interactiveConcernLabels([
      { key: 'a', issueId: ISSUE, urgentReason: 'health', topic: 'cleanliness' },
      { key: 'b', issueId: OTHER, urgentReason: 'health', topic: 'food_drink' },
      { key: 'c', issueId: null, urgentReason: 'health', topic: null },
    ])
    expect(Object.fromEntries(labels)).toEqual({
      a: 'Reported health concern (Cleanliness)',
      b: 'Reported health concern (Food and drink)',
      c: 'Reported health concern',
    })
  })
})

describe('interactive cause rows', () => {
  const rowsOf = (reviews: Parameters<typeof tallyIssues>[0], limit?: number) =>
    interactiveCauseRows(
      tallyIssues(reviews).get(`${ISSUE}:complaint`)!,
      'cleanliness',
      limit,
    )

  it('counts each review once per row and merges unlisted causes into Other details', () => {
    expect(
      rowsOf([
        review(1, {
          mentions: [
            mention({ cause: 'dusty' }),
            mention({ cause: 'dusty' }),
            mention({ cause: 'musty smell' }),
            mention({ cause: 'mila' }),
          ],
        }),
        review(2, {
          mentions: [mention({ cause: 'dusty' }), mention({ cause: 'stained' })],
        }),
        review(3, {
          mentions: [mention({ cause: 'stained' }), mention({ cause: null })],
        }),
      ]),
    ).toEqual([
      { label: 'Dusty', reviewCount: 2 },
      { label: 'Stained', reviewCount: 2 },
      { label: 'Other details', reviewCount: 1 },
    ])
  })

  it('places Other details by its support, last on ties, then caps', () => {
    const rows = rowsOf([
      review(1, {
        mentions: [mention({ cause: 'odd smell' }), mention({ cause: 'dirty' })],
      }),
      review(2, { mentions: [mention({ cause: 'odd stain' })] }),
      review(3, { mentions: [mention({ cause: 'dust' })] }),
      review(4, { mentions: [mention({ cause: 'dust' })] }),
      review(5, { mentions: [mention({ cause: 'musty' })] }),
    ])
    expect(rows).toEqual([
      { label: 'Dust', reviewCount: 2 },
      { label: 'Other details', reviewCount: 2 },
      { label: 'Dirty', reviewCount: 1 },
      { label: 'Musty', reviewCount: 1 },
    ])
    expect(
      rowsOf(
        [
          review(1, { mentions: [mention({ cause: 'odd smell' })] }),
          review(2, { mentions: [mention({ cause: 'dirty' })] }),
          review(3, { mentions: [mention({ cause: 'dust' })] }),
        ],
        2,
      ),
    ).toEqual([
      { label: 'Dirty', reviewCount: 1 },
      { label: 'Dust', reviewCount: 1 },
    ])
  })
})
