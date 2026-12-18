// The detail rules of a coverage-v1 answer, each broken once from a valid drawer: a
// drawer answers only its own dates and target, opens only where patterns are proved,
// names nothing a table does not hold, and searches only its own target and dates.
import { describe, expect, it } from 'vitest'
import type { GuestVoiceCheckProblem, GuestVoiceDetailTarget } from './contracts'
import {
  assertGuestVoiceDetail,
  checkGuestVoiceDetail,
} from './guest-voice-interactive.contracts'
import {
  ASSESSMENT,
  CLEANLINESS,
  CONCERN_DETAIL,
  CONCERN_TARGET,
  ISSUE_DETAIL,
  ISSUE_ID,
  ISSUE_TARGET,
  ITEM_IDS,
  SELECTED_DATES,
  SERIOUS_GROUP,
  STATUS_DETAILS,
  TOPIC_DETAIL,
  TOPIC_TARGET,
  coverageOf,
  detailExpectation,
  fixtureId,
  knownPeriod,
  supportMonths,
  unknownPeriod,
  violationOf,
} from './guest-voice-interactive.test-fixtures'

type Patch = Readonly<Record<string, unknown>>
type Case = readonly [string, unknown, GuestVoiceDetailTarget]
type Named = readonly [string, unknown]

const ISSUE_LESS = { kind: 'concern', issueId: null, reason: 'health' } as const
const SEARCH = { ...SELECTED_DATES, issueId: ISSUE_ID, sense: 'complaint' } as const
const EXAMPLE = { inboxItemId: ITEM_IDS[2], localDate: '2026-12-12', rating: 2 } as const
const TWELVE_MONTHS = { startLocalDate: '2026-01-01', endLocalDate: '2026-12-16' }
/** Four comments in a year of six: assessed, but no pattern is proved. */
const LOW_COVERAGE = coverageOf(knownPeriod(SELECTED_DATES, 4), {
  status: 'below_ten',
  textReviewCount: 6,
})
const LIKED = {
  issueId: null,
  name: CLEANLINESS,
  reviewCount: 2,
  causeRows: [{ label: 'Clean', reviewCount: 2 }],
}
const DISLIKED = {
  issueId: ISSUE_ID,
  name: CLEANLINESS,
  reviewCount: 6,
  causeRows: [{ label: 'Dirty', reviewCount: 4 }],
}

function issue(patch: Patch): Patch {
  return { ...ISSUE_DETAIL, drawer: { ...ISSUE_DETAIL.drawer, ...patch } }
}
function concern(patch: Patch): Patch {
  return { ...CONCERN_DETAIL, drawer: { ...CONCERN_DETAIL.drawer, ...patch } }
}
function topic(patch: Patch): Patch {
  return { ...TOPIC_DETAIL, drawer: { ...TOPIC_DETAIL.drawer, ...patch } }
}
/** Permitted evidence: one example and this issue's complaint search, then `patch`. */
function evidence(patch: Patch): Patch {
  return { access: 'permitted', examples: [EXAMPLE], search: SEARCH, ...patch }
}
function searched(patch: Patch): Patch {
  return evidence({ search: { ...SEARCH, ...patch } })
}
/** The concern without an issue, as its report and search must name it. */
function issueLess(patch: Patch): Patch {
  return concern({
    target: ISSUE_LESS,
    issueName: null,
    topic: null,
    evidence: searched({ issueId: null, sense: null }),
    ...patch,
  })
}

/** `detail` with the reader's Inbox search refused at its top. */
function denied(detail: Patch): Patch {
  return { ...detail, inboxSearch: 'denied' }
}

/** Each case asked for `target`. */
function asked(target: GuestVoiceDetailTarget, cases: readonly Named[]): readonly Case[] {
  return cases.map(([name, detail]) => [name, detail, target] as const)
}

function problemOf(
  detail: unknown,
  target: GuestVoiceDetailTarget,
): GuestVoiceCheckProblem | null {
  const check = checkGuestVoiceDetail(detail, detailExpectation(target))
  return check.ok ? null : check.problem
}

const ACCEPTED: readonly Case[] = [
  ['an issue named by a tabled object', issue({ definition: 'Bathroom' }), ISSUE_TARGET],
  [
    'a history of the selected window alone',
    issue({
      historyCoverage: 'window_only',
      twelveMonthSeries: supportMonths(SELECTED_DATES, [2, 4]),
    }),
    ISSUE_TARGET,
  ],
  ['an issue without search', issue({ evidence: { access: 'refused' } }), ISSUE_TARGET],
  [
    'an issue without examples',
    issue({ evidence: evidence({ examples: [] }) }),
    ISSUE_TARGET,
  ],
  [
    'fewer monthly members than the report where the breakdown is unknown',
    concern({
      coverage: coverageOf(unknownPeriod(SELECTED_DATES, 30, 'check_failed')),
      monthlySeries: supportMonths(SELECTED_DATES, [0, 1]),
    }),
    CONCERN_TARGET,
  ],
  [
    'a report searched in either sense',
    concern({ evidence: searched({ sense: null }) }),
    CONCERN_TARGET,
  ],
  ['a report without an issue', issueLess({}), ISSUE_LESS],
  [
    'an issue refused at its top and in its evidence',
    denied(issue({ evidence: { access: 'refused' } })),
    ISSUE_TARGET,
  ],
  [
    'a report refused at its top and in its evidence',
    denied(concern({ evidence: { access: 'refused' } })),
    CONCERN_TARGET,
  ],
  ['a topic refused at its top', denied(TOPIC_DETAIL), TOPIC_TARGET],
  [
    'a topic with no causes yet',
    topic({ likedCauses: [], dislikedCauses: [] }),
    TOPIC_TARGET,
  ],
]

describe('detail answers the rules accept', () => {
  it.each(ACCEPTED)('%s', (_name, detail, target) => {
    expect(problemOf(detail, target)).toBeNull()
  })

  it.each(STATUS_DETAILS)('the $status answer refused at its top', (detail) => {
    expect(problemOf(denied(detail), ISSUE_TARGET)).toBeNull()
  })
})

describe('a search refused at the top of a detail', () => {
  const ruleOf = (detail: unknown, target: GuestVoiceDetailTarget) =>
    violationOf(() => assertGuestVoiceDetail(detail, detailExpectation(target)))

  it.each([
    ['an issue', denied(ISSUE_DETAIL), ISSUE_TARGET],
    ['a report', denied(CONCERN_DETAIL), CONCERN_TARGET],
  ] as const)('leaves no permitted evidence in %s below it', (_name, detail, target) => {
    expect(ruleOf(detail, target)).toBe('malformed (search refused)')
  })

  it.each([
    ['a grant', 'permitted'],
    ['another word', 'refused'],
    ['an empty refusal', null],
  ])('says a refusal or nothing: %s is malformed in its field', (_name, inboxSearch) => {
    const said = [
      ruleOf({ ...ISSUE_DETAIL, inboxSearch }, ISSUE_TARGET),
      ruleOf({ ...TOPIC_DETAIL, inboxSearch }, TOPIC_TARGET),
      ruleOf({ ...STATUS_DETAILS[0], inboxSearch }, ISSUE_TARGET),
    ]
    expect(said).toEqual([0, 1, 2].map(() => 'malformed (invalid_value at inboxSearch)'))
  })
})

const OTHER_READS: readonly Case[] = [
  [
    'another issue',
    ISSUE_DETAIL,
    { kind: 'issue', issueId: fixtureId(999), sense: 'complaint' },
  ],
  [
    'the other sense',
    ISSUE_DETAIL,
    { kind: 'issue', issueId: ISSUE_ID, sense: 'praise' },
  ],
  ['another reason', CONCERN_DETAIL, { ...CONCERN_TARGET, reason: 'safety' }],
  ['the report without an issue', CONCERN_DETAIL, ISSUE_LESS],
  ['another topic', TOPIC_DETAIL, { kind: 'topic', topic: 'safety' }],
  ['another kind of target', TOPIC_DETAIL, ISSUE_TARGET],
]

describe('detail answers for another read', () => {
  it.each(OTHER_READS)(
    'refuse a detail asked for %s as a mismatch',
    (_name, detail, target) => {
      expect(problemOf(detail, target)).toBe('mismatch')
    },
  )

  it('refuse a detail of other dates as a mismatch', () => {
    const otherEnd = { ...detailExpectation(ISSUE_TARGET), endLocalDate: '2026-12-15' }
    const otherStart = {
      ...detailExpectation(TOPIC_TARGET),
      startLocalDate: '2026-11-18',
    }
    expect([
      checkGuestVoiceDetail(ISSUE_DETAIL, otherEnd),
      checkGuestVoiceDetail(TOPIC_DETAIL, otherStart),
    ]).toEqual([
      { ok: false, problem: 'mismatch' },
      { ok: false, problem: 'mismatch' },
    ])
  })
})

const ISSUE_CASES = asked(ISSUE_TARGET, [
  ['a field the contract does not name', issue({ quote: 'The towels were mouldy' })],
  [
    'legacy evidence with content',
    issue({ liveEvidence: [{ text: 'The towels were mouldy' }] }),
  ],
  ['an issue no pattern proves', issue({ coverage: LOW_COVERAGE })],
  ['a guest’s words as the definition', issue({ definition: 'Mouldy towels' })],
  ['another topic’s object as the definition', issue({ definition: 'Barbecue' })],
  ['a mention after the selection', issue({ lastMentionedLocalDate: '2026-12-17' })],
  [
    'a cause row of the other sense',
    issue({ causeRows: [{ label: 'Clean', reviewCount: 2 }] }),
  ],
  [
    'an average of no comments',
    issue({
      commentComparison: { ...ISSUE_DETAIL.drawer.commentComparison, otherCount: 0 },
    }),
  ],
  ['a linked report twice', issue({ linkedConcerns: [SERIOUS_GROUP, SERIOUS_GROUP] })],
  [
    'a linked report before the selection',
    issue({
      linkedConcerns: [{ ...SERIOUS_GROUP, lastReportedLocalDate: '2026-11-16' }],
    }),
  ],
  ['no history at all', issue({ twelveMonthSeries: [] })],
  [
    'eleven months of a twelve-month history',
    issue({
      twelveMonthSeries: supportMonths(
        { ...TWELVE_MONTHS, startLocalDate: '2026-02-01' },
        [],
      ),
    }),
  ],
  [
    'a twelve-month history from mid-month',
    issue({
      twelveMonthSeries: supportMonths(
        { ...TWELVE_MONTHS, startLocalDate: '2026-01-05' },
        [],
      ),
    }),
  ],
  ['a window history of twelve months', issue({ historyCoverage: 'window_only' })],
  [
    'monthly support beyond the month’s assessed comments',
    issue({ twelveMonthSeries: supportMonths(TWELVE_MONTHS, [11]) }),
  ],
  [
    'months that leave a gap',
    issue({
      twelveMonthSeries: ISSUE_DETAIL.drawer.twelveMonthSeries.filter(
        (month) => month.month !== '2026-06',
      ),
    }),
  ],
  [
    'a search for another issue',
    issue({ evidence: searched({ issueId: fixtureId(999) }) }),
  ],
  ['a search in the other sense', issue({ evidence: searched({ sense: 'praise' }) })],
  ['a search in either sense', issue({ evidence: searched({ sense: null }) })],
  [
    'a search beyond the selection',
    issue({ evidence: searched({ startLocalDate: '2026-11-01' }) }),
  ],
  [
    'an example before the selection',
    issue({
      evidence: evidence({ examples: [{ ...EXAMPLE, localDate: '2026-11-16' }] }),
    }),
  ],
  ['one example twice', issue({ evidence: evidence({ examples: [EXAMPLE, EXAMPLE] }) })],
  [
    'a fourth example',
    issue({
      evidence: evidence({
        examples: [...ITEM_IDS, fixtureId(204)].map((inboxItemId) => ({
          ...EXAMPLE,
          inboxItemId,
        })),
      }),
    }),
  ],
  [
    'the words of an example review',
    issue({
      evidence: evidence({ examples: [{ ...EXAMPLE, text: 'The towels were mouldy' }] }),
    }),
  ],
])

const CONCERN_CASES = asked(CONCERN_TARGET, [
  [
    'monthly members short of the report',
    concern({ monthlySeries: supportMonths(SELECTED_DATES, [0, 1]) }),
  ],
  [
    'monthly members beyond the report',
    concern({ monthlySeries: supportMonths(SELECTED_DATES, [1, 2]) }),
  ],
  [
    'months that miss the selected start',
    concern({
      monthlySeries: supportMonths(
        { ...SELECTED_DATES, startLocalDate: '2026-12-01' },
        [2],
      ),
    }),
  ],
  ['a title that names a cause', concern({ title: 'Reported health concern — dirty' })],
  ['a title of another reason', concern({ title: 'Reported safety concern' })],
  ['a report after the selection', concern({ lastReportedLocalDate: '2026-12-17' })],
  ['a report searched for praise', concern({ evidence: searched({ sense: 'praise' }) })],
  ['legacy evidence with content', concern({ liveEvidence: ['The towels were mouldy'] })],
])

const ISSUE_LESS_CASES = asked(ISSUE_LESS, [
  ['a report without an issue that names one', issueLess({ issueName: CLEANLINESS })],
  ['a report without an issue that names a topic', issueLess({ topic: 'cleanliness' })],
  [
    'a report without an issue searched for complaints',
    issueLess({ evidence: searched({ issueId: null }) }),
  ],
  [
    'a report without an issue searched for one',
    issueLess({ evidence: searched({ sense: null }) }),
  ],
])

const TOPIC_CASES = asked(TOPIC_TARGET, [
  ['a topic no pattern proves', topic({ coverage: LOW_COVERAGE })],
  [
    'a row without an issue under a manager’s name',
    topic({
      likedCauses: [{ ...LIKED, name: { text: 'Cleanliness', source: 'manager' } }],
    }),
  ],
  [
    'a row without an issue under an object’s name',
    topic({
      likedCauses: [{ ...LIKED, name: { text: 'Bathroom', source: 'automatic' } }],
    }),
  ],
  ['one issue twice in a sense', topic({ dislikedCauses: [DISLIKED, DISLIKED] })],
  [
    'a complaint cause among the liked',
    topic({
      likedCauses: [{ ...LIKED, causeRows: [{ label: 'Dirty', reviewCount: 2 }] }],
    }),
  ],
  [
    'a cause row beyond its issue',
    topic({
      dislikedCauses: [{ ...DISLIKED, causeRows: [{ label: 'Dirty', reviewCount: 7 }] }],
    }),
  ],
  ['a linked report twice', topic({ linkedConcerns: [SERIOUS_GROUP, SERIOUS_GROUP] })],
  [
    'an assessment that is not its reviews',
    topic({ assessment: { ...ASSESSMENT, happyReviewCount: 2 } }),
  ],
  ['search evidence on a topic', topic({ evidence: { access: 'refused' } })],
])

describe('detail answers the rules refuse', () => {
  it.each([...ISSUE_CASES, ...CONCERN_CASES, ...ISSUE_LESS_CASES, ...TOPIC_CASES])(
    'refuses %s as malformed',
    (_name, detail, target) => {
      expect(problemOf(detail, target)).toBe('malformed')
    },
  )
})
