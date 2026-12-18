import { describe, expect, it } from 'vitest'
import type { GuestVoiceDetailResult, GuestVoicePageRead } from '../contracts'
import {
  checkGuestVoiceDetail,
  checkGuestVoicePage,
} from '../guest-voice-interactive.contracts'
import { causeLabel } from '../guest-voice-labels.contracts'
import {
  CHECK_IN_ALL_UNAVAILABLE,
  CHECK_IN_COLLIDING_TITLES,
  CHECK_IN_COMPARISON_PROVISIONAL,
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_ELEVEN_GROUPS_SCENARIO,
  CHECK_IN_INPUT,
  CHECK_IN_INSUFFICIENT,
  CHECK_IN_NEUTRAL_TOPIC,
  CHECK_IN_NO_SEARCH,
  CHECK_IN_NO_SEARCH_INPUT,
  CHECK_IN_ONE_OF_TWELVE,
  CHECK_IN_ORDINARY,
  CHECK_IN_PREPARING,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_REASON_ONLY,
  CHECK_IN_REASON_ONLY_SCENARIO,
  CHECK_IN_RENAMED,
  CHECK_IN_RENAMED_INPUT,
  CHECK_IN_SLIPPING,
  CHECK_IN_SMALL,
  CHECK_IN_SMALL_CONCERN,
  CHECK_IN_STEADY,
  CHECK_IN_UNKNOWN_BREAKDOWN,
  CHECK_IN_WAITING,
  COLLIDING_ROOM_IDS,
  HAMPTON_READ,
  QUIET_READ,
  checkInDetail,
  scenarioInput,
} from './guest-voice-fixtures-check-in'
import { PROPERTY_ID } from './guest-voice-fixtures-build'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'

const PAGES: Readonly<Record<string, GuestVoicePageRead>> = {
  HAMPTON_READ,
  QUIET_READ,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_COMPARISON_PROVISIONAL,
  CHECK_IN_NO_SEARCH,
  CHECK_IN_STEADY,
  CHECK_IN_SLIPPING,
  CHECK_IN_INSUFFICIENT,
  CHECK_IN_ORDINARY,
  CHECK_IN_RENAMED,
  CHECK_IN_ONE_OF_TWELVE,
  CHECK_IN_ALL_UNAVAILABLE,
  CHECK_IN_WAITING,
  CHECK_IN_UNKNOWN_BREAKDOWN,
  CHECK_IN_PREPARING,
  CHECK_IN_REASON_ONLY,
  CHECK_IN_SMALL,
  CHECK_IN_SMALL_CONCERN,
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_NEUTRAL_TOPIC,
  CHECK_IN_COLLIDING_TITLES,
}

/** Every cause the synthetic analysis produced: none may reach the browser unapproved. */
const RAW_CAUSES = CHECK_IN_INPUT.build.current.flatMap((review) =>
  review.mentions.flatMap((m) =>
    m.cause === null ||
    causeLabel(m.topic, m.polarity === 'positive' ? 'praise' : 'complaint', m.cause)
      ? []
      : [m.cause],
  ),
)

/** Every key and string anywhere in a response. */
function walk(
  value: unknown,
  visit: (key: string, leaf: unknown) => void,
  key = '',
): void {
  if (Array.isArray(value)) value.forEach((item) => walk(item, visit, key))
  else if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) {
      visit(k, v)
      walk(v, visit, k)
    }
}

function expectNoWordsOrInternalReferences(
  response: GuestVoicePageRead | GuestVoiceDetailResult,
) {
  const json = JSON.stringify(response)
  for (const cause of new Set(RAW_CAUSES)) expect(json).not.toContain(cause)
  // Review ids (`b…`) are internal; examples carry Inbox item ids (`c…`) only.
  expect(json).not.toMatch(/b0000000-0000-4000-8000-/u)
  walk(response, (key, leaf) => {
    expect(['reviewId', 'sentenceRanges', 'excerpt', 'offsets']).not.toContain(key)
    if (key === 'text' && typeof leaf !== 'string') expect(leaf).toBeNull()
    if (key === 'quote') expect(leaf).toBeNull()
    if (key === 'liveEvidence' || key === 'causes') expect(leaf).toEqual([])
  })
}

function balances(page: GuestVoicePageRead) {
  if (!('coverage' in page)) return
  const { selected: period } = page.coverage
  expect(period.liveReviewCount).toBe(period.textReviewCount + period.starOnlyCount)
  if (period.breakdown.status === 'known')
    expect(
      period.breakdown.analysedTextReviewCount +
        period.breakdown.pendingTextReviewCount +
        period.breakdown.unavailableTextReviewCount,
    ).toBe(period.textReviewCount)
  if ('allReviewCount' in page) {
    expect(page.allReviewCount).toBe(period.liveReviewCount)
    expect(page.latestReviewCount).toBe(page.latestReviews.length)
  }
}

describe('coverage-v1 page fixtures', () => {
  it.each(Object.entries(PAGES))('%s passes the strict browser contract', (_, page) => {
    expect(checkGuestVoicePage(page, { propertyId: PROPERTY_ID, range: 'auto' })).toEqual(
      { ok: true, value: page },
    )
  })

  it.each(Object.entries(PAGES))('%s balances its counts', (_, page) => balances(page))

  it.each(Object.entries(PAGES))(
    '%s carries no review words or internal references',
    (_, page) => expectNoWordsOrInternalReferences(page),
  )

  it('makes a provisional page from comments genuinely still owed an analysis', () => {
    const { selected: period } = CHECK_IN_PROVISIONAL.coverage
    expect(period.breakdown).toMatchObject({
      status: 'known',
      pendingTextReviewCount: 12,
      unavailableTextReviewCount: 0,
    })
    expect(CHECK_IN_PROVISIONAL.seriousConcerns.coverage).toBe('provisional')
    expect(CHECK_IN_PROVISIONAL.ratingTrend.verdict).toBe('not_enough')
    expect(CHECK_IN_PROVISIONAL.whatChanged).toEqual([])
    expect(HAMPTON_READ.seriousConcerns.coverage).toBe('complete')
    expect(CHECK_IN_COMPARISON_PROVISIONAL.coverage.comparison.status).toBe('covered')
    expect(CHECK_IN_COMPARISON_PROVISIONAL.whatChanged).toEqual([])
  })

  it('states journey two exactly: one of twelve assessed, eleven unavailable, four ratings', () => {
    expect(CHECK_IN_ONE_OF_TWELVE.coverage.selected).toMatchObject({
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-30',
      textReviewCount: 12,
      starOnlyCount: 4,
      breakdown: {
        status: 'known',
        analysedTextReviewCount: 1,
        pendingTextReviewCount: 0,
        unavailableTextReviewCount: 11,
      },
    })
    expect(CHECK_IN_ONE_OF_TWELVE.guestsLove).toEqual([])
    expect(CHECK_IN_ONE_OF_TWELVE.seriousConcerns.reviewCount).toBe(0)
    expect(CHECK_IN_ONE_OF_TWELVE.coverage.comparison.status).toBe('not_covered')
    expect(CHECK_IN_ONE_OF_TWELVE.whatChanged).toEqual([])
  })

  it('separates every counts-only state', () => {
    expect(CHECK_IN_ALL_UNAVAILABLE).toMatchObject({
      status: 'coverage_only',
      seriousConcerns: null,
      coverage: {
        selected: { breakdown: { status: 'known', unavailableTextReviewCount: 12 } },
      },
    })
    expect(CHECK_IN_WAITING).toMatchObject({
      status: 'coverage_only',
      coverage: {
        selected: { breakdown: { status: 'known', pendingTextReviewCount: 12 } },
      },
    })
    expect(CHECK_IN_UNKNOWN_BREAKDOWN).toMatchObject({
      status: 'coverage_only',
      coverage: {
        selected: { breakdown: { status: 'unknown', reason: 'check_failed' } },
      },
    })
    expect(CHECK_IN_PREPARING).toMatchObject({
      status: 'preparing',
      coverage: { selected: { breakdown: { status: 'unknown', reason: 'starting' } } },
    })
  })

  it('keeps a reason-only report and three permitted recent links at a small property', () => {
    if (CHECK_IN_REASON_ONLY.status !== 'not_enough_reviews')
      throw new Error('Journey one is a low-volume page')
    expect(CHECK_IN_REASON_ONLY.coverage.annual).toEqual({
      status: 'below_ten',
      textReviewCount: 3,
    })
    expect(CHECK_IN_REASON_ONLY.seriousConcerns).toMatchObject({
      groupCount: 1,
      reviewCount: 1,
      items: [{ issueId: null, urgentReason: 'health', reviewCount: 1 }],
    })
    expect(CHECK_IN_REASON_ONLY.latestReviews).toHaveLength(3)
    for (const row of CHECK_IN_REASON_ONLY.latestReviews) {
      expect(row.inboxItemId).toMatch(/^c0000000-/u)
      expect(row.text).toBeNull()
    }
    expect(CHECK_IN_SMALL_CONCERN.status).toBe('not_enough_reviews')
    expect(CHECK_IN_SMALL.status).toBe('not_enough_reviews')
  })

  it('withholds every search destination when the reader may not search', () => {
    expect(CHECK_IN_NO_SEARCH.inboxSearch).toBe('denied')
    expect(CHECK_IN_NO_SEARCH.staffPraise?.inboxHref ?? null).toBeNull()
    expect(JSON.stringify(CHECK_IN_NO_SEARCH)).not.toContain('/inbox')
    expect(HAMPTON_READ.staffPraise?.inboxHref).toMatch(/^\/inbox\?propertyId=/u)
  })

  it('splits eleven serious groups into ten and one with the totals kept whole', () => {
    const serious = CHECK_IN_ELEVEN_GROUPS.seriousConcerns
    expect(serious.items).toHaveLength(10)
    expect(serious.additionalItems).toHaveLength(1)
    expect(serious.groupCount).toBe(11)
    expect(serious.reviewCount).toBe(12)
    expect(serious.remainingGroupCount).toBe(1)
    expect(serious.remainingReviewCount).toBe(serious.additionalItems[0]?.reviewCount)
    // Joining both lists recovers every group once, in the server's order.
    const keys = [...serious.items, ...serious.additionalItems].map((item) => item.key)
    expect(new Set(keys).size).toBe(11)
    expect(
      [...serious.items, ...serious.additionalItems].reduce(
        (n, i) => n + i.reviewCount,
        0,
      ),
    ).toBe(12)
  })

  it('keeps server topic order and a neutral-only topic beside a negative one', () => {
    const row = CHECK_IN_NEUTRAL_TOPIC.everyTopic.find((r) => r.topic === 'communication')
    expect(row?.assessment).toMatchObject({
      mentionedReviewCount: 6,
      neutralOnlyReviewCount: 6,
    })
    expect(CHECK_IN_NEUTRAL_TOPIC.everyTopic.map((r) => r.topic).sort()).toEqual(
      [...REVIEW_TOPICS_V3].sort(),
    )
  })

  it('distinguishes colliding automatic titles without ids and keeps the manager name', () => {
    const titles = CHECK_IN_COLLIDING_TITLES.fixFirst.map((item) => [
      item.issueId,
      item.title,
    ])
    const twins = titles.filter(([id]) =>
      (COLLIDING_ROOM_IDS.twins as readonly string[]).includes(id as string),
    )
    expect(twins).toHaveLength(2)
    const texts = twins.map(([, title]) => (title as { text: string }).text)
    expect(new Set(texts).size).toBe(2)
    for (const text of texts) expect(text).not.toContain('ab12')
    expect(titles.find(([id]) => id === COLLIDING_ROOM_IDS.renamed)?.[1]).toEqual({
      text: 'Room',
      source: 'manager',
    })
  })

  it('keeps the rating trend verdicts the dated populations were made for', () => {
    expect(HAMPTON_READ.ratingTrend.verdict).toBe('improving')
    expect(CHECK_IN_STEADY.ratingTrend.verdict).toBe('steady')
    expect(CHECK_IN_SLIPPING.ratingTrend.verdict).toBe('slipping')
    expect(HAMPTON_READ.ratingTrend.months).toHaveLength(13)
  })
})

describe('coverage-v1 detail fixtures', () => {
  const dates = {
    startLocalDate: HAMPTON_READ.coverage.selected.startLocalDate,
    endLocalDate: HAMPTON_READ.coverage.selected.endLocalDate,
  }

  it('resolves every page issue to a valid detail with the same title, count and coverage', () => {
    for (const [items, sense] of [
      [HAMPTON_READ.fixFirst, 'complaint'],
      [HAMPTON_READ.guestsLove, 'praise'],
    ] as const) {
      for (const item of items) {
        const target = { kind: 'issue', issueId: item.issueId, sense } as const
        const read = checkInDetail(target)
        expect(
          checkGuestVoiceDetail(read, { propertyId: PROPERTY_ID, ...dates, target }).ok,
        ).toBe(true)
        expectNoWordsOrInternalReferences(read)
        if (read.status !== 'ready' || read.drawer.kind !== 'issue')
          throw new Error('Fixture must resolve')
        expect(read.drawer.title).toEqual(item.title)
        expect(read.drawer.statistics.reviewCount).toBe(item.statistics.reviewCount)
        expect(read.drawer.coverage).toEqual(HAMPTON_READ.coverage)
        if (read.drawer.evidence.access !== 'permitted') throw new Error('permitted')
        expect(read.drawer.evidence.examples.length).toBeLessThanOrEqual(3)
        for (const example of read.drawer.evidence.examples)
          expect(Object.keys(example).sort()).toEqual([
            'inboxItemId',
            'localDate',
            'rating',
          ])
      }
    }
  })

  it('opens every serious group, including the eleventh, by its exact reason and issue', () => {
    const input = scenarioInput(CHECK_IN_ELEVEN_GROUPS_SCENARIO)
    const serious = CHECK_IN_ELEVEN_GROUPS.seriousConcerns
    const eleventh = serious.additionalItems[0]
    if (!eleventh) throw new Error('Fixture needs an eleventh group')
    expect(eleventh.reviewCount).toBe(serious.remainingReviewCount)
    for (const item of [...serious.items, ...serious.additionalItems]) {
      const target = {
        kind: 'concern',
        issueId: item.issueId,
        reason: item.urgentReason,
      } as const
      const read = checkInDetail(target, input)
      expect(
        checkGuestVoiceDetail(read, { propertyId: PROPERTY_ID, ...dates, target }).ok,
      ).toBe(true)
      if (read.status !== 'ready' || read.drawer.kind !== 'concern')
        throw new Error('Every group must open')
      expect(read.drawer.title).toBe(item.title)
      expect(read.drawer.reviewCount).toBe(item.reviewCount)
      expect(read.drawer.lastReportedLocalDate).toBe(item.lastReportedLocalDate)
    }
  })

  it('opens journey one: a reason-only report at a small property', () => {
    if (CHECK_IN_REASON_ONLY.status !== 'not_enough_reviews')
      throw new Error('low volume')
    const item = CHECK_IN_REASON_ONLY.seriousConcerns.items[0]
    if (!item) throw new Error('Journey one needs its report')
    const target = { kind: 'concern', issueId: null, reason: 'health' } as const
    const read = checkInDetail(target, scenarioInput(CHECK_IN_REASON_ONLY_SCENARIO))
    if (read.status !== 'ready' || read.drawer.kind !== 'concern')
      throw new Error('ready')
    expect(read.drawer.title).toBe(item.title)
    expect(read.drawer.reviewCount).toBe(1)
    expect(read.drawer.issueName).toBeNull()
  })

  it('keeps a long manager rename consistent between its page row and sheet', () => {
    const item = CHECK_IN_RENAMED.fixFirst.find((i) => i.title.source === 'manager')
    if (!item) throw new Error('Renamed fixture needs its issue')
    const read = checkInDetail(
      { kind: 'issue', issueId: item.issueId, sense: 'complaint' },
      CHECK_IN_RENAMED_INPUT,
    )
    expect(
      read.status === 'ready' && read.drawer.kind === 'issue' && read.drawer.title,
    ).toEqual(item.title)
  })

  it('gives examples item ids distinct from review ids, and none when asked or denied', () => {
    const target = {
      kind: 'issue',
      issueId: HAMPTON_READ.fixFirst[0]?.issueId ?? '',
      sense: 'complaint',
    } as const
    const some = checkInDetail(target)
    const none = checkInDetail(target, CHECK_IN_INPUT, 'none')
    const denied = checkInDetail(target, CHECK_IN_NO_SEARCH_INPUT)
    if (some.status !== 'ready' || some.drawer.kind !== 'issue') throw new Error('ready')
    if (none.status !== 'ready' || none.drawer.kind !== 'issue') throw new Error('ready')
    if (denied.status !== 'ready' || denied.drawer.kind !== 'issue')
      throw new Error('ready')
    if (some.drawer.evidence.access !== 'permitted') throw new Error('permitted')
    expect(some.drawer.evidence.examples.length).toBeGreaterThan(0)
    for (const example of some.drawer.evidence.examples)
      expect(example.inboxItemId).toMatch(/^c0000000-/u)
    expect(none.drawer.evidence).toMatchObject({ access: 'permitted', examples: [] })
    expect(denied.drawer.evidence).toEqual({ access: 'refused' })
    expect(JSON.stringify(denied)).not.toMatch(/c0000000-/u)
    expect(none.drawer.statistics.reviewCount).toBe(some.drawer.statistics.reviewCount)
    expect(denied.drawer.statistics.reviewCount).toBe(some.drawer.statistics.reviewCount)
  })

  it('answers not_found for a target outside the read', () => {
    expect(
      checkInDetail({ kind: 'issue', issueId: 'missing', sense: 'complaint' }),
    ).toMatchObject({ status: 'not_found' })
  })
})
