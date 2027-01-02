import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'
import type {
  GuestVoiceDetailTarget,
  GuestVoicePageRead,
  GuestVoicePeriodPageRead,
} from '../contracts'
import { remainingSeriousText } from './guest-voice-check-in-words'
import { GuestVoiceBasis } from './guest-voice-basis'
import { nextAnnouncement } from './guest-voice-coverage'
import { PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_ALL_UNAVAILABLE,
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_INPUT,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_NO_SEARCH,
  CHECK_IN_ONE_OF_TWELVE,
  CHECK_IN_ONE_OF_TWELVE_SCENARIO,
  CHECK_IN_RENAMED,
  CHECK_IN_SMALL_CONCERN,
  CHECK_IN_WAITING,
  HAMPTON_READ,
  pageOf,
  QUIET_READ,
  type UnassessedRow,
} from './guest-voice-fixtures-check-in'
import {
  guestVoiceChanges,
  GuestVoiceV2Body,
  hasPeriod,
  knownTitleFor,
} from './guest-voice-v2-body'

vi.mock('#/shared/hooks/usePermissions', () => ({
  usePermissions: () => ({ can: () => true }),
}))
vi.mock('#/shared/hooks/useCapabilities', () => ({
  useCapabilities: () => ({ has: () => true }),
}))

// The journeys' own patterns (e2e/critical/workflows/guest-voice-coverage.spec.ts).
const ALL_CLEAR =
  /all clear|nothing (urgent|to worry)|no (problems|issues|concerns) (found|reported)/iu
const IN_PROGRESS = /provisional|processing|still (reading|working|analys)/iu
const CHANGE_CLAIM = /(happier|less happy|better|worse) than|[+−]\d+(\.\d+)?\s?★/u

function render(element: ReactElement) {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return renderToStaticMarkup(
    createElement(RouterContextProvider, { router, children: element }),
  )
}

function periodOf(read: GuestVoicePageRead): GuestVoicePeriodPageRead {
  if (!hasPeriod(read)) throw new Error(`No period: ${read.status}`)
  return read
}

type BodyOptions = Readonly<{ busy?: boolean; newerSearchRefusal?: boolean }>

const body = (read: GuestVoicePageRead, options: BodyOptions = {}) =>
  render(
    createElement(GuestVoiceV2Body, {
      propertyId: PROPERTY_ID,
      busy: options.busy ?? false,
      view: {
        read: periodOf(read),
        newerSearchRefusal: options.newerSearchRefusal,
        drawer: {
          target: null,
          onTargetChange: () => undefined,
          read: { status: 'pending' },
        },
      },
    }),
  )

const textOf = (markup: string) =>
  markup
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()

/** The serious-reports section's markup: from its heading to the next section's. */
function urgentPart(markup: string): string {
  const start = markup.indexOf('Anything urgent?')
  const next = [
    'What should we fix first?',
    'What changed',
    'Are customers happier lately?',
    'What are customers saying?',
  ]
    .map((title) => markup.indexOf(title, start))
    .filter((index) => index > start)
  return markup.slice(start, Math.min(...next))
}

const SEARCH_PERIOD = 'Search this period in the Inbox'

/** Where the link with exactly these words goes. */
function hrefOf(markup: string, words: string): string {
  const tag = markup.match(new RegExp(`<a\\b[^>]*>(?=${words}<)`, 'u'))?.[0]
  return tag?.match(/href="([^"]*)"/u)?.[1]?.replaceAll('&amp;', '&') ?? ''
}

/** All open, reviews only, on the days of the period. */
function expectOpenReviewsOfPeriod(href: string) {
  expect(href).toContain('queue=open')
  expect(href).toContain('sourceType=review')
  expect(href).toMatch(/since=\d{4}-\d{2}-\d{2}/u)
  expect(href).toMatch(/until=\d{4}-\d{2}-\d{2}/u)
}

const count = (markup: string, pattern: RegExp) => (markup.match(pattern) ?? []).length

describe('a ready read', () => {
  it('states its coverage first, then answers each question in order, with no quote', () => {
    const markup = body(HAMPTON_READ)
    const text = textOf(markup)
    const order = [
      '132 of 132 comments assessed',
      'Anything urgent?',
      'What should we fix first?',
      'Are customers happier lately?',
      'What are we doing well?',
      'Explore topics',
    ].map((words) => text.indexOf(words))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // The comparison sentence is kept for "How we count", off the top of the page.
    expect(text.slice(0, text.indexOf('Anything urgent?'))).not.toContain(
      'Changes compare with',
    )
    expect(text).not.toMatch(/\b0 (pending|unavailable)\b/u)
    expect(
      textOf(
        renderToStaticMarkup(
          createElement(GuestVoiceBasis, { read: HAMPTON_READ, range: 'auto' }),
        ),
      ),
    ).toContain('Changes compare with the 12 months before')
    expect(text).toMatch(/Yes — five serious reports in \w+ groups?/u)
    expect(markup).not.toContain('data-slot="guest-voice-quote"')
    expect(text).not.toContain('In short')
    expect(text.includes('What changed')).toBe(HAMPTON_READ.whatChanged.length > 0)
    expect(text).toContain('Unverified')
    expect(markup).toContain('src="/customer-voice/')
    expect(markup).toContain('loading="lazy"')
    expect(markup).toContain('alt=""')
    expect(markup).not.toContain('role="progressbar"')
    expect(markup).not.toContain('aria-busy="true"')
    // One page announcer; the coverage line is never a live region.
    expect(count(markup, /data-slot="guest-voice-announcer"/gu)).toBe(1)
    const line = markup.slice(markup.indexOf('data-slot="guest-voice-coverage"'))
    expect(line.slice(0, line.indexOf('</div>'))).not.toContain('aria-live')
  })

  it('keeps a partly assessed month final: no progress, no all-clear, no change claimed', () => {
    const text = textOf(body(CHECK_IN_ONE_OF_TWELVE))
    expect(text).toContain('1 of 12 comments assessed · 11 unavailable')
    expect(text).toContain('4 star-only ratings without comments')
    expect(text).toContain('None found in the 1 assessed comment · 11 not assessed')
    expect(text).not.toContain('Changes aren’t shown')
    expect(text).not.toMatch(IN_PROGRESS)
    expect(text).not.toMatch(ALL_CLEAR)
    expect(text).not.toMatch(CHANGE_CLAIM)
    expect(text).not.toMatch(/What changed|More often|Less often/u)
  })
})

describe('reads with counts but no patterns', () => {
  it('puts a small property’s serious report above its latest reviews, linked but never quoted', () => {
    const markup = body(CHECK_IN_SMALL_CONCERN)
    const text = textOf(markup)
    expect(CHECK_IN_SMALL_CONCERN.status).toBe('not_enough_reviews')
    expect(text.indexOf('Anything urgent?')).toBeLessThan(
      text.indexOf('What are customers saying?'),
    )
    expect(text).toContain('Yes — one serious report')
    expect(text).toContain('Not enough comments to spot patterns yet')
    expect(text).toContain('Too few comments to spot patterns:')
    expect(text).toContain('Latest reviews')
    expect(count(markup, /data-slot="guest-voice-example"/gu)).toBe(3)
    expect(text).toContain('Search this period in the Inbox')
    expectOpenReviewsOfPeriod(hrefOf(markup, SEARCH_PERIOD))
    expect(text).toContain('Invite customers to review')
    expect(markup).not.toContain('data-slot="guest-voice-quote"')
    expect(text).not.toContain('What should we fix first?')
    expect(text).not.toContain('Are customers happier lately?')
  })

  it('says what is still waiting, with no serious answer and no all-clear', () => {
    const text = textOf(body(CHECK_IN_WAITING))
    expect(text).toContain('0 of 12 comments assessed · 12 pending')
    expect(text).toContain('No comments assessed yet')
    expect(text).toContain('12 comments waiting to be assessed.')
    expect(text).toMatch(/[1-9]\d* pending/u)
    expect(text).not.toContain('Anything urgent?')
    expect(text).not.toMatch(ALL_CLEAR)
  })

  it('says comments that can never be assessed are final, with no progress words', () => {
    const markup = body(CHECK_IN_ALL_UNAVAILABLE)
    const text = textOf(markup)
    expect(text).toContain('0 of 12 comments assessed · 12 unavailable')
    expect(text).toContain('These comments can’t be assessed')
    expect(text).toMatch(/[1-9]\d* unavailable/u)
    expect(text).not.toMatch(IN_PROGRESS)
    expect(text).not.toMatch(ALL_CLEAR)
    expect(markup).not.toContain('role="progressbar"')
    expect(markup).not.toContain('aria-busy="true"')
  })

  it('says a period with no reviews is empty, under its dates', () => {
    const waiting = periodOf(CHECK_IN_WAITING)
    const empty = {
      ...waiting,
      coverage: {
        ...waiting.coverage,
        selected: {
          ...waiting.coverage.selected,
          liveReviewCount: 0,
          textReviewCount: 0,
          starOnlyCount: 0,
          breakdown: {
            status: 'known',
            analysedTextReviewCount: 0,
            pendingTextReviewCount: 0,
            unavailableTextReviewCount: 0,
          },
        },
      },
    } satisfies GuestVoicePeriodPageRead
    const text = textOf(body(empty))
    expect(text).toContain('Oct 1 to Oct 30, 2026 · No reviews')
    expect(text).toContain('No reviews in this period')
    expect(text).not.toContain('What are customers saying?')
  })
})

describe('a refresh', () => {
  it('announces nothing when the counts and findings are equal', () => {
    const before = guestVoiceChanges(HAMPTON_READ)
    const first = nextAnnouncement(null, before)
    const again = guestVoiceChanges(structuredClone(HAMPTON_READ))
    expect(again.map((part) => part.key)).toEqual(before.map((part) => part.key))
    expect(nextAnnouncement(first, again)).toBe(first)
  })

  it('announces a changed group with equal totals once, without the unchanged counts', () => {
    const first = nextAnnouncement(null, guestVoiceChanges(HAMPTON_READ))
    const { seriousConcerns } = HAMPTON_READ
    const retitled = {
      ...HAMPTON_READ,
      seriousConcerns: {
        ...seriousConcerns,
        items: seriousConcerns.items.map((item, index) =>
          index === 0 ? { ...item, title: `${item.title}, again` } : item,
        ),
      },
    }
    const changed = nextAnnouncement(first, guestVoiceChanges(retitled))
    expect(changed).toMatchObject({
      sequence: 1,
      text: 'Customer voice updated. The serious report groups changed.',
    })
    expect(nextAnnouncement(changed, guestVoiceChanges(retitled))).toBe(changed)
  })

  it('announces a renamed finding without reading the equal coverage again', () => {
    const first = nextAnnouncement(null, guestVoiceChanges(HAMPTON_READ))
    const renamed = guestVoiceChanges(CHECK_IN_RENAMED)
    expect(renamed[0]?.key).toBe(first.keys[0])
    const { text } = nextAnnouncement(first, renamed)
    expect(text).toContain('The findings changed.')
    expect(text).not.toContain('comments assessed')
  })
})

describe('what a closed disclosure leaves visible', () => {
  it('keeps every serious total outside the reveal and draws ten groups until it opens', () => {
    const markup = body(CHECK_IN_ELEVEN_GROUPS)
    const text = textOf(markup)
    const { seriousConcerns } = CHECK_IN_ELEVEN_GROUPS
    expect(text).toContain('Yes — 12 serious reports in 11 groups')
    const label = `Show ${remainingSeriousText({
      groupCount: seriousConcerns.remainingGroupCount,
      reviewCount: seriousConcerns.remainingReviewCount,
    })}`
    expect(label).toMatch(/^Show (1|one) more/iu)
    expect(text).toContain(label)
    // A phone shows three groups and keeps the other eight one tap away.
    expect(text).toContain('Show 8 more groups')
    const urgent = urgentPart(markup)
    expect(count(urgent, /<li\b/gu)).toBe(10)
    expect(urgent).toContain('aria-expanded="false"')
    // The coverage line comes before every disclosure on the page.
    expect(markup.indexOf('data-slot="guest-voice-coverage"')).toBeLessThan(
      markup.indexOf('aria-expanded="false"'),
    )
  })

  it('numbers the first ten within every group, so the reveal counts on from eleven', () => {
    const urgent = urgentPart(body(CHECK_IN_ELEVEN_GROUPS))
    const rows = [...urgent.matchAll(/<li\b[^>]*>/gu)].map(([tag]) =>
      [/aria-posinset="(\d+)"/u, /aria-setsize="(\d+)"/u].map(
        (name) => name.exec(tag)?.[1],
      ),
    )
    expect(rows).toEqual(
      Array.from({ length: 10 }, (_, index) => [String(index + 1), '11']),
    )
  })
})

describe('links and titles', () => {
  it('immediately hides recent item links and metadata after a detail refuses Inbox access', () => {
    const markup = body(CHECK_IN_SMALL_CONCERN, { newerSearchRefusal: true })
    const text = textOf(markup)
    expect(text).toContain('Yes — one serious report')
    expect(text).toContain('Not enough comments to spot patterns yet')
    expect(text).not.toContain('Latest reviews')
    expect(text).not.toContain('in the Inbox')
    expect(markup).not.toContain('data-slot="guest-voice-example"')
    if (!('latestReviews' in CHECK_IN_SMALL_CONCERN)) throw new Error('Missing examples')
    expect(CHECK_IN_SMALL_CONCERN.latestReviews).toHaveLength(3)
    for (const review of CHECK_IN_SMALL_CONCERN.latestReviews) {
      expect(markup).not.toContain(review.inboxItemId)
    }
  })

  it('searches the open reviews of the period wherever it offers that search', () => {
    const markup = body({
      ...HAMPTON_READ,
      remainingCounts: { ...HAMPTON_READ.remainingCounts, guestsLove: 2 },
      staffPraise: { reviewCount: 2, inboxHref: '/inbox' },
    })
    const searches = markup
      .split('<a ')
      .filter((link) => link.includes('>Search this period in the Inbox<'))
    expect(searches.length).toBeGreaterThanOrEqual(2)
    for (const link of searches)
      expectOpenReviewsOfPeriod(hrefOf(`<a ${link}`, SEARCH_PERIOD))
  })

  it('ends the staff praise sentence before its search link, beside a quiet button', () => {
    const markup = body({
      ...HAMPTON_READ,
      staffPraise: { reviewCount: 2, inboxHref: '/inbox' },
    })
    expect(textOf(markup)).toContain(
      '2 reviews praise a team member by name. Search this period in the Inbox',
    )
    const copy = markup
      .split('<button')
      .find((part) => part.includes('Copy team summary'))
    expect(copy).toContain('data-variant="outline"')
  })

  it('drops every search when the reader may not search, or a newer detail refused it', () => {
    const markupWithSearch = body(HAMPTON_READ)
    expect(textOf(markupWithSearch)).toContain(
      'Search urgent reviews of this period in the Inbox',
    )
    const urgent = hrefOf(
      markupWithSearch,
      'Search urgent reviews of this period in the Inbox',
    )
    expectOpenReviewsOfPeriod(urgent)
    expect(urgent).toContain('attention=urgent')
    for (const markup of [
      body(CHECK_IN_NO_SEARCH),
      body(HAMPTON_READ, { newerSearchRefusal: true }),
    ]) {
      expect(textOf(markup)).not.toMatch(/Search [^.]* in the Inbox/u)
      expect(markup).not.toContain('since=')
    }
  })

  it('shows a detail heading only from the current read, never a remembered one', () => {
    const [concern] = HAMPTON_READ.seriousConcerns.items
    const [fix] = HAMPTON_READ.fixFirst
    const [love] = HAMPTON_READ.guestsLove
    if (!concern || !fix || !love) throw new Error('Hampton names every kind of claim')
    const concernTarget: GuestVoiceDetailTarget = {
      kind: 'concern',
      issueId: concern.issueId,
      reason: concern.urgentReason,
    }
    expect(knownTitleFor(HAMPTON_READ, concernTarget)).toBe(concern.title)
    expect(
      knownTitleFor(HAMPTON_READ, {
        kind: 'issue',
        issueId: fix.issueId,
        sense: 'complaint',
      }),
    ).toBe(fix.title.text)
    expect(
      knownTitleFor(HAMPTON_READ, {
        kind: 'issue',
        issueId: love.issueId,
        sense: 'praise',
      }),
    ).toBe(love.title.text)
    // The quiet read has no serious report: the old group's title is not carried over.
    expect(knownTitleFor(QUIET_READ, concernTarget)).toBeUndefined()
    expect(
      knownTitleFor(periodOf(CHECK_IN_WAITING), {
        kind: 'issue',
        issueId: fix.issueId,
        sense: 'complaint',
      }),
    ).toBeUndefined()
    expect(knownTitleFor(HAMPTON_READ, null)).toBeUndefined()
  })
})

describe('a band with nothing to show beside its answer', () => {
  /** The opening tag of the card that asks about urgent reports. */
  const urgentCard = (markup: string) => {
    const title = markup.indexOf('Anything urgent?')
    return markup.slice(markup.lastIndexOf('<section', title)).split('>')[0]
  }

  it('uses the whole width, and keeps two columns beside reports', () => {
    const quiet = body(QUIET_READ)
    expect(urgentCard(quiet)).not.toContain('grid-template-columns')
    expect(urgentCard(quiet)).not.toContain('@3xl:grid')
    expect(urgentCard(body(HAMPTON_READ))).toContain('grid-template-columns')
    expect(urgentCard(body(HAMPTON_READ))).toContain('@3xl:grid')
  })
})

describe('while another range is read', () => {
  it('keeps the shown figures, names their dates and holds every row still', () => {
    const markup = body(HAMPTON_READ, { busy: true })
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('inert=""')
    expect(textOf(markup)).toContain('Updating this period. Figures shown cover')
    expect(urgentPart(markup)).toContain('disabled=""')
    const settled = body(HAMPTON_READ)
    expect(settled).not.toContain('inert=""')
    expect(textOf(settled)).not.toContain('Updating this period.')
    expect(urgentPart(settled)).not.toContain('disabled=""')
  })
})

describe('provisional findings', () => {
  const PROVISIONAL_LINE =
    'Provisional: 12 comments are still being assessed, so what’s shown may change.'
  const PENDING_SERIOUS =
    'Provisional: some comments are still being assessed, so more may appear.'
  const SECTION_LABEL = /Provisional while assessments are in progress\./gu

  it('labels every finding while comments wait: the line, serious reports, fixes, praise and parts', () => {
    const text = textOf(body(CHECK_IN_PROVISIONAL))
    expect(text).toContain('132 of 144 comments assessed · 12 pending')
    expect(text).toContain(PROVISIONAL_LINE)
    expect(text).toMatch(/Yes — five serious reports/u)
    expect(text).toContain(PENDING_SERIOUS)
    // What should we fix first, What are we doing well, and Explore topics.
    expect(count(text, SECTION_LABEL)).toBe(3)
    expect(text).not.toMatch(ALL_CLEAR)
  })

  it('keeps a quiet zero provisional, never an all-clear, while comments wait', () => {
    const pending: readonly UnassessedRow[] = Array.from({ length: 3 }, (_, index) => ({
      number: 950 + index,
      localDate: '2026-09-15',
      rating: 4,
      kind: 'pending',
    }))
    const quiet = pageOf({
      reviews: CHECK_IN_INPUT.build.current.map((review) => ({
        ...review,
        urgentReason: null,
      })),
      unassessed: pending,
    })
    const text = textOf(body(quiet))
    expect(text).toContain('None found in the 132 assessed comments · 3 not assessed')
    expect(text).toContain(PENDING_SERIOUS)
    expect(text).toContain(
      'Provisional: 3 comments are still being assessed, so what’s shown may change.',
    )
    expect(text).not.toMatch(ALL_CLEAR)
  })

  it('drops every provisional label once the work settles', () => {
    const text = textOf(body(HAMPTON_READ))
    expect(text).toContain('132 of 132 comments assessed')
    expect(text).not.toMatch(/provisional/iu)
  })

  it('never calls comments that can never be assessed provisional', () => {
    for (const read of [CHECK_IN_ONE_OF_TWELVE, CHECK_IN_ALL_UNAVAILABLE]) {
      expect(textOf(body(read))).not.toMatch(/provisional/iu)
    }
    // Its one assessed comment reports a safety concern: final, but maybe not every one.
    const reported = pageOf({
      ...CHECK_IN_ONE_OF_TWELVE_SCENARIO,
      reviews: CHECK_IN_ONE_OF_TWELVE_SCENARIO.reviews.map((review) => ({
        ...review,
        urgentReason: 'safety' as const,
      })),
    })
    const text = textOf(body(reported))
    expect(text).toContain('Yes — one serious report')
    expect(text).toContain(
      'Not every comment could be assessed, so this may not be every serious report.',
    )
    expect(text).toContain('1 of 12 comments assessed · 11 unavailable')
    expect(text).not.toMatch(IN_PROGRESS)
  })
})
