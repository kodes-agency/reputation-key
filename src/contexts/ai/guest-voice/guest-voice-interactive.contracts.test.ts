// The coverage-v1 entry points: every current variant passes as the server sends it and
// as a cache or a stream hands it back; an older or unmarked answer, another key's
// answer and a planted field are refused without echoing content; a reader who may not
// search keeps every count; the reader helpers follow the coverage.
import { describe, expect, it } from 'vitest'
import { aiKeys } from '#/shared/queries/query-keys'
import {
  GUEST_VOICE_CONTRACT,
  guestVoiceDetailKey,
  guestVoicePageKey,
  type GuestVoiceConcernDetail,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceDrawer,
  type GuestVoiceFullRead,
  type GuestVoiceIssueDetail,
  type GuestVoicePageRead,
  type GuestVoiceTopicDetail,
  type GuestVoiceTopicIssueRow,
} from './contracts'
import {
  GuestVoiceContractViolation,
  assertGuestVoiceDetail,
  assertGuestVoicePage,
  checkGuestVoiceDetail,
  checkGuestVoicePage,
  checkGuestVoiceQueryEntry,
  detailAgreesWithPage,
  guestVoiceDetailRefusesSearch,
  guestVoiceSchedule,
  mayShowAllClear,
  withoutInboxSearch,
} from './guest-voice-interactive.contracts'
import {
  CLEANLINESS,
  CONCERN_DETAIL,
  CONCERN_TARGET,
  FIX_CARD,
  ISSUE_DETAIL,
  ISSUE_TARGET,
  LOW_PAGE,
  PAGES,
  PAGE_EXPECTATION,
  PREPARING_PAGE,
  PROPERTY_ID,
  READY_PAGE,
  SELECTED_DATES,
  SERIOUS_GROUP,
  STATUS_DETAILS,
  TOPIC_DETAIL,
  TOPIC_TARGET,
  UNASSESSED_PAGE,
  coverageOf,
  detailExpectation,
  fixtureId,
  knownPeriod,
  seriousReports,
  statistics,
} from './guest-voice-interactive.test-fixtures'

const READY_DETAILS = [
  ['issue', ISSUE_DETAIL, ISSUE_TARGET],
  ['concern', CONCERN_DETAIL, CONCERN_TARGET],
  ['topic', TOPIC_DETAIL, TOPIC_TARGET],
] as const
const DISABLED_PAGE: GuestVoicePageRead = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'disabled',
}
const NOT_FOUND: GuestVoiceDetailResult = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'not_found',
}
const PREPARING_DETAIL: GuestVoiceDetailResult = {
  contract: GUEST_VOICE_CONTRACT,
  status: 'preparing',
}
const MISMATCH = { ok: false, problem: 'mismatch' }
/** Three of the thirty selected comments still owe an assessment. */
const OWED_COVERAGE = coverageOf(
  knownPeriod(SELECTED_DATES, 30, { starOnly: 10, pending: 3 }),
)

type Entry = Readonly<{ queryKey: readonly unknown[]; data: unknown }>

/** An entry as the server dehydrates it and the browser hydrates it or streams it in. */
function hydrated(queryKey: readonly unknown[], data: unknown): Entry {
  return JSON.parse(JSON.stringify({ queryKey, data }))
}

/** `key` with `value` in place of its part at `index`. */
function replaced(key: readonly unknown[], index: number, value: unknown): unknown[] {
  return key.map((part, at) => (at === index ? value : part))
}

const SCOPE = {
  readerId: 'reader-1',
  organizationId: 'organization-1',
  propertyId: PROPERTY_ID,
  range: '30d',
} as const
const PAGE_KEY = guestVoicePageKey(SCOPE)

function detailKey(target: GuestVoiceDetailTarget): readonly unknown[] {
  return guestVoiceDetailKey({ ...SCOPE, readNumber: 1, ...SELECTED_DATES, target })
}

describe('checkGuestVoicePage and checkGuestVoiceDetail', () => {
  it.each(PAGES)('accept the %s page as sent and after JSON', (_name, page) => {
    expect(checkGuestVoicePage(page, PAGE_EXPECTATION)).toEqual({ ok: true, value: page })
    expect(
      checkGuestVoicePage(JSON.parse(JSON.stringify(page)), PAGE_EXPECTATION),
    ).toEqual({ ok: true, value: page })
  })

  it.each(READY_DETAILS)(
    'accept a ready %s detail as sent and after JSON',
    (_name, detail, target) => {
      const expected = detailExpectation(target)
      expect(checkGuestVoiceDetail(detail, expected)).toEqual({ ok: true, value: detail })
      expect(checkGuestVoiceDetail(JSON.parse(JSON.stringify(detail)), expected)).toEqual(
        {
          ok: true,
          value: detail,
        },
      )
    },
  )

  it.each(STATUS_DETAILS)('accept the $status detail for any target', (detail) => {
    const checks = [ISSUE_TARGET, CONCERN_TARGET, TOPIC_TARGET].map((target) =>
      checkGuestVoiceDetail(detail, detailExpectation(target)),
    )
    expect(checks).toEqual([0, 1, 2].map(() => ({ ok: true, value: detail })))
  })

  it.each([
    ['no marker', { status: 'disabled' }],
    ['an older marker', { contract: 'coverage-v0', status: 'disabled' }],
    ['a marker in another case', { contract: 'Coverage-V1', status: 'disabled' }],
    ['a legacy read', { status: 'ready', window: '30d', fixFirst: [], inShort: [] }],
    ['nothing', null],
    ['a list', [READY_PAGE]],
  ])('refuse %s as unmarked, page or detail', (_name, value) => {
    const unmarked = { ok: false, problem: 'unmarked' }
    expect(checkGuestVoicePage(value, PAGE_EXPECTATION)).toEqual(unmarked)
    expect(checkGuestVoiceDetail(value, detailExpectation(ISSUE_TARGET))).toEqual(
      unmarked,
    )
  })

  it('answer the range that asked, where auto and the historic all take any window', () => {
    const asked = (range: 'auto' | 'all' | '90d') =>
      checkGuestVoicePage(READY_PAGE, { ...PAGE_EXPECTATION, range }).ok
    expect([asked('auto'), asked('all'), asked('90d')]).toEqual([true, true, false])
    expect(
      checkGuestVoicePage(READY_PAGE, { ...PAGE_EXPECTATION, range: '90d' }),
    ).toEqual(MISMATCH)
  })

  it('refuse a page answer as a detail and a detail answer as a page', () => {
    const malformed = { ok: false, problem: 'malformed' }
    expect(checkGuestVoicePage(ISSUE_DETAIL, PAGE_EXPECTATION)).toEqual(malformed)
    expect(checkGuestVoiceDetail(READY_PAGE, detailExpectation(ISSUE_TARGET))).toEqual(
      malformed,
    )
  })
})

describe('assertGuestVoicePage and assertGuestVoiceDetail', () => {
  it('return the checked answer', () => {
    expect(assertGuestVoicePage(READY_PAGE, PAGE_EXPECTATION)).toEqual(READY_PAGE)
    expect(
      assertGuestVoiceDetail(CONCERN_DETAIL, detailExpectation(CONCERN_TARGET)),
    ).toEqual(CONCERN_DETAIL)
  })

  it('throw a violation that names the schema position, never the planted words', () => {
    const planted: GuestVoiceFullRead = {
      ...READY_PAGE,
      watch: READY_PAGE.watch.map((card) => ({
        ...card,
        title: { text: 'Mouldy towels by the pool', source: 'automatic' },
      })),
    }
    expect(() => assertGuestVoicePage(planted, PAGE_EXPECTATION)).toThrow(
      GuestVoiceContractViolation,
    )
    expect(() => assertGuestVoicePage(planted, PAGE_EXPECTATION)).toThrow(
      /^Guest Voice coverage-v1 answer refused: malformed \(custom at watch\.0\.title\)$/u,
    )
  })

  it('throw a mismatch or an unmarked answer by its rule', () => {
    expect(() =>
      assertGuestVoicePage(READY_PAGE, { ...PAGE_EXPECTATION, range: '90d' }),
    ).toThrow('Guest Voice coverage-v1 answer refused: mismatch (window)')
    expect(() =>
      assertGuestVoiceDetail({ status: 'not_found' }, detailExpectation(TOPIC_TARGET)),
    ).toThrow('Guest Voice coverage-v1 answer refused: unmarked (contract)')
    expect(() =>
      assertGuestVoiceDetail(ISSUE_DETAIL, detailExpectation(TOPIC_TARGET)),
    ).toThrow('Guest Voice coverage-v1 answer refused: mismatch (target)')
  })
})

describe('checkGuestVoiceQueryEntry', () => {
  it('keeps the original Overview period separate from a rolling window and a different day', () => {
    const key = guestVoicePageKey({ ...SCOPE, dates: SELECTED_DATES })
    expect(key).not.toEqual(PAGE_KEY)
    expect(checkGuestVoiceQueryEntry(key, READY_PAGE).ok).toBe(true)
    const other = guestVoicePageKey({
      ...SCOPE,
      dates: { ...SELECTED_DATES, endLocalDate: '2025-01-02' },
    })
    expect(checkGuestVoiceQueryEntry(other, READY_PAGE)).toEqual({
      ok: false,
      problem: 'mismatch',
    })
    expect(checkGuestVoiceQueryEntry([...PAGE_KEY, 'extra'], READY_PAGE).ok).toBe(false)
  })
  it('accepts the initial page entry and a later streamed detail entry, hydrated', () => {
    const initial = hydrated(PAGE_KEY, READY_PAGE)
    const streamed = hydrated(detailKey(ISSUE_TARGET), ISSUE_DETAIL)
    expect(checkGuestVoiceQueryEntry(initial.queryKey, initial.data)).toEqual({
      ok: true,
      value: READY_PAGE,
    })
    expect(checkGuestVoiceQueryEntry(streamed.queryKey, streamed.data)).toEqual({
      ok: true,
      value: ISSUE_DETAIL,
    })
  })

  it.each([
    ['a legacy window key', aiKeys.guestVoiceV2(PROPERTY_ID, '30d'), READY_PAGE],
    [
      'an unversioned page key',
      [...aiKeys.guestVoiceV2Property(PROPERTY_ID), 'reader-1', 'org-1', '30d', 'page'],
      READY_PAGE,
    ],
    ['an older contract', replaced(PAGE_KEY, 3, 'coverage-v0'), READY_PAGE],
    ['the historic all range', replaced(PAGE_KEY, 6, 'all'), READY_PAGE],
    ['a Property id that is not one', replaced(PAGE_KEY, 2, 'property-1'), READY_PAGE],
    ['an empty reader', replaced(PAGE_KEY, 4, ''), READY_PAGE],
    ['read number zero', replaced(detailKey(ISSUE_TARGET), 8, 0), ISSUE_DETAIL],
    [
      'dates that run backwards',
      replaced(replaced(detailKey(ISSUE_TARGET), 9, '2026-12-16'), 10, '2026-11-17'),
      ISSUE_DETAIL,
    ],
    ['a page key of another Property', replaced(PAGE_KEY, 2, fixtureId(2)), READY_PAGE],
    ['a detail key of another target', detailKey(TOPIC_TARGET), ISSUE_DETAIL],
    [
      'a detail key of other dates',
      replaced(detailKey(ISSUE_TARGET), 9, '2026-11-18'),
      ISSUE_DETAIL,
    ],
    ['another feature', ['ai', 'review-analysis-progress', PROPERTY_ID], READY_PAGE],
  ])('refuses an entry under %s as a mismatch', (_name, queryKey, data) => {
    const entry = hydrated(queryKey, data)
    expect(checkGuestVoiceQueryEntry(entry.queryKey, entry.data)).toEqual(MISMATCH)
  })

  it('refuses a streamed entry with a planted field', () => {
    const planted = {
      ...ISSUE_DETAIL,
      drawer: { ...ISSUE_DETAIL.drawer, quote: 'The towels were mouldy' },
    }
    const entry = hydrated(detailKey(ISSUE_TARGET), planted)
    expect(checkGuestVoiceQueryEntry(entry.queryKey, entry.data)).toEqual({
      ok: false,
      problem: 'malformed',
    })
  })
})

describe('withoutInboxSearch', () => {
  it('withdraws the staff link and recent links, keeps every count and still checks', () => {
    const page = withoutInboxSearch(READY_PAGE)
    const low = withoutInboxSearch(LOW_PAGE)
    expect(page).toEqual({
      ...READY_PAGE,
      inboxSearch: 'denied',
      staffPraise: { reviewCount: 3, inboxHref: null },
    })
    expect(low).toEqual({
      ...LOW_PAGE,
      inboxSearch: 'denied',
      latestReviewCount: 0,
      latestReviews: [],
    })
    expect(
      [page, low].map((read) => checkGuestVoicePage(read, PAGE_EXPECTATION)),
    ).toEqual([
      { ok: true, value: page },
      { ok: true, value: low },
    ])
  })

  it.each([
    ['issue', ISSUE_DETAIL, ISSUE_TARGET],
    ['concern', CONCERN_DETAIL, CONCERN_TARGET],
  ] as const)(
    'refuses the search of an %s detail at its top and in its evidence, and still checks',
    (_name, detail, target) => {
      const refused = withoutInboxSearch(detail)
      expect(refused).toEqual({
        ...detail,
        inboxSearch: 'denied',
        drawer: { ...detail.drawer, evidence: { access: 'refused' } },
      })
      expect(checkGuestVoiceDetail(refused, detailExpectation(target)).ok).toBe(true)
    },
  )

  it('says the refusal at the top of a topic, which has no evidence of its own', () => {
    const refused = withoutInboxSearch(TOPIC_DETAIL)
    expect(refused).toEqual({ ...TOPIC_DETAIL, inboxSearch: 'denied' })
    expect(checkGuestVoiceDetail(refused, detailExpectation(TOPIC_TARGET)).ok).toBe(true)
  })

  it('leaves every answer without a period or a drawer as it is, for its caller to mark', () => {
    const untouched = [...STATUS_DETAILS, ...PAGES.slice(0, 3).map(([, page]) => page)]
    expect(untouched.map((read) => withoutInboxSearch(read) === read)).toEqual(
      untouched.map(() => true),
    )
  })
})

describe('guestVoiceDetailRefusesSearch', () => {
  const WITHDRAWN: readonly (readonly [string, GuestVoiceDetailResult])[] = [
    ['a refusal at the top of an issue', withoutInboxSearch(ISSUE_DETAIL)],
    ['a refusal at the top of a topic', withoutInboxSearch(TOPIC_DETAIL)],
    ...STATUS_DETAILS.map(
      (detail) =>
        [
          `a refusal at the top of the ${detail.status} answer`,
          { ...detail, inboxSearch: 'denied' },
        ] as const,
    ),
    [
      'a drawer’s refused evidence alone',
      {
        ...CONCERN_DETAIL,
        drawer: { ...CONCERN_DETAIL.drawer, evidence: { access: 'refused' } },
      },
    ],
  ]
  const KEPT: readonly (readonly [string, GuestVoiceDetailResult])[] = [
    ['an issue’s permitted evidence', ISSUE_DETAIL],
    ['a report’s permitted evidence', CONCERN_DETAIL],
    ['a topic with nothing said at its top', TOPIC_DETAIL],
    ...STATUS_DETAILS.map((detail) => [`the ${detail.status} answer`, detail] as const),
  ]

  it.each(WITHDRAWN)('withdraws the search on %s', (_name, detail) => {
    expect(guestVoiceDetailRefusesSearch(detail)).toBe(true)
  })

  it.each(KEPT)('withdraws nothing on %s', (_name, detail) => {
    expect(guestVoiceDetailRefusesSearch(detail)).toBe(false)
  })
})

describe('the reader helpers', () => {
  it.each([
    ['no report in a fully assessed selection', LOW_PAGE, true],
    ['a serious report', READY_PAGE, false],
    ['nothing assessed yet', UNASSESSED_PAGE, false],
    ['no breakdown yet', PREPARING_PAGE, false],
  ] as const)('mayShowAllClear with %s is %s', (_name, page, expected) => {
    expect(mayShowAllClear(page)).toBe(expected)
  })

  it.each([
    ['a settled page', READY_PAGE, 'stop'],
    ['a page with work owed', { ...READY_PAGE, coverage: OWED_COVERAGE }, 'poll'],
    ['a page still starting', PREPARING_PAGE, 'starting'],
    [
      'a detail with work owed',
      { ...TOPIC_DETAIL, drawer: { ...TOPIC_DETAIL.drawer, coverage: OWED_COVERAGE } },
      'poll',
    ],
    ['a detail still preparing', PREPARING_DETAIL, 'starting'],
    ['a missing detail', NOT_FOUND, 'stop'],
    ['a disabled page', DISABLED_PAGE, 'stop'],
  ] as const)('guestVoiceSchedule after %s is %s', (_name, read, expected) => {
    expect(guestVoiceSchedule(read)).toBe(expected)
  })

  it.each(READY_DETAILS)(
    'detailAgreesWithPage holds for the %s the page shows',
    (_n, detail) => {
      expect(detailAgreesWithPage(READY_PAGE, detail)).toBe(true)
    },
  )

  it.each([
    [
      'another count',
      READY_PAGE,
      { ...ISSUE_DETAIL, drawer: { ...ISSUE_DETAIL.drawer, statistics: statistics(7) } },
    ],
    [
      'another name',
      READY_PAGE,
      {
        ...ISSUE_DETAIL,
        drawer: {
          ...ISSUE_DETAIL.drawer,
          title: { text: 'Bathroom', source: 'automatic' },
        },
      },
    ],
    [
      'other coverage',
      READY_PAGE,
      { ...TOPIC_DETAIL, drawer: { ...TOPIC_DETAIL.drawer, coverage: OWED_COVERAGE } },
    ],
    [
      'a report the page lacks',
      { ...READY_PAGE, seriousConcerns: seriousReports([]) },
      CONCERN_DETAIL,
    ],
    ['a topic the page lacks', { ...READY_PAGE, everyTopic: [] }, TOPIC_DETAIL],
    ['a detail that is not ready', READY_PAGE, NOT_FOUND],
    ['a page without a period', DISABLED_PAGE, ISSUE_DETAIL],
  ] as const)('detailAgreesWithPage fails with %s', (_name, page, detail) => {
    expect(detailAgreesWithPage(page, detail)).toBe(false)
  })
})

// ─── Agreement, figure by figure ─────────────────────────────────────────────────────
/** The first of `items`; a fixture that lost it fails loudly, not as an undefined read. */
function firstOf<T>(items: readonly T[]): T {
  const [found] = items
  if (found === undefined) throw new Error('The fixture has no first item')
  return found
}
function causeAt(position: number): (typeof FIVE_CAUSES)[number] {
  const found = FIVE_CAUSES[position]
  if (found === undefined) throw new Error(`The fixture has no cause at ${position}`)
  return found
}
const LOVED = firstOf(READY_PAGE.guestsLove)
const WATCHED = firstOf(READY_PAGE.watch)
const DISLIKED = firstOf(TOPIC_DETAIL.drawer.dislikedCauses)
const COMMENTS = ISSUE_DETAIL.drawer.commentComparison
const NO_SEARCH = { access: 'refused' } as const
/** Every cleanliness complaint cause and the rest: a card prints the first four. */
const FIVE_CAUSES = [
  { label: 'Dirty', reviewCount: 4 },
  { label: 'Dust', reviewCount: 3 },
  { label: 'Dusty', reviewCount: 2 },
  { label: 'Stained', reviewCount: 2 },
  { label: 'Other details', reviewCount: 2 },
]

function fullPage(patch: Partial<GuestVoiceFullRead>): GuestVoiceFullRead {
  return { ...READY_PAGE, ...patch }
}
function issueDrawer(patch: Partial<GuestVoiceIssueDetail>): GuestVoiceDetailResult {
  return { ...ISSUE_DETAIL, drawer: { ...ISSUE_DETAIL.drawer, ...patch } }
}
function concernDrawer(patch: Partial<GuestVoiceConcernDetail>): GuestVoiceDetailResult {
  return { ...CONCERN_DETAIL, drawer: { ...CONCERN_DETAIL.drawer, ...patch } }
}
function topicDrawer(patch: Partial<GuestVoiceTopicDetail>): GuestVoiceDetailResult {
  return { ...TOPIC_DETAIL, drawer: { ...TOPIC_DETAIL.drawer, ...patch } }
}
function dislikedRow(patch: Partial<GuestVoiceTopicIssueRow>): GuestVoiceDetailResult {
  return topicDrawer({ dislikedCauses: [{ ...DISLIKED, ...patch }] })
}

/** The drawer the Guests love card opens: its heading, figures and rows. */
const PRAISE: Partial<GuestVoiceIssueDetail> = {
  issueId: LOVED.issueId,
  sense: 'praise',
  topic: LOVED.topic,
  title: LOVED.title,
  definition: LOVED.answerName,
  lastMentionedLocalDate: LOVED.lastMentionedLocalDate,
  statistics: LOVED.statistics,
  commentComparison: { ...COMMENTS, mentionedCount: 12, otherCount: 18 },
  causeRows: LOVED.causeRows,
  linkedConcerns: [],
  evidence: NO_SEARCH,
}
/** The drawer the Watch card opens: one review, no cause yet. */
const WATCHING: Partial<GuestVoiceIssueDetail> = {
  issueId: WATCHED.issueId,
  topic: WATCHED.topic,
  title: WATCHED.title,
  definition: WATCHED.answerName,
  lastMentionedLocalDate: WATCHED.lastMentionedLocalDate,
  statistics: statistics(WATCHED.reviewCount),
  commentComparison: { ...COMMENTS, mentionedCount: 1, otherCount: 29 },
  causeRows: [],
  linkedConcerns: [],
  evidence: NO_SEARCH,
}

type Pair = readonly [string, GuestVoiceFullRead, GuestVoiceDetailResult]

const AGREEING: readonly Pair[] = [
  ['the complaint its Fix first and What changed cards print', READY_PAGE, ISSUE_DETAIL],
  ['the praise its Guests love card prints', READY_PAGE, issueDrawer(PRAISE)],
  ['the issue its Watch card prints', READY_PAGE, issueDrawer(WATCHING)],
  [
    'five causes of which the card prints four',
    fullPage({ fixFirst: [{ ...FIX_CARD, causeRows: FIVE_CAUSES.slice(0, 4) }] }),
    issueDrawer({ causeRows: FIVE_CAUSES }),
  ],
  [
    'a complaint beside the praise side of its change',
    fullPage({
      inShort: READY_PAGE.inShort.filter((entry) => entry.kind !== 'change'),
      whatChanged: READY_PAGE.whatChanged.map((card) => ({
        ...card,
        polarity: 'praise',
        lastMentionedLocalDate: '2026-12-01',
        statistics: statistics(2, 'rising'),
      })),
    }),
    ISSUE_DETAIL,
  ],
  [
    'a bookmark of an issue no card shows',
    READY_PAGE,
    issueDrawer({ issueId: fixtureId(104), linkedConcerns: [], evidence: NO_SEARCH }),
  ],
  [
    'a bookmark of the side of an issue no card shows',
    READY_PAGE,
    issueDrawer({
      sense: 'praise',
      causeRows: [{ label: 'Clean', reviewCount: 2 }],
      linkedConcerns: [],
      evidence: NO_SEARCH,
    }),
  ],
]

const DISAGREEING: readonly Pair[] = [
  [
    'a later day than its cards print',
    READY_PAGE,
    issueDrawer({ lastMentionedLocalDate: '2026-12-13' }),
  ],
  [
    'an average its cards do not print',
    READY_PAGE,
    issueDrawer({ statistics: { ...statistics(6, 'rising'), mentionedAverage: 2.5 } }),
  ],
  [
    'leading causes its card does not print',
    READY_PAGE,
    issueDrawer({
      causeRows: [
        { label: 'Dust', reviewCount: 4 },
        { label: 'Other details', reviewCount: 2 },
      ],
    }),
  ],
  [
    'a cause row its card would print',
    READY_PAGE,
    issueDrawer({ causeRows: [causeAt(0), causeAt(1), causeAt(4)] }),
  ],
  [
    'a What changed card of another day',
    fullPage({
      whatChanged: READY_PAGE.whatChanged.map((card) => ({
        ...card,
        lastMentionedLocalDate: '2026-12-11',
      })),
    }),
    ISSUE_DETAIL,
  ],
  [
    'a What changed card of another average',
    fullPage({
      whatChanged: READY_PAGE.whatChanged.map((card) => ({
        ...card,
        statistics: { ...card.statistics, mentionedAverage: 2.5 },
      })),
    }),
    ISSUE_DETAIL,
  ],
  [
    'a Guests love card of another day',
    READY_PAGE,
    issueDrawer({ ...PRAISE, lastMentionedLocalDate: '2026-12-13' }),
  ],
  [
    'a Guests love card of fewer causes',
    READY_PAGE,
    issueDrawer({
      ...PRAISE,
      causeRows: [...LOVED.causeRows, { label: 'Other details', reviewCount: 2 }],
    }),
  ],
  [
    'a Watch card of another day',
    READY_PAGE,
    issueDrawer({ ...WATCHING, lastMentionedLocalDate: '2026-12-02' }),
  ],
  [
    'a Watch card of another count',
    READY_PAGE,
    issueDrawer({ ...WATCHING, statistics: statistics(2) }),
  ],
  [
    'a Watch card of another name',
    READY_PAGE,
    issueDrawer({ ...WATCHING, title: { text: 'Safety', source: 'manager' } }),
  ],
  [
    'a linked report the page prints otherwise',
    READY_PAGE,
    issueDrawer({ linkedConcerns: [{ ...SERIOUS_GROUP, reviewCount: 3 }] }),
  ],
  [
    'a linked report the page lacks',
    fullPage({
      seriousConcerns: seriousReports([]),
      fixFirst: [{ ...FIX_CARD, urgentReason: null }],
    }),
    ISSUE_DETAIL,
  ],
  ['a report of another topic', READY_PAGE, concernDrawer({ topic: 'safety' })],
  [
    'a report of another day',
    READY_PAGE,
    concernDrawer({ lastReportedLocalDate: '2026-12-11' }),
  ],
  [
    'a report of another title',
    READY_PAGE,
    concernDrawer({ title: 'Reported health concern · 2' }),
  ],
  [
    'a report of another issue name',
    READY_PAGE,
    concernDrawer({ issueName: { text: 'Bathroom', source: 'automatic' } }),
  ],
  ['a topic row of another count', READY_PAGE, dislikedRow({ reviewCount: 5 })],
  [
    'a topic row its card leads otherwise',
    READY_PAGE,
    dislikedRow({ causeRows: [causeAt(0), causeAt(1), causeAt(4)] }),
  ],
  [
    'a topic row of another name than its "In short" line',
    READY_PAGE,
    dislikedRow({ name: { ...CLEANLINESS, source: 'manager' } }),
  ],
  [
    'a topic row of an issue its card files under another topic',
    READY_PAGE,
    topicDrawer({
      likedCauses: [
        {
          issueId: LOVED.issueId,
          name: CLEANLINESS,
          reviewCount: 2,
          causeRows: [{ label: 'Clean', reviewCount: 2 }],
        },
      ],
    }),
  ],
  [
    'a topic’s linked report the page prints otherwise',
    READY_PAGE,
    topicDrawer({
      linkedConcerns: [{ ...SERIOUS_GROUP, lastReportedLocalDate: '2026-12-11' }],
    }),
  ],
]

/** The target a ready drawer answers. */
function targetOf(drawer: GuestVoiceDrawer): GuestVoiceDetailTarget {
  if (drawer.kind === 'issue')
    return { kind: 'issue', issueId: drawer.issueId, sense: drawer.sense }
  return drawer.kind === 'concern'
    ? drawer.target
    : { kind: 'topic', topic: drawer.topic }
}

/** Whether the page and the detail each pass their own check. */
function bothCheck(page: GuestVoiceFullRead, detail: GuestVoiceDetailResult): boolean {
  return (
    detail.status === 'ready' &&
    checkGuestVoicePage(page, PAGE_EXPECTATION).ok &&
    checkGuestVoiceDetail(detail, detailExpectation(targetOf(detail.drawer))).ok
  )
}

describe('detailAgreesWithPage, figure by figure', () => {
  it.each(AGREEING)('holds for %s', (_name, page, detail) => {
    expect(bothCheck(page, detail)).toBe(true)
    expect(detailAgreesWithPage(page, detail)).toBe(true)
  })

  it.each(DISAGREEING)(
    'fails for %s, though each answer checks',
    (_name, page, detail) => {
      expect(bothCheck(page, detail)).toBe(true)
      expect(detailAgreesWithPage(page, detail)).toBe(false)
    },
  )
})
