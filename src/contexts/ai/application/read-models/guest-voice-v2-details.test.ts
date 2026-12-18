import { describe, expect, it } from 'vitest'
import {
  coverageByMonth,
  coverageWithin,
  guestVoiceCoverage,
  isSettled,
  unknownComment,
  type AnnualEligibility,
  type ClassifiedReview,
  type CommentClassification,
  type GuestVoiceDates,
  type PeriodCoverage,
} from '../../domain/guest-voice-coverage'
import type { GuestVoiceDrawer } from '../../guest-voice/contracts'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceReview,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import {
  ISSUE,
  OTHER,
  group,
  groups,
  input,
  mention,
  population,
  review,
} from '../../guest-voice/guest-voice-v2.test-fixtures'
import type { ClassifiedWindow } from '../../guest-voice/period.server'
import { projectGuestVoiceClaims } from './guest-voice-v2-build'
import {
  buildGuestVoiceDetail,
  withDetailExamples,
  type GuestVoiceDetailBuildInput,
  type GuestVoiceDetailDraft,
  type GuestVoiceDetailPeriod,
} from './guest-voice-v2-details'
import { NO_EXAMPLES, type ResolvedExamples } from './guest-voice-v2-evidence'
import { calendarMonths } from './guest-voice-v2-recency'

const SELECTED: GuestVoiceDates = {
  startLocalDate: '2026-08-15',
  endLocalDate: '2026-10-30',
}
const YEAR: GuestVoiceDates = { startLocalDate: '2025-11-01', endLocalDate: '2026-10-30' }
const COMPARED: GuestVoiceDates = {
  startLocalDate: '2025-08-15',
  endLocalDate: '2026-08-14',
}
const QUALIFIED: AnnualEligibility = { status: 'qualified', textReviewCount: 40 }
const SOURCE = { sourceEpoch: 3, timezone: 'Europe/Sofia' }

/** A live comment that was not assessed, or a rating with no comment. */
type Comment = ClassifiedReview
const comment = (
  n: number,
  localDate: string,
  classification: CommentClassification,
): Comment => ({
  reviewId: `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  localDate,
  classification,
})

const within = (localDate: string, dates: GuestVoiceDates) =>
  localDate >= dates.startLocalDate && localDate <= dates.endLocalDate

/** A window classified as the period builder does: assessed reviews and the rest. */
function windowOf(
  dates: GuestVoiceDates,
  assessed: readonly GuestVoiceReview[],
  others: readonly Comment[],
): ClassifiedWindow {
  const analysed = assessed.filter((entry) => within(entry.localDate, dates))
  const reviews: ClassifiedReview[] = [
    ...analysed.map((entry) => ({
      reviewId: entry.reviewId,
      localDate: entry.localDate,
      classification: { kind: 'assessed' } as const,
    })),
    ...others.filter((entry) => within(entry.localDate, dates)),
  ]
  return {
    coverage: coverageWithin(reviews, dates),
    analysed,
    reviews,
    months: coverageByMonth(reviews, calendarMonths(dates)),
  }
}

/** Review's rows for comments that were not assessed and ratings without a comment. */
const liveRows = (entries: readonly Comment[]) =>
  population(
    entries.map((entry) =>
      review(0, { reviewId: entry.reviewId, localDate: entry.localDate }),
    ),
  ).map((row, i) => ({
    ...row,
    hasText: entries[i]?.classification.kind !== 'star_only',
  }))

type PeriodSpec = Readonly<{
  /** Every assessed review of the year; the selected window takes its own. */
  assessed: readonly GuestVoiceReview[]
  others?: readonly Comment[]
  history?: boolean
  annual?: AnnualEligibility
  groups?: ReadonlyMap<string, GuestVoiceIssueGroup>
  /** The year before the selection, read whole and assessed; absent is not covered. */
  compared?: readonly GuestVoiceReview[]
}>

function periodOf(spec: PeriodSpec): GuestVoiceDetailPeriod {
  const others = spec.others ?? []
  const selected = windowOf(SELECTED, spec.assessed, others)
  const compared =
    spec.compared === undefined ? null : windowOf(COMPARED, spec.compared, [])
  const coverage = guestVoiceCoverage({
    selected: selected.coverage,
    comparison: compared?.coverage ?? null,
    annual: spec.annual ?? QUALIFIED,
  })
  return {
    build: input(selected.analysed, {
      ...SELECTED,
      currentPopulation: [
        ...population(selected.analysed),
        ...liveRows(others.filter((entry) => within(entry.localDate, SELECTED))),
      ],
      groups: spec.groups ?? groups,
      windowProvisional: !isSettled(coverage.selected),
      comparisonProvisional: coverage.comparisonSupport.status !== 'supported',
      baseline: compared?.analysed ?? [],
    }),
    coverage,
    selected,
    history:
      spec.history === false
        ? null
        : { ...windowOf(YEAR, spec.assessed, others), span: 'twelve_months' },
  }
}

function draftOf(
  period: GuestVoiceDetailPeriod,
  target: GuestVoiceDetailBuildInput['target'],
  inboxSearch: GuestVoiceDetailBuildInput['inboxSearch'] = 'permitted',
): GuestVoiceDetailDraft | null {
  return buildGuestVoiceDetail({ period, target, inboxSearch, source: SOURCE })
}

function drawerOf<Kind extends GuestVoiceDrawer['kind']>(
  draft: GuestVoiceDetailDraft | null,
  kind: Kind,
): Extract<GuestVoiceDrawer, { kind: Kind }> {
  const drawer = draft?.read.drawer
  if (drawer?.kind !== kind) throw new Error(`expected a ${kind} detail`)
  return drawer as Extract<GuestVoiceDrawer, { kind: Kind }>
}

const complaintOf = (period: GuestVoiceDetailPeriod) =>
  draftOf(period, { kind: 'issue', issueId: ISSUE, sense: 'complaint' })

function breakdownOf(coverage: PeriodCoverage): string {
  const { breakdown } = coverage
  const stars = coverage.starOnlyCount > 0 ? ` +${coverage.starOnlyCount}★` : ''
  return breakdown.status === 'unknown'
    ? `unknown:${breakdown.reason}`
    : `${breakdown.analysedTextReviewCount}/${breakdown.pendingTextReviewCount}/${breakdown.unavailableTextReviewCount} of ${coverage.textReviewCount}${stars}`
}

const dated = (n: number, localDate: string, over: Partial<GuestVoiceReview> = {}) =>
  review(n, { localDate, ...over })
const idsOf = (draft: GuestVoiceDetailDraft | null) =>
  draft?.examples?.candidates.map((candidate) => candidate.reviewId) ?? []

describe('an issue detail', () => {
  const complaints = [1, 2, 3, 4].map((n) => dated(n, `2026-09-1${n}`))
  const praised = dated(5, '2026-09-20', {
    rating: 5,
    mentions: [mention({ polarity: 'positive', issueGroupId: OTHER })],
  })

  it('shows its card’s title, statistics and cause rows, and follows a correction', () => {
    const before = periodOf({ assessed: [...complaints, praised] })
    // A manager names the issue and moves the fourth review's complaint to another issue.
    const after = periodOf({
      assessed: [
        ...complaints.slice(0, 3),
        { ...complaints[3]!, mentions: [mention({ issueGroupId: OTHER })] },
        praised,
      ],
      groups: new Map([
        [ISSUE, { ...group, displayName: 'Room odour' }],
        [OTHER, { ...group, id: OTHER }],
      ]),
    })

    for (const [period, members] of [
      [before, complaints],
      [after, complaints.slice(0, 3)],
    ] as const) {
      const card = projectGuestVoiceClaims(period).fixFirst.find(
        (entry) => entry.issueId === ISSUE,
      )
      const draft = complaintOf(period)
      const drawer = drawerOf(draft, 'issue')
      expect(card).toBeDefined()
      expect(drawer.title).toEqual(card?.title)
      expect(drawer.statistics).toEqual(card?.statistics)
      expect(drawer.causeRows.slice(0, card?.causeRows.length)).toEqual(card?.causeRows)
      expect(drawer.commentComparison).toMatchObject({
        mentionedCount: members.length,
        otherCount: 5 - members.length,
      })
      expect(
        drawer.twelveMonthSeries.reduce((n, month) => n + month.reviewCount, 0),
      ).toBe(members.length)
      expect([...idsOf(draft)].sort()).toEqual(members.map((m) => m.reviewId).sort())
    }
    expect(drawerOf(complaintOf(after), 'issue').title).toEqual({
      text: 'Room odour',
      source: 'manager',
    })
  })

  it('states no change unless the comparison is supported, like the page', () => {
    const earlier = [11, 12, 13, 14, 15].map((n) =>
      dated(n, '2026-01-10', { mentions: [mention({ issueGroupId: OTHER })] }),
    )
    const unsupported = periodOf({ assessed: [...complaints, praised] })
    const withheldBaseline: GuestVoiceDetailPeriod = {
      ...unsupported,
      build: { ...unsupported.build, baseline: earlier, comparisonProvisional: false },
    }
    const supported = periodOf({ assessed: [...complaints, praised], compared: earlier })

    expect(supported.coverage.comparisonSupport).toEqual({ status: 'supported' })
    expect(drawerOf(complaintOf(withheldBaseline), 'issue').statistics.change).toBe(
      'unknown',
    )
    for (const period of [withheldBaseline, supported]) {
      const card = projectGuestVoiceClaims(period).fixFirst.find(
        (entry) => entry.issueId === ISSUE,
      )
      expect(drawerOf(complaintOf(period), 'issue').statistics).toEqual(card?.statistics)
    }
  })

  it('counts its own history month by month beside each month’s comments', () => {
    const members = [
      dated(1, '2026-02-10'),
      dated(2, '2026-03-05'),
      dated(3, '2026-03-20'),
      dated(4, '2026-06-15'),
      // Before the selected dates: history support, never selected membership.
      dated(5, '2026-08-10'),
      dated(6, '2026-09-01'),
      dated(7, '2026-10-01'),
      dated(8, '2026-10-30'),
    ]
    const elsewhere = dated(9, '2026-03-25', {
      mentions: [mention({ issueGroupId: OTHER })],
    })
    const others = [
      comment(1, '2025-12-05', { kind: 'pending' }),
      comment(2, '2026-01-07', { kind: 'unavailable' }),
      comment(3, '2026-02-11', { kind: 'pending' }),
      comment(4, '2026-04-02', unknownComment('contradiction')),
      comment(5, '2026-05-05', { kind: 'star_only' }),
    ]
    const period = periodOf({ assessed: [...members, elsewhere], others })

    const drawer = drawerOf(complaintOf(period), 'issue')

    expect(drawer.commentComparison.mentionedCount).toBe(3)
    expect(drawer.historyCoverage).toBe('twelve_months')
    expect(
      drawer.twelveMonthSeries.map((month) => [
        month.month,
        month.reviewCount,
        breakdownOf(month.coverage),
      ]),
    ).toEqual([
      ['2025-11', 0, '0/0/0 of 0'], // empty
      ['2025-12', 0, '0/1/0 of 1'], // waiting
      ['2026-01', 0, '0/0/1 of 1'], // unavailable
      ['2026-02', 1, '1/1/0 of 2'], // partial
      ['2026-03', 2, '3/0/0 of 3'], // complete, with another issue's review
      ['2026-04', 0, 'unknown:contradiction'],
      ['2026-05', 0, '0/0/0 of 0 +1★'],
      ['2026-06', 1, '1/0/0 of 1'],
      ['2026-07', 0, '0/0/0 of 0'],
      ['2026-08', 1, '1/0/0 of 1'],
      ['2026-09', 1, '1/0/0 of 1'],
      ['2026-10', 2, '2/0/0 of 2'],
    ])
    expect(drawer.twelveMonthSeries[0]).toMatchObject({
      startLocalDate: '2025-11-01',
      partialStart: false,
    })
    expect(drawer.twelveMonthSeries.at(-1)).toMatchObject({
      endLocalDate: '2026-10-30',
      partialEnd: true,
    })

    // Without a history read the selected dates stand alone, their first month clipped.
    const windowOnly = drawerOf(
      complaintOf(
        periodOf({ assessed: [...members, elsewhere], others, history: false }),
      ),
      'issue',
    )
    expect(windowOnly.historyCoverage).toBe('window_only')
    expect(
      windowOnly.twelveMonthSeries.map((month) => [
        month.month,
        month.startLocalDate,
        month.partialStart,
        month.reviewCount,
      ]),
    ).toEqual([
      ['2026-08', '2026-08-15', true, 0],
      ['2026-09', '2026-09-01', false, 1],
      ['2026-10', '2026-10-01', false, 2],
    ])
  })

  it('opens a hidden issue, which its topic also lists', () => {
    const period = periodOf({
      assessed: complaints,
      groups: new Map([
        [ISSUE, { ...group, hidden: true }],
        [OTHER, { ...group, id: OTHER }],
      ]),
    })

    expect(drawerOf(complaintOf(period), 'issue').hidden).toBe(true)
    const topic = drawerOf(
      draftOf(period, { kind: 'topic', topic: 'cleanliness' }),
      'topic',
    )
    expect(topic.dislikedCauses.map((row) => [row.issueId, row.reviewCount])).toEqual([
      [ISSUE, 4],
    ])
  })
})

describe('a serious-report detail', () => {
  const issueIds = Array.from(
    { length: 11 },
    (_, i) => `a0000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
  )
  const manyGroups = new Map(
    issueIds.map((id) => [id, { ...group, id, canonicalThing: null }]),
  )

  it('opens the eleventh group by its exact reason and issue', () => {
    const reports = issueIds.map((issueId, i) =>
      dated(i + 1, `2026-09-${String(i + 1).padStart(2, '0')}`, {
        urgentReason: 'health',
        mentions: [mention({ issueGroupId: issueId, strength: 'strong' })],
      }),
    )
    const period = periodOf({ assessed: reports, groups: manyGroups })
    const reports_ = projectGuestVoiceClaims(period).seriousConcerns
    const eleventh = reports_.additionalItems[0]
    if (eleventh === undefined) throw new Error('expected an eleventh group')

    const draft = draftOf(period, {
      kind: 'concern',
      issueId: eleventh.issueId,
      reason: eleventh.urgentReason,
    })
    const drawer = drawerOf(draft, 'concern')

    expect(reports_.items).toHaveLength(10)
    expect(drawer).toMatchObject({
      title: eleventh.title,
      issueName: eleventh.issueName,
      reviewCount: eleventh.reviewCount,
      lastReportedLocalDate: eleventh.lastReportedLocalDate,
    })
    expect(drawer.monthlySeries.reduce((n, month) => n + month.reviewCount, 0)).toBe(
      eleventh.reviewCount,
    )
    expect(drawer.monthlySeries.map((month) => month.month)).toEqual([
      '2026-08',
      '2026-09',
      '2026-10',
    ])
    expect(drawer.evidence).toMatchObject({
      access: 'permitted',
      search: { ...SELECTED, issueId: eleventh.issueId, sense: 'complaint' },
    })
  })

  it('opens a reason without an issue, even below the annual threshold', () => {
    const reasonOnly = dated(1, '2026-09-03', {
      urgentReason: 'safety',
      mentions: [mention({ polarity: 'neutral', issueGroupId: null })],
    })
    const earlierReport = dated(2, '2026-08-01', { urgentReason: 'safety', mentions: [] })
    for (const annual of [
      QUALIFIED,
      { status: 'below_ten', textReviewCount: 2 },
      { status: 'unknown' },
    ] as const) {
      const period = periodOf({ assessed: [reasonOnly, earlierReport], annual })
      const summary = projectGuestVoiceClaims(period).seriousConcerns.items.find(
        (item) => item.issueId === null,
      )

      const draft = draftOf(period, { kind: 'concern', issueId: null, reason: 'safety' })
      const drawer = drawerOf(draft, 'concern')

      expect(summary).toBeDefined()
      expect(drawer).toMatchObject({
        title: summary?.title,
        issueName: null,
        reviewCount: 1,
        lastReportedLocalDate: '2026-09-03',
      })
      expect(drawer.title.startsWith('Reported safety')).toBe(true)
      expect(drawer.evidence).toMatchObject({ search: { issueId: null, sense: null } })
      expect(idsOf(draft)).toEqual([reasonOnly.reviewId])
    }
  })

  it('is not found for another reason or issue', () => {
    const period = periodOf({
      assessed: [dated(1, '2026-09-03', { urgentReason: 'health' })],
    })

    expect(
      draftOf(period, { kind: 'concern', issueId: ISSUE, reason: 'safety' }),
    ).toBeNull()
    expect(
      draftOf(period, { kind: 'concern', issueId: OTHER, reason: 'health' }),
    ).toBeNull()
    expect(
      draftOf(period, { kind: 'concern', issueId: null, reason: 'health' }),
    ).toBeNull()
  })
})

describe('a topic detail', () => {
  it('describes neutral-only mentions exactly as the page does', () => {
    const neutral = [1, 2, 3].map((n) =>
      dated(n, '2026-09-10', { mentions: [mention({ polarity: 'neutral' })] }),
    )
    const period = periodOf({ assessed: neutral })
    const row = projectGuestVoiceClaims(period).everyTopic.find(
      (entry) => entry.topic === 'cleanliness',
    )

    const drawer = drawerOf(
      draftOf(period, { kind: 'topic', topic: 'cleanliness' }),
      'topic',
    )

    expect(drawer.assessment).toEqual(row?.assessment)
    expect(drawer.assessment.neutralOnlyReviewCount).toBe(3)
    expect(drawer.likedCauses).toEqual([])
    expect(drawer.dislikedCauses).toEqual([])
  })
})

describe('what a detail may carry', () => {
  it('carries no guest words, offsets or review IDs, planted ones included', () => {
    const planted = [1, 2, 3].map((n) =>
      dated(n, '2026-09-10', {
        urgentReason: 'health',
        namesAPerson: true,
        mentions: [
          mention({
            thing: 'PLANTED-THING Maria',
            cause: 'PLANTED-CAUSE said Maria',
            namesPerson: 'team_member',
            strength: 'strong',
          }),
        ],
      }),
    )
    const period = periodOf({
      assessed: planted,
      groups: new Map([[ISSUE, { ...group, canonicalThing: 'PLANTED-GROUP' }]]),
    })

    for (const target of [
      { kind: 'issue', issueId: ISSUE, sense: 'complaint' },
      { kind: 'concern', issueId: ISSUE, reason: 'health' },
      { kind: 'topic', topic: 'cleanliness' },
    ] as const) {
      const draft = draftOf(period, target)
      const wire = JSON.stringify(draft?.read)
      expect(draft).not.toBeNull()
      expect(wire).not.toMatch(
        /PLANTED|Maria|sentenceRanges|"start"|"end"|"text":"[^"]*said/,
      )
      expect(wire).not.toMatch(/"reviewId"|"quote"|"sentenceNumbers"/)
      for (const entry of planted) expect(wire).not.toContain(entry.reviewId)
      if (draft?.read.drawer.kind !== 'topic') {
        expect(draft?.read.drawer.liveEvidence).toEqual([])
      }
    }
  })

  it('opens an issue or topic only where the page shows patterns', () => {
    const reports = [1, 2, 3].map((n) =>
      dated(n, '2026-09-10', { urgentReason: 'health' }),
    )
    const closed: readonly GuestVoiceDetailPeriod[] = [
      periodOf({
        assessed: reports,
        annual: { status: 'below_ten', textReviewCount: 3 },
      }),
      periodOf({ assessed: reports, annual: { status: 'unknown' } }),
      periodOf({
        assessed: reports,
        others: [comment(1, '2026-09-11', unknownComment('size_unknown'))],
      }),
      periodOf({
        assessed: [],
        others: [comment(2, '2026-09-11', { kind: 'pending' })],
      }),
    ]

    for (const period of closed) {
      expect(complaintOf(period)).toBeNull()
      expect(draftOf(period, { kind: 'topic', topic: 'cleanliness' })).toBeNull()
    }
    for (const period of closed.slice(0, 3)) {
      expect(
        draftOf(period, { kind: 'concern', issueId: ISSUE, reason: 'health' }),
      ).not.toBeNull()
    }
    expect(complaintOf(periodOf({ assessed: reports }))).not.toBeNull()
  })

  it('is not found for an issue or sense this read does not hold', () => {
    const period = periodOf({ assessed: [dated(1, '2026-09-10')] })

    expect(
      draftOf(period, { kind: 'issue', issueId: OTHER, sense: 'complaint' }),
    ).toBeNull()
    expect(draftOf(period, { kind: 'issue', issueId: ISSUE, sense: 'praise' })).toBeNull()
  })
})

describe('links', () => {
  const members = [1, 2, 3, 4].map((n) => dated(n, `2026-09-1${n}`))
  const resolved: ResolvedExamples = {
    ...NO_EXAMPLES,
    sourceCheck: 'checked',
    examples: [1, 2, 3, 4].map((n) => ({
      inboxItemId: `item-${n}`,
      localDate: `2026-09-1${n}`,
      rating: 2,
      // Anything else a reader returned is not copied.
      ...({ text: 'words' } as object),
    })),
  }

  it('adds at most three examples beside the search when Inbox search is permitted', () => {
    const draft = complaintOf(periodOf({ assessed: members }))
    if (draft === null) throw new Error('expected a detail')

    const read = withDetailExamples(draft, resolved, 'permitted')

    expect(draft.examples?.candidates).toHaveLength(4)
    expect(read.drawer.kind === 'issue' && read.drawer.evidence).toEqual({
      access: 'permitted',
      examples: [1, 2, 3].map((n) => ({
        inboxItemId: `item-${n}`,
        localDate: `2026-09-1${n}`,
        rating: 2,
      })),
      search: { ...SELECTED, issueId: ISSUE, sense: 'complaint' },
    })
  })

  it('carries neither links nor search when Inbox search is refused then or now', () => {
    const period = periodOf({ assessed: members })
    const refused = draftOf(
      period,
      { kind: 'issue', issueId: ISSUE, sense: 'complaint' },
      'denied',
    )
    const permitted = complaintOf(period)
    if (refused === null || permitted === null) throw new Error('expected details')

    expect(refused.examples).toBeNull()
    for (const read of [
      withDetailExamples(refused, resolved, 'permitted'),
      withDetailExamples(permitted, resolved, 'denied'),
    ]) {
      expect(read.drawer.kind === 'issue' && read.drawer.evidence).toEqual({
        access: 'refused',
      })
      expect(JSON.stringify(read)).not.toContain('item-')
    }
  })

  it('leaves a topic as it is', () => {
    const draft = draftOf(periodOf({ assessed: members }), {
      kind: 'topic',
      topic: 'cleanliness',
    })
    if (draft === null) throw new Error('expected a topic')

    expect(draft.examples).toBeNull()
    expect(withDetailExamples(draft, resolved, 'permitted')).toEqual(draft.read)
  })
})
