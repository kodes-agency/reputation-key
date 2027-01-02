// The page rules of a coverage-v1 answer, each broken once from a valid page: extra or
// legacy fields, counts that cannot be, dates outside the selection, variants the
// coverage does not give, words no table holds, and links a reader may not follow.
import { describe, expect, it } from 'vitest'
import type {
  GuestVoiceCheckProblem,
  GuestVoicePageExpectation,
  GuestVoiceWindow,
} from './contracts'
import {
  assertGuestVoicePage,
  checkGuestVoicePage,
} from './guest-voice-interactive.contracts'
import { concernCoverageOf } from './guest-voice-interactive-rules.contracts'
import { WINDOW_DAYS } from './guest-voice-interactive-schema.contracts'
import {
  ASSESSMENT,
  CLEANLINESS,
  COVERAGE,
  FIX_CARD,
  ISSUE_ID,
  LOW_PAGE,
  PAGE_EXPECTATION,
  PREPARING_PAGE,
  PROPERTY_ID,
  READY_PAGE,
  SELECTED_DATES,
  SERIOUS_GROUP,
  UNASSESSED_PAGE,
  coverageOf,
  fixtureId,
  knownPeriod,
  lateTrend,
  seriousReports,
  statistics,
  unknownPeriod,
  violationOf,
} from './guest-voice-interactive.test-fixtures'
import { addDays } from './local-date.contracts'

type Patch = Readonly<Record<string, unknown>>
type Case = readonly [string, unknown]

const TREND = READY_PAGE.ratingTrend
const [RECENT, OTHER_RECENT] = LOW_PAGE.latestReviews
const TOPIC_ROW = { ...READY_PAGE.everyTopic.at(0), statistics: statistics(6, 'rising') }

function ready(patch: Patch): Patch {
  return { ...READY_PAGE, ...patch }
}
function fixCard(patch: Patch): Patch {
  return ready({ fixFirst: [{ ...FIX_CARD, ...patch }] })
}
function selection(patch: Patch): Patch {
  return ready({
    coverage: { ...COVERAGE, selected: { ...COVERAGE.selected, ...patch } },
  })
}
function line(index: number, patch: Patch): Patch {
  const inShort = READY_PAGE.inShort.map((entry, at) =>
    at === index ? { ...entry, ...patch } : entry,
  )
  return ready({ inShort })
}
function serious(patch: Patch): Patch {
  return ready({ seriousConcerns: { ...READY_PAGE.seriousConcerns, ...patch } })
}
function group(patch: Patch): Patch {
  return ready({ seriousConcerns: seriousReports([{ ...SERIOUS_GROUP, ...patch }]) })
}
function trend(patch: Patch): Patch {
  return ready({ ratingTrend: { ...TREND, ...patch } })
}
function staffSearch(query: string): Patch {
  return ready({ staffPraise: { reviewCount: 3, inboxHref: `/inbox?${query}` } })
}
/** Cleanliness complaint cause rows with these labels, each from two reviews. */
function causeRows(...labels: readonly string[]): Patch {
  return fixCard({ causeRows: labels.map((label) => ({ label, reviewCount: 2 })) })
}
function title(text: string, source: 'automatic' | 'manager' = 'automatic'): Patch {
  return fixCard({ title: { text, source } })
}

/** The card's own report and ten more, each from one review: eleven groups. */
const ELEVEN = seriousReports([
  SERIOUS_GROUP,
  ...Array.from({ length: 10 }, (_, n) => ({
    ...SERIOUS_GROUP,
    key: `issue:${fixtureId(300 + n)}:health`,
    issueId: fixtureId(300 + n),
    title: `Reported health concern · ${n + 1}`,
    reviewCount: 1,
  })),
])
/** No comparison year: nothing may be said to move. */
const UNCOMPARED = {
  ...COVERAGE,
  comparison: { status: 'not_covered' },
  comparisonSupport: { status: 'withheld', reason: 'not_covered' },
}
const STILL = ready({
  coverage: UNCOMPARED,
  inShort: READY_PAGE.inShort.filter((entry) => entry.kind !== 'change'),
  fixFirst: [{ ...FIX_CARD, statistics: statistics(6, 'unknown') }],
  guestsLove: READY_PAGE.guestsLove.map((card) => ({
    ...card,
    statistics: statistics(12, 'unknown'),
  })),
  whatChanged: [],
  everyTopic: [{ ...TOPIC_ROW, statistics: statistics(6, 'unknown') }],
})

function problemOf(page: unknown): GuestVoiceCheckProblem | null {
  const check = checkGuestVoicePage(page, PAGE_EXPECTATION)
  return check.ok ? null : check.problem
}

/** The rule a page breaks, as the server's violation names it, or null. */
function ruleOf(
  page: unknown,
  expected: GuestVoicePageExpectation = PAGE_EXPECTATION,
): string | null {
  return violationOf(() => assertGuestVoicePage(page, expected))
}

describe('page answers the rules accept', () => {
  it.each([
    ['eleven serious groups, the first ten shown', ready({ seriousConcerns: ELEVEN })],
    ['a manager name in its own words', title('Pool towels (east wing)', 'manager')],
    ['a manager name of 80 characters', title('P'.repeat(80), 'manager')],
    ['an approved name and cause', title('Bathroom — dirty')],
    [
      'a topic beside a numbered report',
      group({ title: 'Reported health concern (Cleanliness) · 2' }),
    ],
    ['no change where nothing can be compared', STILL],
    [
      'a staff count for a reader who may not search',
      ready({ inboxSearch: 'denied', staffPraise: { reviewCount: 3, inboxHref: null } }),
    ],
  ])('%s', (_name, page) => {
    expect(problemOf(page)).toBeNull()
  })
})

const SHAPES: readonly Case[] = [
  ['a field the contract does not name', ready({ verdict: 'Mostly mould' })],
  ['a quote on a card', fixCard({ quote: 'The towels were mouldy' })],
  ['causes on a card', fixCard({ causes: ['mould'] })],
  [
    'the text of a recent review',
    { ...LOW_PAGE, latestReviews: [{ ...RECENT, text: 'Lovely' }, OTHER_RECENT] },
  ],
  [
    'a fourth recent review',
    {
      ...LOW_PAGE,
      latestReviewCount: 4,
      latestReviews: [RECENT, OTHER_RECENT, RECENT, RECENT],
    },
  ],
  ['a fifth cause row', causeRows('Dirty', 'Dust', 'Dusty', 'Stained', 'Musty')],
  ['a fourth line', ready({ inShort: [...READY_PAGE.inShort, ...READY_PAGE.inShort] })],
  [
    'a share of a review',
    ready({ sectionTotals: { fixFirst: 1, guestsLove: 1, watch: 1.5 } }),
  ],
  [
    'a count below zero',
    ready({ remainingCounts: { fixFirst: 0, guestsLove: 0, watch: -1 } }),
  ],
  [
    'a month that does not exist',
    trend({ months: TREND.months.map((month) => ({ ...month, month: '2026-13' })) }),
  ],
  [
    'an Inbox item id that is not one',
    {
      ...LOW_PAGE,
      latestReviews: [{ ...RECENT, inboxItemId: 'review-1' }, OTHER_RECENT],
    },
  ],
  [
    'a breakdown gap the domain does not name',
    selection({ breakdown: { status: 'unknown', reason: 'facts_unavailable' } }),
  ],
  [
    'a qualified year of nine comments',
    ready({
      coverage: { ...COVERAGE, annual: { status: 'qualified', textReviewCount: 9 } },
    }),
  ],
  [
    'a watch card of three reviews',
    ready({ watch: READY_PAGE.watch.map((card) => ({ ...card, reviewCount: 3 })) }),
  ],
  [
    'a steady card among the changes',
    ready({
      whatChanged: READY_PAGE.whatChanged.map((card) => ({ ...card, change: 'steady' })),
    }),
  ],
]

const COUNTS: readonly Case[] = [
  ['reviews that are not comments plus stars', selection({ liveReviewCount: 41 })],
  [
    'a breakdown that is not its comments',
    selection({ breakdown: knownPeriod(SELECTED_DATES, 29).breakdown }),
  ],
  [
    'a share text that is not its counts',
    fixCard({ statistics: { ...statistics(6, 'rising'), shareText: '7 of 30' } }),
  ],
  [
    'more mentions than comments',
    fixCard({
      statistics: { ...statistics(6, 'rising'), reviewCount: 31, shareText: '31 of 30' },
    }),
  ],
  [
    'a topic assessment that is not its reviews',
    ready({
      everyTopic: [
        { ...TOPIC_ROW, assessment: { ...ASSESSMENT, mentionedReviewCount: 9 } },
      ],
    }),
  ],
  [
    'a judged topic without its share',
    ready({
      everyTopic: [{ ...TOPIC_ROW, assessment: { ...ASSESSMENT, happyShare: null } }],
    }),
  ],
  ['serious totals that are not their groups', serious({ reviewCount: 3 })],
  [
    'reports held back before the first ten',
    ready({
      seriousConcerns: {
        ...ELEVEN,
        items: ELEVEN.items.slice(0, 9),
        additionalItems: [...ELEVEN.items.slice(9), ...ELEVEN.additionalItems],
        remainingGroupCount: 2,
        remainingReviewCount: 2,
      },
    }),
  ],
  [
    'one report twice',
    ready({ seriousConcerns: seriousReports([SERIOUS_GROUP, SERIOUS_GROUP]) }),
  ],
  [
    'section totals that are not their cards',
    ready({ remainingCounts: { fixFirst: 0, guestsLove: 0, watch: 0 } }),
  ],
  [
    'fewer in a section than it shows',
    ready({
      sectionTotals: { fixFirst: 0, guestsLove: 1, watch: 2 },
      remainingCounts: { fixFirst: 0, guestsLove: 0, watch: 1 },
    }),
  ],
  [
    'staff praise beyond the assessed comments',
    ready({ staffPraise: { reviewCount: 31, inboxHref: null } }),
  ],
]

const DATES_AND_VARIANTS: readonly Case[] = [
  ['selected dates that span no window', selection({ startLocalDate: '2026-11-18' })],
  [
    'a comparison year that is not the one before',
    ready({
      coverage: {
        ...COVERAGE,
        comparison: {
          status: 'covered',
          coverage: knownPeriod(
            { startLocalDate: '2025-11-18', endLocalDate: '2026-11-16' },
            90,
          ),
        },
      },
    }),
  ],
  [
    'support the coverage does not give',
    ready({
      coverage: {
        ...COVERAGE,
        comparisonSupport: { status: 'withheld', reason: 'not_covered' },
      },
    }),
  ],
  [
    'a year that cannot hold the selection',
    {
      ...LOW_PAGE,
      coverage: {
        ...LOW_PAGE.coverage,
        annual: { status: 'below_ten', textReviewCount: 3 },
      },
    },
  ],
  ['a status the coverage does not give', { ...PREPARING_PAGE, coverage: COVERAGE }],
  [
    'serious reports when nothing was assessed',
    { ...UNASSESSED_PAGE, seriousConcerns: seriousReports([]) },
  ],
  ['serious coverage the selection does not give', serious({ coverage: 'provisional' })],
  [
    'a serious report before the selection',
    group({ lastReportedLocalDate: '2026-11-16' }),
  ],
  [
    'a card mentioned after the selection',
    fixCard({ lastMentionedLocalDate: '2026-12-17' }),
  ],
  ['one topic twice', ready({ everyTopic: [TOPIC_ROW, TOPIC_ROW] })],
]

const WORDS: readonly Case[] = [
  ['a guest’s words as a title', title('Mouldy towels')],
  ['a cause the tables do not list', title('Cleanliness — mouldy')],
  ['a topic the taxonomy does not have', title('Cleanliness (Towels)')],
  ['a manager name over 80 characters', title('P'.repeat(81), 'manager')],
  ['an untrimmed manager name', title('Pool towels ', 'manager')],
  ['an empty manager name', title('', 'manager')],
  ['an answer name that is not the topic', fixCard({ answerName: 'Mouldy towels' })],
  ['a cause row of another topic', causeRows('Rude')],
  ['a praise cause on a complaint', causeRows('Clean')],
  ['a guest’s word as a cause row', causeRows('Mouldy')],
  ['one cause row twice', causeRows('Dirty', 'Dirty')],
  [
    'a cause row beyond its issue',
    fixCard({ causeRows: [{ label: 'Dirty', reviewCount: 7 }] }),
  ],
  [
    'a planted word in a line',
    line(0, {
      text: 'Cleanliness is the top problem: 6 of 30 assessed reviews, mostly mould.',
    }),
  ],
  [
    'another number in a line',
    line(0, { text: 'Cleanliness is the top problem: 7 of 30 assessed reviews.' }),
  ],
  [
    'a line without its label',
    line(0, { text: 'Rooms is the top problem: 6 of 30 assessed reviews.' }),
  ],
  [
    'a line about a card its section lacks',
    line(1, {
      issueId: ISSUE_ID,
      topic: 'cleanliness',
      label: CLEANLINESS,
      text: 'Cleanliness is what customers praise most: 6 of 30 assessed reviews.',
    }),
  ],
  [
    'two lines of one kind',
    ready({
      inShort: [...READY_PAGE.inShort.slice(0, 1), ...READY_PAGE.inShort.slice(0, 1)],
    }),
  ],
  [
    'a report title that names a cause',
    group({ title: 'Reported health concern — dirty' }),
  ],
  [
    'a report title with a planted topic',
    group({ title: 'Reported health concern (Mould)' }),
  ],
  ['a report title of another reason', group({ title: 'Reported safety concern' })],
  ['a report key of another reason', group({ key: `issue:${ISSUE_ID}:safety` })],
  [
    'an issue-less report that names a topic',
    group({ key: 'other:health', issueId: null }),
  ],
  ['urgency no report of the issue backs', fixCard({ urgentReason: 'safety' })],
  [
    'a share text with words',
    fixCard({
      statistics: { ...statistics(6, 'rising'), shareText: '6 of 30 customers' },
    }),
  ],
]

describe('page answers the rules refuse', () => {
  it.each([...SHAPES, ...COUNTS, ...DATES_AND_VARIANTS, ...WORDS])(
    'refuses %s as malformed',
    (_name, page) => {
      expect(problemOf(page)).toBe('malformed')
    },
  )

  it.each([
    [
      'a staff link for a reader who may not search',
      ready({ inboxSearch: 'denied' }),
      'malformed',
    ],
    [
      'recent links for a reader who may not search',
      { ...LOW_PAGE, inboxSearch: 'denied' },
      'malformed',
    ],
    [
      'recent links where patterns are proved',
      { ...PREPARING_PAGE, latestReviewCount: 1, latestReviews: [RECENT] },
      'malformed',
    ],
    [
      'one recent link twice',
      { ...LOW_PAGE, latestReviews: [RECENT, RECENT] },
      'malformed',
    ],
    [
      'a staff search of another Property',
      staffSearch(`propertyId=${fixtureId(2)}&since=2026-11-17&until=2026-12-16`),
      'mismatch',
    ],
    [
      'a staff search of other dates',
      staffSearch(`propertyId=${PROPERTY_ID}&since=2026-11-18&until=2026-12-16`),
      'mismatch',
    ],
  ] as const)('refuses %s', (_name, page, problem) => {
    expect(problemOf(page)).toBe(problem)
  })

  it.each([
    ['a changed card', { ...STILL, whatChanged: READY_PAGE.whatChanged }],
    ['a change line', { ...STILL, inShort: READY_PAGE.inShort }],
    ['a rising badge', { ...STILL, fixFirst: [FIX_CARD] }],
    ['a moving topic', { ...STILL, everyTopic: [TOPIC_ROW] }],
  ])('refuses %s without a supported comparison', (_name, page) => {
    expect(problemOf(page)).toBe('malformed')
  })
})

describe('concernCoverageOf', () => {
  it.each([
    ['complete', knownPeriod(SELECTED_DATES, 30)],
    ['provisional', knownPeriod(SELECTED_DATES, 30, { pending: 2 })],
    ['partial', knownPeriod(SELECTED_DATES, 30, { unavailable: 2 })],
    ['partial', unknownPeriod(SELECTED_DATES, 30, 'size_unknown')],
  ] as const)('is %s for its selection', (expected, period) => {
    expect(concernCoverageOf(period)).toBe(expected)
  })
})

// ─── Recent rows ─────────────────────────────────────────────────────────────────────
type Ruled = readonly [string, unknown, string | null]

function recentRow(patch: Patch): Patch {
  return { ...LOW_PAGE, latestReviews: [{ ...RECENT, ...patch }, OTHER_RECENT] }
}
/** A selection of one live comment, its year the same one: a single recent row. */
const ONE_REVIEW = {
  ...LOW_PAGE,
  coverage: coverageOf(knownPeriod(SELECTED_DATES, 1), {
    status: 'below_ten',
    textReviewCount: 1,
  }),
  allReviewCount: 1,
  latestReviewCount: 1,
  latestReviews: [RECENT],
}

describe('the recent rows of a page', () => {
  it.each<Ruled>([
    ['a row on the first selected day', recentRow({ reviewedAt: '2026-11-17' }), null],
    ['a row on the last selected day', recentRow({ reviewedAt: '2026-12-16' }), null],
    ['the one review of a selection', ONE_REVIEW, null],
    [
      'a row before the selection',
      recentRow({ reviewedAt: '2026-11-16' }),
      'malformed (recent rows)',
    ],
    [
      'a row after the selection',
      recentRow({ reviewedAt: '2026-12-17' }),
      'malformed (recent rows)',
    ],
    [
      'more rows than the selection has reviews',
      { ...ONE_REVIEW, latestReviewCount: 2, latestReviews: [RECENT, OTHER_RECENT] },
      'malformed (recent counts)',
    ],
    [
      'rows that are not counted',
      { ...LOW_PAGE, latestReviewCount: 3 },
      'malformed (recent counts)',
    ],
    [
      'reviews that are not the selection’s',
      { ...LOW_PAGE, allReviewCount: 7 },
      'malformed (recent counts)',
    ],
  ])('%s: %s', (_name, page, rule) => {
    expect(ruleOf(page)).toBe(rule)
  })
})

// ─── Rating trend ────────────────────────────────────────────────────────────────────
// The fixture: 14 November and 16 December comments, split on 10 December into 20
// earlier ones (14 happy) and 10 recent ones (8 happy), improving 4.1 to 4.4 stars.

/** The trend with each half patched and then the rest of `patch`. */
function halves(before: Patch, recent: Patch, patch: Patch = {}): Patch {
  return trend({
    before: { ...TREND.before, ...before },
    recent: { ...TREND.recent, ...recent },
    ...patch,
  })
}
const TOO_FEW = { verdict: 'not_enough', reason: 'too_few_reviews' } as const
/** Three of the thirty comments still owe an assessment; nothing claims a change. */
const OWED = {
  ...STILL,
  coverage: coverageOf(knownPeriod(SELECTED_DATES, 30, { starOnly: 10, pending: 3 })),
  seriousConcerns: { ...READY_PAGE.seriousConcerns, coverage: 'provisional' },
}

const TREND_RULES: readonly Ruled[] = [
  ['the 20 earlier and 10 recent comments a verdict needs', READY_PAGE, null],
  ['a rise of exactly 0.20 stars', halves({}, { averageStars: 4.3 }), null],
  ['a steady verdict on any stars', trend({ verdict: 'steady' }), null],
  [
    'too few recent comments, said as such',
    halves(
      { reviewCount: 21, happyReviewCount: 15 },
      { reviewCount: 9, happyReviewCount: 7 },
      TOO_FEW,
    ),
    null,
  ],
  [
    'every comment before the split, a shared month’s too',
    halves(
      { reviewCount: 30, happyReviewCount: 22 },
      { reviewCount: 0, happyReviewCount: 0, averageStars: null },
      TOO_FEW,
    ),
    null,
  ],
  [
    'analysis still owed, said as such',
    {
      ...OWED,
      ratingTrend: { ...TREND, verdict: 'not_enough', reason: 'analysis_incomplete' },
    },
    null,
  ],
  [
    'a verdict on one recent comment',
    halves(
      { reviewCount: 29, happyReviewCount: 21 },
      { reviewCount: 1, happyReviewCount: 1 },
    ),
    'malformed (rating verdict)',
  ],
  [
    'a verdict on one comment beside thirty',
    trend({
      months: TREND.months.map((month) => ({
        ...month,
        reviewCount: month.month === '2026-12' ? 1 : 0,
        averageStars: month.month === '2026-12' ? 5 : null,
        happyReviewCount: month.month === '2026-12' ? 1 : 0,
      })),
      before: {
        ...TREND.before,
        reviewCount: 0,
        averageStars: null,
        happyReviewCount: 0,
      },
      recent: { ...TREND.recent, reviewCount: 1, averageStars: 5, happyReviewCount: 1 },
    }),
    'malformed (rating counts)',
  ],
  [
    'months that are not the selected comments',
    halves(
      {},
      { reviewCount: 11 },
      {
        months: TREND.months.map((month) =>
          month.month === '2026-12' ? { ...month, reviewCount: 17 } : month,
        ),
      },
    ),
    'malformed (rating counts)',
  ],
  [
    'halves that are not their months',
    halves({ reviewCount: 16 }, {}),
    'malformed (rating counts)',
  ],
  [
    'an earlier half short of the month wholly its own',
    halves(
      { reviewCount: 13, happyReviewCount: 10 },
      { reviewCount: 17, happyReviewCount: 12 },
      TOO_FEW,
    ),
    'malformed (rating counts)',
  ],
  [
    'more happy comments than comments',
    halves({ happyReviewCount: 11 }, { happyReviewCount: 11 }),
    'malformed (rating counts)',
  ],
  [
    'months of comments without an average',
    halves(
      {},
      {},
      {
        months: TREND.months.map((month) => ({ ...month, averageStars: null })),
      },
    ),
    'malformed (rating counts)',
  ],
  [
    'a split a day early',
    halves({ endLocalDate: '2026-12-08' }, { startLocalDate: '2026-12-09' }),
    'malformed (rating dates)',
  ],
  [
    'a split a day late',
    halves({ endLocalDate: '2026-12-10' }, { startLocalDate: '2026-12-11' }),
    'malformed (rating dates)',
  ],
  [
    'halves that overlap',
    halves({}, { startLocalDate: '2026-12-01' }),
    'malformed (rating dates)',
  ],
  [
    'months with a gap',
    trend({
      months: TREND.months.map((month) =>
        month.month === '2026-12' ? { ...month, startLocalDate: '2026-12-02' } : month,
      ),
    }),
    'malformed (rating dates)',
  ],
  [
    'a verdict on 19 earlier comments',
    halves(
      { reviewCount: 19, happyReviewCount: 13 },
      { reviewCount: 11, happyReviewCount: 9 },
    ),
    'malformed (rating verdict)',
  ],
  [
    'a verdict on 9 recent comments',
    halves(
      { reviewCount: 21, happyReviewCount: 15 },
      { reviewCount: 9, happyReviewCount: 7 },
    ),
    'malformed (rating verdict)',
  ],
  ['too few said of 20 and 10', trend(TOO_FEW), 'malformed (rating verdict)'],
  [
    'analysis owed said of a fully assessed selection',
    trend({ verdict: 'not_enough', reason: 'analysis_incomplete' }),
    'malformed (rating verdict)',
  ],
  [
    'a verdict while analysis is owed',
    { ...OWED, ratingTrend: TREND },
    'malformed (rating verdict)',
  ],
  [
    'a verdict without its reason',
    trend({ reason: 'too_few_reviews' }),
    'malformed (rating verdict)',
  ],
  [
    'no verdict for an assessed trend',
    trend({ verdict: 'not_enough' }),
    'malformed (rating verdict)',
  ],
  [
    'a rise short of 0.20 stars',
    halves({}, { averageStars: 4.29 }),
    'malformed (rating verdict)',
  ],
  [
    'a slip while the stars rise',
    trend({ verdict: 'slipping' }),
    'malformed (rating verdict)',
  ],
]

const END = SELECTED_DATES.endLocalDate
/** A ready page of `window` to the fixture's end, its trend split on `recentStart`. */
function overWindow(window: GuestVoiceWindow, recentStart: string): Patch {
  const dates = {
    startLocalDate: addDays(END, 1 - WINDOW_DAYS[window]),
    endLocalDate: END,
  }
  return ready({
    window,
    coverage: coverageOf(knownPeriod(dates, 30, { starOnly: 10 })),
    staffPraise: { reviewCount: 3, inboxHref: null },
    ratingTrend: lateTrend(dates, recentStart),
  })
}

describe('the rating trend of a page', () => {
  it.each(TREND_RULES)('%s: %s', (_name, page, rule) => {
    expect(ruleOf(page)).toBe(rule)
  })

  // The method's split: the last quarter of the days, 7 at least and 90 at most.
  it.each([
    ['30d', '2026-12-10'],
    ['90d', '2026-11-25'],
    ['180d', '2026-11-02'],
    ['365d', '2026-09-18'],
  ] as const)(
    'splits a %s selection where the method does, on %s',
    (window, recentStart) => {
      const auto = { ...PAGE_EXPECTATION, range: 'auto' } as const
      const rules = [-1, 0, 1].map((shift) =>
        ruleOf(overWindow(window, addDays(recentStart, shift)), auto),
      )
      expect(rules).toEqual([
        'malformed (rating dates)',
        null,
        'malformed (rating dates)',
      ])
    },
  )
})
