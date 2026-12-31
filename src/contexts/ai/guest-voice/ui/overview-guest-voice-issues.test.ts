import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoicePageRead,
  type GuestVoicePeriodPageRead,
} from '../contracts'
import type {
  GuestVoiceMention,
  GuestVoiceReview,
} from '#/contexts/ai/guest-voice/guest-voice-v2-facts.contracts'
import { checkGuestVoicePage } from '../guest-voice-interactive.contracts'
import { countsAnswer } from './guest-voice-coverage'
import { fixtureId, PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_INPUT,
  CHECK_IN_ONE_OF_TWELVE,
  CHECK_IN_ONE_OF_TWELVE_SCENARIO,
  CHECK_IN_PREPARING,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_REASON_ONLY,
  CHECK_IN_REASON_ONLY_SCENARIO,
  CHECK_IN_UNKNOWN_BREAKDOWN,
  CHECK_IN_WAITING,
  HAMPTON_READ,
  pageOf,
  type UnassessedRow,
} from './guest-voice-fixtures-check-in'
import { OverviewGuestVoiceAnswer, overviewReport } from './overview-guest-voice'
import {
  overviewGuestVoiceModel,
  overviewIssueCountText,
  overviewLeadSearch,
  type OverviewGuestVoiceModel,
  type OverviewSeriousLead,
} from './overview-guest-voice-issues'

// Analysis off offers the admin's button only to a reader who may manage AI.
const reader = vi.hoisted(() => ({ canManageAi: true }))
vi.mock('#/shared/hooks/usePermissions', () => ({
  usePermissions: () => ({ can: () => reader.canManageAi }),
}))

type Reason = NonNullable<GuestVoiceReview['urgentReason']>

const ISSUE = {
  cleanliness: fixtureId('a', 1),
  furniture: fixtureId('a', 2),
  breakIn: fixtureId('a', 12),
} as const
const QUIET = CHECK_IN_INPUT.build.current.map((review) => ({
  ...review,
  urgentReason: null,
}))

function mentionOf(issueGroupId: string): GuestVoiceMention {
  const found = QUIET.flatMap((review) => review.mentions).find(
    (mention) => mention.issueGroupId === issueGroupId,
  )
  if (!found) throw new Error(`No synthetic mention of ${issueGroupId}`)
  return { ...found, mentionOrdinal: 0, polarity: 'negative' }
}

/** The Hampton reviews with no reports, then one report per plan row from the first. */
function reported(
  plan: readonly (readonly [Reason, string | null])[],
): readonly GuestVoiceReview[] {
  return QUIET.map((review, index) => {
    const report = plan[index]
    if (!report) return review
    const [reason, issueId] = report
    return {
      ...review,
      urgentReason: reason,
      mentions: issueId === null ? [] : [mentionOf(issueId)],
    }
  })
}

const repeat = <T>(count: number, value: T): readonly T[] =>
  Array.from({ length: count }, () => value)

function periodOf(page: GuestVoicePageRead): GuestVoicePeriodPageRead {
  if (!('coverage' in page)) throw new Error(`No period: ${page.status}`)
  return page
}

function leadOf(model: OverviewGuestVoiceModel): OverviewSeriousLead {
  const lead = model.serious?.lead
  if (!lead) throw new Error('No serious lead')
  return lead
}

// Four safety reports on one issue, against health's three and two on two others: health
// has more reports in all, but the lead is the first group, with its own count.
const SAFETY_FOUR = periodOf(
  pageOf({
    reviews: reported([
      ...repeat(4, ['safety', ISSUE.breakIn] as const),
      ...repeat(3, ['health', ISSUE.cleanliness] as const),
      ...repeat(2, ['health', ISSUE.furniture] as const),
    ]),
  }),
)

describe('Overview’s serious reports', () => {
  it('leads with four safety reports and totals nine over every group', () => {
    const model = overviewGuestVoiceModel(SAFETY_FOUR)
    expect(model.serious).toMatchObject({ groupCount: 3, reviewCount: 9 })
    const lead = leadOf(model)
    expect(lead).toMatchObject({
      reviewCount: 4,
      target: { kind: 'concern', issueId: ISSUE.breakIn, reason: 'safety' },
    })
    expect(lead.title).toMatch(/safety/iu)
    expect(overviewLeadSearch(lead.target, model)).toEqual({
      range: SAFETY_FOUR.window,
      dates: model.bounds,
      detail: `concern:${ISSUE.breakIn}:safety`,
    })
  })

  it('opens a report with no issue by its reason alone', () => {
    const model = overviewGuestVoiceModel(periodOf(CHECK_IN_REASON_ONLY))
    expect(CHECK_IN_REASON_ONLY.status).toBe('not_enough_reviews')
    expect(model.serious).toMatchObject({ groupCount: 1, reviewCount: 1 })
    const lead = leadOf(model)
    expect(lead).toMatchObject({
      reviewCount: 1,
      target: { kind: 'concern', issueId: null, reason: 'health' },
    })
    expect(overviewLeadSearch(lead.target, model).detail).toBe('concern:other:health')
    // A low-volume year names no recurring claim.
    expect(model).toMatchObject({ complaint: null, praise: null, sentence: null })
  })

  it('tells two reasons on one shared issue apart', () => {
    const read = periodOf(
      pageOf({
        reviews: reported([
          ...repeat(2, ['safety', ISSUE.breakIn] as const),
          ['health', ISSUE.breakIn],
        ]),
      }),
    )
    const lead = leadOf(overviewGuestVoiceModel(read))
    const other = 'seriousConcerns' in read ? read.seriousConcerns?.items[1] : undefined
    expect(lead.target).toEqual({
      kind: 'concern',
      issueId: ISSUE.breakIn,
      reason: 'safety',
    })
    expect(other).toMatchObject({ issueId: ISSUE.breakIn, urgentReason: 'health' })
    expect(overviewLeadSearch(lead.target, overviewGuestVoiceModel(read)).detail).toBe(
      `concern:${ISSUE.breakIn}:safety`,
    )
  })

  it('counts every report, a handled one included, and opens the detail, not a search', () => {
    // An Inbox search can omit a handled report; the read and its detail never do.
    const model = overviewGuestVoiceModel(SAFETY_FOUR)
    const search = overviewLeadSearch(leadOf(model).target, model)
    expect(Object.keys(search).sort()).toEqual(['dates', 'detail', 'range'])
    // A reader without Inbox search keeps the same counts and the same detail.
    const denied = periodOf(
      pageOf({
        inboxSearch: 'denied',
        reviews: reported([
          ...repeat(4, ['safety', ISSUE.breakIn] as const),
          ...repeat(3, ['health', ISSUE.cleanliness] as const),
          ...repeat(2, ['health', ISSUE.furniture] as const),
        ]),
      }),
    )
    expect(overviewGuestVoiceModel(denied).serious).toEqual(model.serious)
  })

  it('totals eleven groups, the one behind “Show more” included', () => {
    const { seriousConcerns } = CHECK_IN_ELEVEN_GROUPS
    expect(seriousConcerns.items).toHaveLength(10)
    expect(seriousConcerns.additionalItems).toHaveLength(1)
    const model = overviewGuestVoiceModel(CHECK_IN_ELEVEN_GROUPS)
    const every = [...seriousConcerns.items, ...seriousConcerns.additionalItems]
    expect(model.serious).toMatchObject({
      groupCount: 11,
      reviewCount: every.reduce((total, item) => total + item.reviewCount, 0),
    })
    expect(model.serious?.reviewCount).toBe(12)
    const first = seriousConcerns.items[0]
    expect(leadOf(model)).toEqual({
      title: first?.title,
      reviewCount: first?.reviewCount,
      target: { kind: 'concern', issueId: first?.issueId, reason: first?.urgentReason },
    })
  })

  it('still leads with a report when not every comment could be assessed', () => {
    const read = periodOf(
      pageOf({
        ...CHECK_IN_ONE_OF_TWELVE_SCENARIO,
        reviews: CHECK_IN_ONE_OF_TWELVE_SCENARIO.reviews.map((review) => ({
          ...review,
          urgentReason: 'safety' as const,
        })),
      }),
    )
    expect(read.status).toBe('ready')
    expect('seriousConcerns' in read && read.seriousConcerns?.coverage).toBe('partial')
    const model = overviewGuestVoiceModel(read)
    expect(model.bounds).toEqual({
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-30',
    })
    expect(model.serious).toMatchObject({ groupCount: 1, reviewCount: 1 })
    expect(leadOf(model).target.reason).toBe('safety')
  })
})

describe('Overview’s period and claims', () => {
  it('keeps the exact bounds of the selected period', () => {
    expect(overviewGuestVoiceModel(HAMPTON_READ).bounds).toEqual({
      startLocalDate: '2025-10-02',
      endLocalDate: '2026-10-01',
    })
    expect(overviewGuestVoiceModel(periodOf(CHECK_IN_WAITING)).bounds).toEqual({
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-30',
    })
  })

  it('names no serious reports where the read could not look for them', () => {
    expect(overviewGuestVoiceModel(periodOf(CHECK_IN_WAITING)).serious).toBeNull()
    expect(overviewGuestVoiceModel(periodOf(CHECK_IN_PREPARING)).serious).toBeNull()
  })

  it('names the first problem to fix, never a serious report, then praise and the first line', () => {
    const model = overviewGuestVoiceModel(HAMPTON_READ)
    const [fix] = HAMPTON_READ.fixFirst
    const [love] = HAMPTON_READ.guestsLove
    expect(model.complaint).toEqual({
      issueId: fix?.issueId,
      title: fix?.title.text,
      reviewCount: fix?.statistics.reviewCount,
    })
    expect(model.praise).toEqual({
      issueId: love?.issueId,
      title: love?.title.text,
      reviewCount: love?.statistics.reviewCount,
    })
    expect(model.sentence).toBe(HAMPTON_READ.inShort[0]?.text)
    expect(
      overviewGuestVoiceModel({
        ...HAMPTON_READ,
        fixFirst: [],
        guestsLove: [],
        inShort: [],
      }),
    ).toMatchObject({ complaint: null, praise: null, sentence: null })
  })

  it('counts distinct reviews, in the singular for one', () => {
    expect(
      overviewIssueCountText({ issueId: 'a', title: 'Cleanliness', reviewCount: 9 }),
    ).toBe('Cleanliness · 9 reviews')
    expect(overviewIssueCountText({ issueId: 'a', title: 'Staff', reviewCount: 1 })).toBe(
      'Staff · 1 review',
    )
  })
})

// The Overview row for one accepted read: what the browser pass (guest-voice-refresh.spec.ts,
// `openHeld`) holds it to while an import is still being assessed, and after.
const RETRY = { onRetry: () => undefined, retrying: false } as const

/** The Overview row for one accepted page answer, as the server would draw it. */
function rowMarkup(page: GuestVoicePageRead): string {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return renderToStaticMarkup(
    createElement(RouterContextProvider, {
      router,
      children: createElement(OverviewGuestVoiceAnswer, {
        propertyId: PROPERTY_ID,
        page,
        retry: RETRY,
      }),
    }),
  )
}

/** The row's words, one space apart. */
function rowText(page: GuestVoicePageRead): string {
  return rowMarkup(page)
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

describe('Overview’s row while comments are still being assessed', () => {
  const LABEL = /provisional/iu
  const ALL_CLEAR =
    /all clear|nothing (urgent|to worry)|no (problems|issues|concerns) (found|reported)/iu

  const pending = (count: number): readonly UnassessedRow[] =>
    Array.from({ length: count }, (_, index) => ({
      number: 960 + index,
      localDate: '2026-09-20',
      rating: 2,
      kind: 'pending',
    }))
  const REVIEWS = CHECK_IN_INPUT.build.current
  // Ten comments assessed and three at work, as the import the browser pass seeds.
  const HELD = periodOf(pageOf({ reviews: REVIEWS.slice(0, 10), unassessed: pending(3) }))
  const SETTLED = periodOf(pageOf({ reviews: REVIEWS.slice(0, 13) }))

  it('labels a held import’s leading complaint provisional, and drops the label once settled', () => {
    expect(HELD.status).toBe('ready')
    expect(overviewGuestVoiceModel(HELD).complaint).not.toBeNull()
    const held = rowText(HELD)
    expect(held).toContain('10 of 13 comments assessed · 3 pending · 0 unavailable')
    expect(held).toContain(
      'Provisional: 3 comments are still being assessed, so what’s shown may change.',
    )
    expect(held).toContain('Complaints')
    const settled = rowText(SETTLED)
    expect(settled).toContain('13 of 13 comments assessed · 0 pending · 0 unavailable')
    expect(settled).toContain('Complaints')
    expect(settled).not.toMatch(LABEL)
  })

  it('labels praise alone, a quiet answer and a zero of serious reports provisional too', () => {
    const praiseOnly = { ...CHECK_IN_PROVISIONAL, fixFirst: [] }
    expect(rowText(praiseOnly)).toContain('Praise')
    expect(rowText(praiseOnly)).toMatch(LABEL)
    const quiet = { ...CHECK_IN_PROVISIONAL, fixFirst: [], guestsLove: [], inShort: [] }
    const quietText = rowText(quiet)
    expect(quietText).toContain('No issue or praise stands out in the reviews assessed.')
    expect(quietText).toMatch(LABEL)
    const noReports = periodOf(
      pageOf({
        reviews: REVIEWS.map((review) => ({ ...review, urgentReason: null })),
        unassessed: pending(3),
      }),
    )
    const noReportsText = rowText(noReports)
    expect(noReportsText).not.toMatch(/serious report/iu)
    expect(noReportsText).toMatch(LABEL)
    expect(noReportsText).not.toMatch(ALL_CLEAR)
  })

  it('labels a low-volume year’s serious report provisional while a comment waits', () => {
    const small = periodOf(
      pageOf({
        reviews: REVIEWS.slice(0, 6).map((review, index) => ({
          ...review,
          urgentReason: index === 0 ? ('health' as const) : null,
        })),
        unassessed: pending(2),
      }),
    )
    expect(small.status).toBe('not_enough_reviews')
    const text = rowText(small)
    expect(text).toContain('1 serious report')
    expect(text).toContain(
      'Provisional: 2 comments are still being assessed, so what’s shown may change.',
    )
  })

  it('never calls a final read provisional', () => {
    // Unavailable only, nothing assessed yet (its answer says so), and a settled year.
    for (const page of [CHECK_IN_ONE_OF_TWELVE, CHECK_IN_WAITING, HAMPTON_READ]) {
      expect(rowText(page)).not.toMatch(LABEL)
    }
    expect(rowText(CHECK_IN_WAITING)).toContain('No comments assessed yet')
  })

  it('says a scope change neutrally, with a retry', () => {
    const text = rowText({
      contract: GUEST_VOICE_CONTRACT,
      status: 'failed',
      reason: 'scope_changed',
    })
    expect(text).toContain('Customer voice couldn’t be loaded.')
    expect(text).toContain(
      'These figures or your access changed while we were checking them. Everything else on this page still works.',
    )
    expect(text).toContain('Try again')
  })
})

describe('Overview’s counts-only answers', () => {
  // A low-volume year whose 12-month total could not be checked: one serious report.
  const ANNUAL_UNKNOWN = pageOf({
    ...CHECK_IN_REASON_ONLY_SCENARIO,
    annual: { status: 'unknown' },
  })

  function countsOf(page: GuestVoicePageRead) {
    const period = periodOf(page)
    if (period.status === 'ready') throw new Error('A counts-only read is expected')
    return countsAnswer(period)
  }

  it('says why, and offers Try again beside the page, wherever a read can still help', () => {
    // A start not yet checked, a facts gap, and a 12-month total that can't be checked.
    for (const page of [CHECK_IN_PREPARING, CHECK_IN_UNKNOWN_BREAKDOWN, ANNUAL_UNKNOWN]) {
      const counts = countsOf(page)
      expect(counts.offerRetry).toBe(true)
      if (counts.hint === undefined)
        throw new Error('A retryable answer gives its reason')
      const text = rowText(page)
      expect(text).toContain(counts.answer)
      expect(text).toContain(counts.hint)
      expect(text).toContain('Try again')
      expect(text).toContain('Open Customer voice')
    }
  })

  it('keeps a serious report first when the 12-month total can’t be checked', () => {
    expect(ANNUAL_UNKNOWN.status).toBe('not_enough_reviews')
    // The browser's reader accepts it: the story answers with this very page.
    expect(
      checkGuestVoicePage(ANNUAL_UNKNOWN, { propertyId: PROPERTY_ID, range: 'auto' }).ok,
    ).toBe(true)
    const text = rowText(ANNUAL_UNKNOWN)
    expect(text.indexOf('1 serious report')).toBeGreaterThan(-1)
    expect(text.indexOf('1 serious report')).toBeLessThan(
      text.indexOf(countsOf(ANNUAL_UNKNOWN).answer),
    )
  })

  it('keeps a settled answer to one sentence, with no Try again', () => {
    // Too few comments in a checked year, and comments all still waiting.
    for (const page of [CHECK_IN_REASON_ONLY, CHECK_IN_WAITING]) {
      const counts = countsOf(page)
      expect(counts.offerRetry).toBe(false)
      const text = rowText(page)
      expect(text).toContain(counts.answer)
      if (counts.hint !== undefined) expect(text).not.toContain(counts.hint)
      expect(text).not.toContain('Try again')
      expect(text).toContain('Open Customer voice')
    }
  })

  it('keeps analysis off’s action for a reader who may turn it on, and names who can otherwise', () => {
    const disabled: GuestVoicePageRead = {
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    }
    const markup = rowMarkup(disabled)
    expect(markup).toContain(`href="/properties/${PROPERTY_ID}/settings/ai"`)
    expect(rowText(disabled)).toContain('Turn on AI analysis')
    reader.canManageAi = false
    try {
      const text = rowText(disabled)
      expect(rowMarkup(disabled)).not.toContain('/settings/ai')
      expect(text).toContain('An account admin can turn it on')
      expect(text).not.toContain('Try again')
    } finally {
      reader.canManageAi = true
    }
  })
})

describe('the daily brief’s report status', () => {
  const statusOf = (page: GuestVoicePageRead) =>
    overviewReport({
      status: 'ready',
      page,
      answer: page,
      readNumber: 1,
      busy: false,
      shownRange: 'auto',
      fetching: false,
      retry: { onRetry: () => undefined, retrying: false },
      recheck: () => undefined,
    })

  it('has no report to look for when nobody left a comment', () => {
    const page = pageOf({ reviews: [] })
    expect(page).toMatchObject({ status: 'coverage_only', seriousConcerns: null })
    expect(statusOf(page)).toBe('none')
  })

  it('is still checking while every comment waits for its assessment', () => {
    expect(CHECK_IN_WAITING).toMatchObject({ seriousConcerns: null })
    expect(statusOf(CHECK_IN_WAITING)).toBe('checking')
  })

  it('never reads an unknown count of comments as no reports', () => {
    expect(statusOf(CHECK_IN_UNKNOWN_BREAKDOWN)).toBe('unavailable')
  })

  it('uses the daily check even when the longer period has unavailable or pending comments', () => {
    const page = periodOf(CHECK_IN_UNKNOWN_BREAKDOWN)
    expect(statusOf({ ...page, dailyConcern: null })).toBe('none')
    expect(statusOf({ ...page, dailyConcern: 'checking' })).toBe('checking')
    expect(statusOf({ ...periodOf(CHECK_IN_WAITING), dailyConcern: 'unavailable' })).toBe(
      'unavailable',
    )
  })
})
