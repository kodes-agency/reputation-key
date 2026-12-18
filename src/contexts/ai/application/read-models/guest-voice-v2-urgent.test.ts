import { describe, expect, it } from 'vitest'
import type { ReviewUrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'
import {
  assembleGuestVoiceV2,
  guestVoiceClaimsContext,
  projectGuestVoiceClaims,
} from './guest-voice-v2-build'
import { buildGuestVoiceDetail } from './guest-voice-v2-details'
import { urgentSection } from './guest-voice-v2-urgent'
import {
  ISSUE,
  OTHER,
  group,
  input,
  interactivePeriod,
  mention,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'

const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const THINGS = ['room', 'carpet', 'bathroom', 'window', 'balcony'] as const
const thingOf = (issue: number) => THINGS[(issue - 1) % THINGS.length]!
/** `count` cleanliness issues; the one at `hiddenAt` (from 1) hidden by a manager. */
const issues = (count: number, hiddenAt = 0) =>
  new Map(
    Array.from({ length: count }, (_, i) => [
      id(i + 1),
      {
        ...group,
        id: id(i + 1),
        canonicalThing: thingOf(i + 1),
        hidden: i + 1 === hiddenAt,
      },
    ]),
  )
const urgent = (
  n: number,
  issue: number | null,
  reason: ReviewUrgentReasonV3,
  localDate: string,
) =>
  review(n, {
    urgentReason: reason,
    localDate,
    mentions:
      issue === null ? [] : [mention({ issueGroupId: id(issue), thing: thingOf(issue) })],
  })

// Ties on count and on latest day, a hidden issue, mixed reasons and two reports whose
// problem belongs to no issue.
const ORDERING = [
  urgent(1, 1, 'health', '2026-10-10'),
  urgent(2, 1, 'health', '2026-10-01'),
  urgent(3, 2, 'health', '2026-10-20'),
  urgent(4, 2, 'safety', '2026-10-02'),
  urgent(5, 3, 'discrimination', '2026-10-05'),
  urgent(6, 3, 'health', '2026-10-06'),
  urgent(7, 3, 'legal_threat', '2026-10-07'),
  urgent(8, 4, 'health', '2026-10-20'),
  urgent(9, 5, 'legal_threat', '2026-10-20'),
  urgent(10, null, 'health', '2026-10-25'),
  urgent(11, null, 'safety', '2026-10-26'),
  review(12, { localDate: '2026-10-28' }),
]
const SOURCE = { sourceEpoch: 1, timezone: 'UTC' }

// The controls are the strips the code before this release built from the same reviews.
describe('weekly Urgent strip', () => {
  it('keeps the control order: most reports, latest report, then issue; hidden issues stay', () => {
    const { read } = assembleGuestVoiceV2(input(ORDERING, { groups: issues(5, 3) }))

    expect(
      read.urgent.map((row) => [
        row.issueId,
        row.urgentReason,
        row.lastMentionedLocalDate,
      ]),
    ).toEqual([
      [id(3), 'health', '2026-10-07'],
      [id(2), 'safety', '2026-10-20'],
      [id(1), 'health', '2026-10-10'],
      [id(4), 'health', '2026-10-20'],
      [id(5), 'legal_threat', '2026-10-20'],
    ])
    expect(read.urgentOtherCount).toBe(2)
  })

  it('keeps the control cap: ten cards, the rest counted as other reports', () => {
    const overflow = Array.from({ length: 12 }, (_, i) =>
      urgent(101 + i, i + 1, 'health', `2026-10-${10 + i}`),
    )
    const { read } = assembleGuestVoiceV2(input(overflow, { groups: issues(12) }))

    expect(read.urgent.map((row) => row.issueId)).toEqual(
      [12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map(id),
    )
    expect(read.urgentOtherCount).toBe(2)
  })

  it('shares collision-safe complaint titles across urgent rows and ranked rows', () => {
    const current = [ISSUE, OTHER].flatMap((issueId, i) =>
      [1, 2, 3].map((n) =>
        review(i * 3 + n, {
          urgentReason: 'health',
          mentions: [mention({ issueGroupId: issueId })],
        }),
      ),
    )
    const { read } = assembleGuestVoiceV2(input(current))

    expect(read.urgent.map((row) => row.title)).toEqual(
      read.fixFirst.map((row) => row.title),
    )
    expect(read.urgent.map((row) => row.title)).toEqual([
      'Room — musty smell (Cleanliness) · 00000001',
      'Room — musty smell (Cleanliness) · 00000002',
    ])
  })
})

describe('interactive reads', () => {
  it('pick nothing to quote and state serious reports through the concern groups alone', () => {
    const period = interactivePeriod({
      assessed: ORDERING,
      groups: [...issues(5, 3).values()],
    })
    const weekly = assembleGuestVoiceV2(period.build).read
    const context = guestVoiceClaimsContext(period)
    const claims = projectGuestVoiceClaims(period)
    const { seriousConcerns } = claims

    expect(
      Object.keys(urgentSection(context.sections, context.counted, context.concerns)),
    ).toEqual(['items', 'otherCount'])
    expect(
      [...seriousConcerns.items, ...seriousConcerns.additionalItems].map((item) => [
        item.key,
        item.reviewCount,
      ]),
    ).toEqual(weekly.seriousConcerns.items.map((item) => [item.key, item.reviewCount]))
    const wire = JSON.stringify(claims)
    for (const row of weekly.urgent) expect(wire).not.toContain(row.title)
    expect(wire).not.toMatch(
      /musty smell|"urgent"|urgentOtherCount|"causes"|candidates|sentenceNumbers|b0000000-/i,
    )

    const first = seriousConcerns.items[0]!
    const detail = buildGuestVoiceDetail({
      period,
      target: { kind: 'concern', issueId: first.issueId, reason: first.urgentReason },
      inboxSearch: 'denied',
      source: SOURCE,
    })
    expect(detail?.read.drawer).toMatchObject({
      title: first.title,
      issueName: first.issueName,
      reviewCount: first.reviewCount,
    })
  })

  it('name an issue the same on its card and in its detail, never by its weekly title', () => {
    const current = [ISSUE, OTHER].flatMap((issueId, i) =>
      [1, 2, 3].map((n) =>
        review(i * 3 + n, {
          urgentReason: 'health',
          mentions: [mention({ issueGroupId: issueId })],
        }),
      ),
    )
    // Four more comments make the year's ten, so the detail shows patterns.
    const quiet = [7, 8, 9, 10].map((n) => review(n, { mentions: [] }))
    const period = interactivePeriod({ assessed: [...current, ...quiet] })
    const weekly = assembleGuestVoiceV2(period.build).read
    const { fixFirst } = projectGuestVoiceClaims(period)
    const detail = buildGuestVoiceDetail({
      period,
      target: { kind: 'issue', issueId: ISSUE, sense: 'complaint' },
      inboxSearch: 'denied',
      source: SOURCE,
    })

    expect(fixFirst.map((card) => card.issueId)).toEqual(
      weekly.fixFirst.map((row) => row.issueId),
    )
    expect(fixFirst[0]?.issueId).toBe(ISSUE)
    expect(detail?.read.drawer).toMatchObject({ title: fixFirst[0]?.title })
    expect(JSON.stringify(fixFirst)).not.toContain('(Cleanliness) · 0000')
  })
})
