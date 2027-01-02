import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'
import type {
  GuestVoiceConcernDetail,
  GuestVoiceCoverage,
  GuestVoiceIssueDetail,
  GuestVoiceSupportMonth,
  GuestVoiceTopicDetail,
} from '../contracts'
import { GuestVoiceIssueDetails } from './guest-voice-issue-details'
import { GuestVoiceIssueActions } from './guest-voice-issue-actions'
import { GuestVoiceConcernDetails } from './guest-voice-concern-details'
import { GuestVoiceTopicBadge } from './guest-voice-every-topic'
import { GuestVoiceTopicDetails } from './guest-voice-topic-details'
import { GuestVoiceProvider } from './guest-voice-context'
import { currentEvidence } from './guest-voice-evidence'
import { drawerTitle } from './guest-voice-issue-drawer'

vi.mock('#/shared/hooks/usePermissions', () => ({
  usePermissions: () => ({ can: () => true }),
}))

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111'
const ISSUE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'
const ITEM = (n: number) => `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`
const START = '2025-10-02'
const END = '2026-10-01'

const known = (analysed: number, pending = 0, unavailable = 0) =>
  ({
    status: 'known',
    analysedTextReviewCount: analysed,
    pendingTextReviewCount: pending,
    unavailableTextReviewCount: unavailable,
  }) as const

const COVERAGE: GuestVoiceCoverage = {
  selected: {
    startLocalDate: START,
    endLocalDate: END,
    liveReviewCount: 16,
    textReviewCount: 12,
    starOnlyCount: 4,
    breakdown: known(12),
  },
  comparison: { status: 'not_covered' },
  comparisonSupport: { status: 'withheld', reason: 'not_covered' },
  annual: { status: 'qualified', textReviewCount: 12 },
}

function month(
  m: string,
  textReviewCount: number,
  breakdown: GuestVoiceSupportMonth['coverage']['breakdown'],
  reviewCount: number,
): GuestVoiceSupportMonth {
  const dates = { startLocalDate: `${m}-01`, endLocalDate: `${m}-28` }
  return {
    month: m,
    ...dates,
    partialStart: false,
    partialEnd: false,
    reviewCount,
    coverage: {
      ...dates,
      liveReviewCount: textReviewCount,
      textReviewCount,
      starOnlyCount: 0,
      breakdown,
    },
  }
}

/** One month of each kind: empty, unknown, waiting, partial, partial zero, true zero, counted. */
const MONTHS: readonly GuestVoiceSupportMonth[] = [
  month('2026-03', 0, known(0), 0),
  month('2026-04', 5, { status: 'unknown', reason: 'size_unknown' }, 0),
  month('2026-05', 6, known(0, 4, 2), 0),
  month('2026-06', 6, known(4, 2), 2),
  month('2026-07', 6, known(4, 0, 2), 0),
  month('2026-08', 6, known(6), 0),
  month('2026-09', 3, known(3), 3),
]

const ISSUE: GuestVoiceIssueDetail = {
  kind: 'issue',
  issueId: ISSUE_ID,
  sense: 'complaint',
  topic: 'cleanliness',
  title: { text: 'Room', source: 'automatic' },
  definition: 'Dust, stains or smells in guest rooms.',
  hidden: false,
  coverage: COVERAGE,
  lastMentionedLocalDate: '2026-09-18',
  statistics: {
    reviewCount: 3,
    textReviewCount: 12,
    allReviewCount: 16,
    shareText: '3 of 12',
    sharePercent: null,
    mentionedAverage: 2,
    othersAverage: 4.4,
    gap: 2.4,
    upTo: null,
    change: 'unknown',
    evidenceLevel: 'early',
  },
  commentComparison: {
    population: 'current_analysed_comments',
    mentionedCount: 3,
    otherCount: 9,
    mentionedAverage: 2,
    othersAverage: 4.4,
  },
  // Two of the three reviews mention dust (one of them twice); the third names
  // something outside the approved list.
  causeRows: [
    { label: 'Dust', reviewCount: 2 },
    { label: 'Other details', reviewCount: 1 },
  ],
  linkedConcerns: [
    {
      key: `issue:${ISSUE_ID}:health`,
      issueId: ISSUE_ID,
      topic: 'cleanliness',
      title: 'Reported health concern',
      issueName: { text: 'Room', source: 'automatic' },
      urgentReason: 'health',
      reviewCount: 1,
      lastReportedLocalDate: '2026-09-12',
    },
  ],
  historyCoverage: 'twelve_months',
  twelveMonthSeries: MONTHS,
  evidence: {
    access: 'permitted',
    search: {
      startLocalDate: START,
      endLocalDate: END,
      issueId: ISSUE_ID,
      sense: 'complaint',
    },
    examples: [
      { inboxItemId: ITEM(1), localDate: '2026-09-18', rating: 2 },
      { inboxItemId: ITEM(2), localDate: '2026-08-03', rating: 1 },
    ],
  },
  liveEvidence: [],
}

const CONCERN: GuestVoiceConcernDetail = {
  kind: 'concern',
  target: { kind: 'concern', issueId: null, reason: 'health' },
  title: 'Reported health concern',
  issueName: null,
  topic: null,
  reviewCount: 1,
  lastReportedLocalDate: '2026-09-12',
  coverage: COVERAGE,
  monthlySeries: MONTHS.slice(-2),
  evidence: {
    access: 'permitted',
    search: { startLocalDate: START, endLocalDate: END, issueId: null, sense: null },
    examples: [{ inboxItemId: ITEM(3), localDate: '2026-09-12', rating: 1 }],
  },
  liveEvidence: [],
}

const NEUTRAL_TOPIC: GuestVoiceTopicDetail = {
  kind: 'topic',
  topic: 'location_access',
  assessment: {
    status: 'needs_attention',
    mentionedReviewCount: 6,
    happyReviewCount: 0,
    mixedReviewCount: 0,
    unhappyReviewCount: 0,
    neutralOnlyReviewCount: 6,
    happyShare: 0,
  },
  coverage: COVERAGE,
  likedCauses: [],
  dislikedCauses: [],
  linkedConcerns: [],
}

function render(children: ReactNode, inboxSearchPermitted = true): string {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return renderToStaticMarkup(
    createElement(RouterContextProvider, {
      router,
      children: createElement(GuestVoiceProvider, {
        value: {
          propertyId: PROPERTY_ID,
          window: '365d',
          startLocalDate: START,
          endLocalDate: END,
          inboxSearchPermitted,
          onOpenDetail: () => undefined,
        },
        children,
      }),
    }),
  )
}
const issue = (drawer: GuestVoiceIssueDetail = ISSUE, inboxSearchPermitted = true) =>
  render(createElement(GuestVoiceIssueDetails, { drawer }), inboxSearchPermitted)
/** The linked serious reports of a detail, without the words around them. */
const linkedReports = (markup: string) =>
  markup.slice(
    markup.indexOf('aria-label="Linked serious reports"'),
    markup.indexOf('Some reviews mention both.'),
  )

describe('the complete set of matching reviews', () => {
  const reviewSet = { range: 'auto', revision: 'a'.repeat(64) } as const
  it('links every drawer by its full identity, range and local dates', () => {
    const drawers = [
      [issue({ ...ISSUE, reviewSet }), `issue:${ISSUE_ID}:complaint`],
      [
        render(
          createElement(GuestVoiceTopicDetails, {
            drawer: { ...NEUTRAL_TOPIC, reviewSet },
          }),
        ),
        'topic:location_access',
      ],
      [
        render(
          createElement(GuestVoiceConcernDetails, { drawer: { ...CONCERN, reviewSet } }),
        ),
        'concern:other:health',
      ],
    ] as const
    for (const [markup, target] of drawers) {
      const label = {
        issue: 'View 3 reviews in Inbox',
        topic: 'View 6 reviews in Inbox',
        concern: 'View 1 review in Inbox',
      }[target.split(':')[0] as 'issue' | 'topic' | 'concern']
      expect(markup).toContain(label)
      const url = decodeURIComponent(markup.match(/voice=([^"]+)/u)?.[1] ?? '')
      expect(url).toContain(target)
      expect(url).toContain(START)
      expect(url).toContain(END)
      expect(url).toContain(reviewSet.revision)
      expect(url).not.toContain('cccccccc-')
      // The counted set includes answered reviews, so it names no queue.
      expect(markup).not.toContain('queue=')
      expect(markup).not.toContain('broader search')
    }
  })
  it('names the correction link as the footer button is named', () => {
    const drawer = { ...ISSUE, reviewSet }
    const markup = render(
      createElement(GuestVoiceIssueActions, { drawer, correctionOnly: true }),
    )
    expect(markup).toContain('>View 3 reviews in Inbox</a>')
  })
  it('hides an earlier link when the reader loses Inbox access', () => {
    const drawer = { ...NEUTRAL_TOPIC, reviewSet }
    const markup = render(createElement(GuestVoiceTopicDetails, { drawer }), false)
    expect(markup).not.toContain('View 6 reviews in Inbox')
    expect(markup).not.toContain(reviewSet.revision)
  })
})

describe('issue detail', () => {
  it('orders the summary, reports, examples, comparison, description, causes, search, months and topic', () => {
    const markup = issue()
    const order = [
      '3 reviews complain about it, among 12 assessed comments',
      'Reported health concern · 1 report',
      'Example reviews',
      'With this issue',
      'Dust, stains or smells in guest rooms.',
      'What these reviews mention',
      'Search the Inbox',
      'Reviews that mention it, each month',
      'Part of',
    ].map((s) => markup.indexOf(s))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('leaves out a description that only repeats the title', () => {
    expect(issue({ ...ISSUE, definition: 'room' })).not.toContain('>room<')
  })

  it('names the issue on a linked report only where the title does not', () => {
    expect(linkedReports(issue())).not.toContain('Room')
    const other = issue({ ...ISSUE, title: { text: 'Bathroom', source: 'automatic' } })
    expect(linkedReports(other)).toContain('Room')
  })

  it('drops the number that only tells automatic names apart', () => {
    const numbered = { text: 'Cleanliness · 2', source: 'automatic' } as const
    const [concern] = ISSUE.linkedConcerns
    if (!concern) throw new Error('The fixture links one report')
    const markup = issue({
      ...ISSUE,
      title: numbered,
      definition: 'cleanliness',
      linkedConcerns: [{ ...concern, issueName: numbered }],
    })
    expect(linkedReports(markup)).not.toContain('Cleanliness')
    expect(markup).not.toContain('>cleanliness<')
    const other = issue({
      ...ISSUE,
      linkedConcerns: [{ ...concern, issueName: numbered }],
    })
    expect(linkedReports(other)).toContain('Cleanliness')
    expect(linkedReports(other)).not.toContain('· 2')
    const target = { kind: 'issue', issueId: ISSUE_ID, sense: 'complaint' } as const
    expect(drawerTitle({ ...ISSUE, title: numbered }, target, undefined)).toBe(
      'Cleanliness',
    )
    const named = { ...ISSUE, title: { text: 'Pool · 3', source: 'manager' } as const }
    expect(drawerTitle(named, target, undefined)).toBe('Pool · 3')
  })

  it('renders each cause row with its own distinct count, as serialised for card and drawer', () => {
    const wire = JSON.parse(JSON.stringify(ISSUE)) as GuestVoiceIssueDetail
    const markup = issue(wire)
    const list = markup.slice(markup.indexOf('aria-label="What these reviews mention"'))
    for (const row of wire.causeRows) {
      const at = list.indexOf(`>${row.label}`)
      expect(at).toBeGreaterThanOrEqual(0)
      const count = `${row.reviewCount}<span>${row.reviewCount === 1 ? ' review' : ' reviews'}</span>`
      expect(list.slice(at, at + 200)).toContain(count)
    }
    // Two of three reviews: the cause rows never claim the whole issue.
    expect(markup).toContain('they do not add up to the total')
  })

  it('counts reviews, not guests, and labels both averages as assessed reviews', () => {
    const markup = issue()
    expect(markup).not.toMatch(/customers? brought it up/u)
    expect(markup).not.toContain('These customers')
    expect(markup).toContain('Average stars of assessed reviews')
    expect(markup).toContain(
      'With this issue<span class="sr-only">: 2.0 stars · 3 reviews',
    )
    expect(markup).toContain('Without it<span class="sr-only">: 4.4 stars · 9 reviews')
    const absent = issue({
      ...ISSUE,
      commentComparison: { ...ISSUE.commentComparison, othersAverage: null },
    })
    expect(absent).not.toContain('Without it')
    expect(absent).not.toContain('Not available')
  })

  it('links examples to exact items and searches the exact days and polarity, labelled as a search', () => {
    const markup = issue()
    expect(markup).toContain(`itemId=${ITEM(1)}`)
    expect(markup).toContain(`itemId=${ITEM(2)}`)
    expect(markup).toContain('queue=open')
    expect(markup).toContain('sourceType=review')
    expect(markup).toContain('polarity=negative')
    expect(markup).toContain(`since=${START}`)
    expect(markup).toContain(`until=${END}`)
    expect(markup).toContain('A broader search, not only the 3 reviews counted here.')
    expect(markup).not.toContain('View 3 reviews in Inbox')
    expect(markup).toContain('Not right?')
    expect(markup).not.toContain('Open these reviews in the Inbox')
  })

  it.each([
    [
      'the detail refuses the Inbox',
      { ...ISSUE, evidence: { access: 'refused' } } satisfies GuestVoiceIssueDetail,
      true,
    ],
    ['a newer page read refused the Inbox', ISSUE, false],
  ] as const)(
    'keeps counts and drops every link and item when %s',
    (_, drawer, pagePermits) => {
      const markup = issue(drawer, pagePermits)
      expect(markup).toContain('3 reviews complain about it')
      expect(markup).toContain('Examples aren’t available with your access.')
      expect(markup).not.toContain('/inbox')
      expect(markup).not.toContain(ITEM(1))
      expect(markup).not.toContain('Not right?')
    },
  )

  it('withholds review words even if a stale payload still carries them', () => {
    const stale = {
      ...ISSUE,
      liveEvidence: [
        {
          inboxItemId: ITEM(9),
          reviewedAt: '2026-09-01',
          rating: 1,
          text: 'Marta left dust everywhere',
          sentenceRanges: [{ start: 0, end: 10 }],
        },
      ],
      causes: [{ cause: 'marta’s mop', reviewCount: 1 }],
    } as unknown as GuestVoiceIssueDetail
    const markup = issue(stale)
    expect(markup).not.toContain('Marta')
    expect(markup).not.toContain('<mark')
    expect(markup).not.toContain('own words')
    expect(markup).not.toContain(ITEM(9))
  })

  it('explains a hidden issue truthfully', () => {
    expect(issue({ ...ISSUE, hidden: true })).toContain(
      'Hidden from ranked lists. Its reviews still count in topics and serious reports.',
    )
  })
})

describe('monthly history', () => {
  const markup = issue()
  it('says what each month holds, in chart text and accessible names', () => {
    expect(markup).toContain('March 2026: No comments')
    expect(markup).toContain('April 2026: Coverage unknown · 5 comments')
    expect(markup).toContain(
      'May 2026: 6 comments · none assessed yet (4 waiting, 2 unavailable)',
    )
    expect(markup).toContain('June 2026: 2 reviews among 4 assessed · 6 comments')
    expect(markup).toContain('July 2026: 0 reviews among 4 assessed · 6 comments')
    expect(markup).toContain('August 2026: 0 reviews among 6 assessed')
    expect(markup).toContain('September 2026: 3 reviews among 3 assessed')
  })
  it('names the gaps in the figure’s accessible description and never draws them as zero', () => {
    const describedBy =
      /<figure[^>]*aria-describedby="([^"]+)"[^>]*>\s*<figcaption[^>]*>Reviews that mention it/u.exec(
        markup,
      )?.[1]
    expect(describedBy).toBeTruthy()
    const note =
      new RegExp(`id="${describedBy}"[^>]*>([^<]*)<`, 'u').exec(markup)?.[1] ?? ''
    expect(note).toContain('No figure for April 2026, May 2026')
    expect(note).toContain('Available history covers')
    expect(note).not.toContain('March 2026')
    // The two zeros among assessed comments: only the fully assessed month shows "0".
    const chart = markup.slice(
      markup.indexOf('</figcaption>'),
      markup.indexOf(`id="${describedBy}"`),
    )
    expect(chart.match(/>0</gu)?.length).toBe(1)
  })
})

describe('serious report detail', () => {
  it("counts reports alone under the sheet's title and opens the exact item", () => {
    const markup = render(createElement(GuestVoiceConcernDetails, { drawer: CONCERN }))
    expect(markup.replaceAll(/<[^>]+>/gu, '')).toContain('1 review · Last reported ')
    // The sheet's title says the reason; the body does not say it again.
    expect(markup).not.toContain('Reported health concern')
    expect(markup).toContain('A customer report, not a verified finding.')
    expect(markup).not.toContain('Related issue')
    expect(markup).toContain(`itemId=${ITEM(3)}`)
    expect(markup).toContain('queue=open')
    expect(markup).toContain('sourceType=review')
    expect(markup).toContain(`since=${START}`)
    expect(markup).toContain(`until=${END}`)
    expect(markup).toContain('attention=urgent')
    expect(markup).toContain('Reports each month')
    expect(markup).toContain('September 2026: 3 reports among 3 assessed')
  })
  it('names a related issue after the reason, as a name and never a cause', () => {
    const markup = render(
      createElement(GuestVoiceConcernDetails, {
        drawer: { ...CONCERN, issueName: { text: 'Room', source: 'automatic' } },
      }),
    )
    expect(markup.indexOf('Reported health concern')).toBeLessThan(
      markup.indexOf('Related issue: </span>Room'),
    )
  })
})

describe('topic detail', () => {
  it('counts mixed reviews in the finding but only once in the breakdown', () => {
    const markup = render(
      createElement(GuestVoiceTopicDetails, {
        drawer: {
          ...NEUTRAL_TOPIC,
          assessment: {
            ...NEUTRAL_TOPIC.assessment,
            mentionedReviewCount: 27,
            unhappyReviewCount: 20,
            mixedReviewCount: 4,
            happyReviewCount: 3,
            neutralOnlyReviewCount: 0,
          },
          dislikedCauses: [
            {
              issueId: ISSUE_ID,
              name: { source: 'automatic', text: 'Pool · 3' },
              reviewCount: 10,
              causeRows: [],
            },
          ],
          likedCauses: [
            {
              issueId: ISSUE_ID,
              name: { source: 'manager', text: 'Pool · 3' },
              reviewCount: 2,
              causeRows: [],
            },
          ],
        },
      }),
    )
    expect(markup).toContain('24 of 27 reviews')
    expect(markup).toContain('mentioned a problem.')
    expect(markup).toContain('Four of those also included praise.')
    // A colliding automatic name is shown without its number; a manager's is kept whole.
    expect(markup).not.toContain('Issue group')
    expect(markup).toContain('>Pool<')
    expect(markup).toContain('10 reviews')
    expect(markup.match(/Pool · 3/gu)).toHaveLength(1)
    expect(markup).not.toContain('Neutral')
    expect(markup.indexOf('What customers disliked')).toBeLessThan(
      markup.indexOf('What customers liked'),
    )
  })
  it('leads with praise when it is more common and handles a single mixed review', () => {
    const markup = render(
      createElement(GuestVoiceTopicDetails, {
        drawer: {
          ...NEUTRAL_TOPIC,
          assessment: {
            ...NEUTRAL_TOPIC.assessment,
            status: 'great',
            happyReviewCount: 5,
            mixedReviewCount: 1,
            neutralOnlyReviewCount: 0,
          },
        },
      }),
    )
    expect(markup).toContain('All 6 reviews')
    expect(markup).toContain('included praise.')
    expect(markup).toContain('One of those also mentioned a problem.')
  })
  it('shows neutral-only feedback without a warning or a happiness judgement', () => {
    const markup = render(
      createElement(GuestVoiceTopicDetails, { drawer: NEUTRAL_TOPIC }),
    )
    const badge = render(
      createElement(GuestVoiceTopicBadge, { assessment: NEUTRAL_TOPIC.assessment }),
    )
    expect(badge).toContain('Neutral feedback')
    expect(badge).not.toContain('Needs attention')
    expect(markup).not.toContain('What customers disliked')
    expect(markup).toContain('All 6 reviews were neutral about this topic.')
    expect(markup).not.toContain('Needs attention')
    expect(markup).not.toContain('%')
    expect(markup).not.toContain('/inbox')
  })
  it('keeps the judgement for mixed mentions and lists issue names with counts', () => {
    const markup = render(
      createElement(GuestVoiceTopicDetails, {
        drawer: {
          ...NEUTRAL_TOPIC,
          topic: 'cleanliness',
          assessment: {
            ...NEUTRAL_TOPIC.assessment,
            happyReviewCount: 1,
            unhappyReviewCount: 4,
            neutralOnlyReviewCount: 1,
          },
          dislikedCauses: [
            {
              issueId: ISSUE_ID,
              name: { text: 'Room', source: 'automatic' },
              reviewCount: 3,
              causeRows: [
                { label: 'Dust', reviewCount: 2 },
                { label: 'Other details', reviewCount: 1 },
              ],
            },
          ],
        },
      }),
    )
    expect(markup).toContain('4 of 6 reviews')
    expect(markup).toContain('Room')
    expect(markup).toContain('3 reviews')
    expect(markup).not.toContain('Other details')
    expect(markup).toContain('How we counted')
  })
  it('does not repeat the title of the sheet on a linked report', () => {
    const [concern] = ISSUE.linkedConcerns
    if (!concern) throw new Error('The fixture links one report')
    const markup = render(
      createElement(GuestVoiceTopicDetails, {
        drawer: {
          ...NEUTRAL_TOPIC,
          topic: 'cleanliness',
          linkedConcerns: [
            { ...concern, issueName: { text: 'cleanliness', source: 'automatic' } },
            { ...concern, key: 'other', issueName: { text: 'Bed', source: 'manager' } },
            {
              ...concern,
              key: 'numbered',
              issueName: { text: 'Cleanliness · 2', source: 'automatic' },
            },
          ],
        },
      }),
    )
    const reports = linkedReports(markup)
    expect(reports.match(/Reported health concern · 1 report/gu)).toHaveLength(3)
    expect(reports).toContain('Bed')
    expect(reports).not.toContain('cleanliness<')
    expect(reports).not.toContain('Cleanliness')
  })
  it('names the unassigned row as the other problems of the topic and puts it last', () => {
    const name = { text: 'Cleanliness', source: 'automatic' } as const
    const markup = render(
      createElement(GuestVoiceTopicDetails, {
        drawer: {
          ...NEUTRAL_TOPIC,
          topic: 'cleanliness',
          assessment: {
            ...NEUTRAL_TOPIC.assessment,
            unhappyReviewCount: 6,
            neutralOnlyReviewCount: 0,
          },
          dislikedCauses: [
            { issueId: ISSUE_ID, name, reviewCount: 4, causeRows: [] },
            { issueId: null, name, reviewCount: 2, causeRows: [] },
          ],
        },
      }),
    )
    expect(markup).not.toContain('No issue assigned')
    expect(markup.indexOf('Cleanliness</span>')).toBeGreaterThanOrEqual(0)
    expect(markup.indexOf('Other cleanliness problems')).toBeGreaterThan(
      markup.indexOf('Cleanliness</span>'),
    )
  })
  it('words the unassigned row as praise in the liked list, without a leading article', () => {
    const markup = render(
      createElement(GuestVoiceTopicDetails, {
        drawer: {
          ...NEUTRAL_TOPIC,
          topic: 'main_service',
          assessment: {
            ...NEUTRAL_TOPIC.assessment,
            happyReviewCount: 6,
            neutralOnlyReviewCount: 0,
          },
          likedCauses: [
            {
              issueId: null,
              name: { text: 'The main service', source: 'automatic' },
              reviewCount: 2,
              causeRows: [],
            },
          ],
        },
      }),
    )
    expect(markup).toContain('Other main service praise')
  })
})

describe('drawer while it rechecks', () => {
  it('shows only a fixed or current-page title before the detail answers', () => {
    const issueTarget = { kind: 'issue', issueId: ISSUE_ID, sense: 'complaint' } as const
    expect(drawerTitle(null, issueTarget, undefined)).toBe('Review details')
    expect(drawerTitle(null, issueTarget, 'Room')).toBe('Room')
    expect(
      drawerTitle(null, { kind: 'concern', issueId: null, reason: 'safety' }, undefined),
    ).toBe('Reported safety concern')
    expect(drawerTitle(null, { kind: 'topic', topic: 'cleanliness' }, 'Old')).toBe(
      'Cleanliness',
    )
    expect(drawerTitle(ISSUE, issueTarget, 'Old')).toBe('Room')
  })
  it('allows Inbox evidence only while the detail and the current page both permit it', () => {
    const permitted = ISSUE.evidence
    expect(currentEvidence(permitted, true)).toBe(permitted)
    expect(currentEvidence(permitted, false)).toEqual({ access: 'refused' })
    expect(currentEvidence({ access: 'refused' } as const, true)).toEqual({
      access: 'refused',
    })
  })
})
