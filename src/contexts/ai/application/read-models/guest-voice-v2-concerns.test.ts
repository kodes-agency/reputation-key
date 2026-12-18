import { describe, expect, it } from 'vitest'
import {
  guestVoiceCoverage,
  type PeriodCoverage,
} from '../../domain/guest-voice-coverage'
import {
  projectSeriousReports,
  type GuestVoiceBuildInput,
  type GuestVoiceClaimsPeriod,
} from './guest-voice-v2-build'
import {
  concernCoverage,
  groupSeriousConcerns,
  seriousConcerns,
  type ConcernGroup,
} from './guest-voice-v2-concerns'
import { planConcernExamples, shownExamples } from './guest-voice-v2-evidence'
import {
  ISSUE,
  OTHER,
  group,
  groups,
  input,
  mention,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'

function known(comments: number, assessed: number, pending = 0): PeriodCoverage {
  return {
    startLocalDate: '2026-08-02',
    endLocalDate: '2026-10-30',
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

/** The build with every one of its comments assessed. */
function period(build: GuestVoiceBuildInput): GuestVoiceClaimsPeriod {
  const comments = build.population.textReviews
  return {
    build,
    coverage: guestVoiceCoverage({
      selected: known(comments, comments),
      comparison: null,
      annual: { status: 'qualified', textReviewCount: null },
    }),
  }
}

/** Each group's exact members, by key. */
const members = (concerns: readonly ConcernGroup[]) =>
  Object.fromEntries(
    concerns.map((c) => [c.item.key, c.reviews.map((r) => r.reviewId).sort()]),
  )
const idOf = (n: number) => review(n).reviewId

/** The links a group's detail may show when the Inbox lets the reader open only `permitted`. */
const linksOf = (concern: ConcernGroup, permitted: ReadonlySet<string>) =>
  shownExamples(
    planConcernExamples(concern.reviews, concern.item.issueId).candidates.filter((c) =>
      permitted.has(c.reviewId),
    ),
  ).map((c) => c.reviewId)

describe('serious concern membership', () => {
  it('uses urgent members only, splits reasons, retains hidden issues and reason-only reports', () => {
    const current = [
      review(1, { urgentReason: 'health' }),
      review(2, { urgentReason: 'health', localDate: '2026-10-20' }),
      review(3, { urgentReason: 'safety' }),
      review(4, { urgentReason: 'health', mentions: [] }),
      review(5, { localDate: '2026-10-30' }),
    ]
    const concerns = seriousConcerns(
      groupSeriousConcerns(current, new Map([[ISSUE, { ...group, hidden: true }]])),
      false,
    )
    expect(concerns).toMatchObject({
      groupCount: 3,
      reviewCount: 4,
      remainingGroupCount: 0,
      coverage: 'complete',
    })
    expect(concerns.items[0]).toMatchObject({
      key: `issue:${ISSUE}:health`,
      reviewCount: 2,
      lastReportedLocalDate: '2026-10-20',
    })
    expect(concerns.items.find((c) => c.issueId === null)?.title).toBe(
      'Reported health concerns',
    )
  })
  it('chooses safety then strength then ordinal, ignores removed/non-surviving issues and keeps urgent flags', () => {
    const current = [
      review(1, {
        urgentReason: 'safety',
        mentions: [
          mention({ strength: 'strong' }),
          mention({
            topic: 'safety',
            issueGroupId: OTHER,
            strength: 'mild',
            mentionOrdinal: 1,
          }),
        ],
      }),
    ]
    expect(groupSeriousConcerns(current, groups)[0]?.item.issueId).toBe(OTHER)
    expect(groupSeriousConcerns(current, new Map())[0]?.item.key).toBe('other:safety')
    expect(
      groupSeriousConcerns(
        [
          review(2, {
            urgentReason: 'safety',
            mentions: [mention({ polarity: 'neutral' })],
          }),
        ],
        groups,
      )[0]?.item.issueId,
    ).toBeNull()
  })
  it('reports exact group/report overflow and provisional empty coverage', () => {
    const manyGroups = new Map(
      Array.from({ length: 12 }, (_, n) => [String(n), { ...group, id: String(n) }]),
    )
    const reviews = [...manyGroups.keys()].flatMap((id, n) => [
      review(n, { urgentReason: 'health', mentions: [mention({ issueGroupId: id })] }),
      review(100 + n, {
        urgentReason: 'health',
        mentions: [mention({ issueGroupId: id })],
      }),
    ])
    expect(
      seriousConcerns(groupSeriousConcerns(reviews, manyGroups), false),
    ).toMatchObject({
      groupCount: 12,
      reviewCount: 24,
      remainingGroupCount: 2,
      remainingReviewCount: 4,
    })
    expect(seriousConcerns([], true).coverage).toBe('provisional')
  })
})

describe('serious report groups on interactive reads', () => {
  it('keeps exact members by reason and primary issue: shared, absent, duplicated and hidden', () => {
    const hidden = new Map([
      [ISSUE, group],
      [OTHER, { ...group, id: OTHER, hidden: true }],
    ])
    const current = [
      review(1, { urgentReason: 'health' }),
      // Names both issues; the first named leads.
      review(2, {
        urgentReason: 'health',
        mentions: [mention(), mention({ issueGroupId: OTHER, mentionOrdinal: 1 })],
      }),
      review(3, { urgentReason: 'safety' }),
      // Its issue is gone: the report keeps its reason alone.
      review(4, {
        urgentReason: 'health',
        mentions: [mention({ issueGroupId: 'a0000000-0000-4000-8000-0000000000ff' })],
      }),
      review(5, { urgentReason: 'health', mentions: [mention({ issueGroupId: OTHER })] }),
      // The same review read twice counts once.
      review(1, { urgentReason: 'health' }),
      review(6),
    ]

    const concerns = groupSeriousConcerns(current, hidden)

    expect(members(concerns)).toEqual({
      [`issue:${ISSUE}:health`]: [idOf(1), idOf(2)],
      [`issue:${ISSUE}:safety`]: [idOf(3)],
      'other:health': [idOf(4)],
      [`issue:${OTHER}:health`]: [idOf(5)],
    })
    // Most reports first, then the latest day, then the key: the weekly order.
    expect(
      projectSeriousReports(period(input(current, { groups: hidden }))).items.map(
        (item) => [item.key, item.title, item.issueName?.text ?? null, item.reviewCount],
      ),
    ).toEqual([
      [`issue:${ISSUE}:health`, 'Reported health concern · 2', 'Room · 1', 2],
      [`issue:${ISSUE}:safety`, 'Reported safety concern', 'Room · 1', 1],
      [`issue:${OTHER}:health`, 'Reported health concern · 3', 'Room · 2', 1],
      ['other:health', 'Reported health concern · 1', null, 1],
    ])
    // A detail samples its own members only, and only the ones the reader may open.
    const permitted = new Set([idOf(2), idOf(3), idOf(6)])
    expect(
      Object.fromEntries(concerns.map((c) => [c.item.key, linksOf(c, permitted)])),
    ).toEqual({
      [`issue:${ISSUE}:health`]: [idOf(2)],
      [`issue:${ISSUE}:safety`]: [idOf(3)],
      'other:health': [],
      [`issue:${OTHER}:health`]: [],
    })
  })

  it('follows a correction: exchanged members change membership, not the totals', () => {
    const before = [
      review(1, { urgentReason: 'health', mentions: [mention({ issueGroupId: ISSUE })] }),
      review(2, { urgentReason: 'health', mentions: [mention({ issueGroupId: OTHER })] }),
    ]
    // A manager moved each complaint to the other issue.
    const after = [
      review(1, { urgentReason: 'health', mentions: [mention({ issueGroupId: OTHER })] }),
      review(2, { urgentReason: 'health', mentions: [mention({ issueGroupId: ISSUE })] }),
    ]
    const was = groupSeriousConcerns(before, groups)
    const is = groupSeriousConcerns(after, groups)

    expect(projectSeriousReports(period(input(after)))).toEqual(
      projectSeriousReports(period(input(before))),
    )
    expect(members(is)).toEqual({
      [`issue:${ISSUE}:health`]: [idOf(2)],
      [`issue:${OTHER}:health`]: [idOf(1)],
    })
    expect(members(is)).not.toEqual(members(was))
  })

  it.each([0, 10, 11])(
    'splits %i groups after ten and joins back to every group once, in order',
    (count) => {
      const ids = Array.from(
        { length: count },
        (_, n) => `c0000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`,
      )
      const manyGroups = new Map(ids.map((id) => [id, { ...group, id }]))
      const reviews = ids.map((id, n) =>
        review(n + 1, {
          urgentReason: 'health',
          localDate: `2026-10-${String(n + 1).padStart(2, '0')}`,
          mentions: [mention({ issueGroupId: id })],
        }),
      )
      const reports = projectSeriousReports(
        period(input(reviews, { groups: manyGroups })),
      )

      expect([...reports.items, ...reports.additionalItems].map((i) => i.key)).toEqual(
        groupSeriousConcerns(reviews, manyGroups).map((g) => g.item.key),
      )
      expect(reports.items).toHaveLength(Math.min(count, 10))
      expect(reports).toMatchObject({
        groupCount: count,
        reviewCount: count,
        remainingGroupCount: Math.max(0, count - 10),
        remainingReviewCount: Math.max(0, count - 10),
      })
      for (const item of [...reports.items, ...reports.additionalItems])
        expect(item.title).toMatch(/^Reported health concern · \d+$/)
      expect(JSON.stringify(reports)).not.toMatch(/b0000000-|reviewId|example/i)
    },
  )

  it('says whether the reports can be all of them', () => {
    expect(concernCoverage(known(12, 12))).toBe('complete')
    expect(concernCoverage(known(12, 3, 9))).toBe('provisional')
    expect(concernCoverage(known(12, 11))).toBe('partial')
    expect(
      concernCoverage({
        ...known(12, 0),
        breakdown: { status: 'unknown', reason: 'size_unknown' },
      }),
    ).toBe('partial')
  })
})
