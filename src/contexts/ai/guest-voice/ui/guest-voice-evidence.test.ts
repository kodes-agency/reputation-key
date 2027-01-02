import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { GuestVoiceProvider } from './guest-voice-context'
import {
  GuestVoiceEvidence,
  GuestVoiceExampleList,
  type GuestVoiceEvidenceView,
  type GuestVoiceExampleRow,
} from './guest-voice-evidence'

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111'
const ITEM = (n: number) => `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`

function render(children: ReactNode): string {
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
          inboxSearchPermitted: true,
          window: '365d',
          startLocalDate: '2025-10-02',
          endLocalDate: '2026-10-01',
        },
        children,
      }),
    }),
  )
}
const evidence = (view: GuestVoiceEvidenceView) =>
  render(createElement(GuestVoiceEvidence, { evidence: view }))

/** Sentences of a made-up review, long enough that the former excerpt cut it. */
const FILLER = 'The lobby was quiet and the porter carried our bags up without a fuss.'
const CITED = "The air conditioning didn't work for two nights."
const LONG = [FILLER, FILLER, FILLER, CITED, FILLER, FILLER, FILLER].join(' ')
const NAMED = 'Ask for Marta at the desk, she sorted the broken shower.'

/**
 * The former quotation cases, as an older server (or a warm cache) could still deliver
 * them: words and sentence ranges riding along on each example. Built as variables so the
 * extra fields reach the component the way a stale payload would.
 */
const LEGACY_CASES = [
  {
    name: 'short review, one cited sentence',
    text: "The room was lovely. The air conditioning didn't work. Nobody came.",
    sentenceRanges: [{ start: 21, end: 54 }],
  },
  {
    name: 'long review cut around the cited sentence',
    text: LONG,
    sentenceRanges: [{ start: LONG.indexOf(CITED), end: LONG.indexOf(CITED) + 49 }],
  },
  {
    name: 'overlapping and touching ranges',
    text: 'abcdefghij klmnop qrstuv',
    sentenceRanges: [
      { start: 5, end: 8 },
      { start: 2, end: 5 },
      { start: 7, end: 9 },
    ],
  },
  {
    name: 'invalid ranges: past the end, empty, reversed',
    text: 'Short review.',
    sentenceRanges: [
      { start: 6, end: 400 },
      { start: 3, end: 3 },
      { start: 9, end: 2 },
    ],
  },
  { name: 'a review that names a person', text: NAMED, sentenceRanges: [] },
] as const

function legacyExample(n: number, text: string, ranges: unknown): GuestVoiceExampleRow {
  const stale = {
    inboxItemId: ITEM(n),
    localDate: '2026-09-18',
    rating: 2 as const,
    reviewedAt: '2026-09-18',
    text,
    sentenceRanges: ranges,
    quote: { text, sentenceRanges: ranges },
  }
  return stale
}

function wordsOf(text: string): string[] {
  return text.split(/\W+/u).filter((word) => word.length >= 4)
}

describe('Guest voice examples', () => {
  it('opens each permitted example in the Inbox with its day and an accessible rating', () => {
    const markup = evidence({
      access: 'permitted',
      examples: [
        { inboxItemId: ITEM(1), localDate: '2026-09-18', rating: 2 },
        { inboxItemId: ITEM(2), localDate: '2026-08-03', rating: 5 },
      ],
    })
    expect(markup).toContain('Example reviews')
    expect(markup).toContain(`itemId=${ITEM(1)}`)
    expect(markup).toContain(`itemId=${ITEM(2)}`)
    expect(markup).toContain(`propertyId=${PROPERTY_ID}`)
    expect(markup).toContain('2 stars')
    expect(markup).toContain('5 stars')
    expect(markup).toContain('aria-label="Open the 2-star review from')
    expect(markup.match(/Open in the Inbox/gu)?.length).toBe(2)
    expect(markup).not.toContain('In customers’ own words')
    expect(markup).not.toContain('underlined')
  })

  it('shows at most three examples', () => {
    const markup = evidence({
      access: 'permitted',
      examples: [1, 2, 3, 4].map((n) => ({
        inboxItemId: ITEM(n),
        localDate: '2026-09-18',
        rating: 3 as const,
      })),
    })
    expect(markup.match(/data-slot="guest-voice-example"/gu)?.length).toBe(3)
    expect(markup).not.toContain(ITEM(4))
  })

  it.each(LEGACY_CASES)(
    'drops planted quote words and highlights: $name',
    ({ text, sentenceRanges }) => {
      const markup = evidence({
        access: 'permitted',
        examples: [legacyExample(7, text, sentenceRanges)],
      })
      const clean = evidence({
        access: 'permitted',
        examples: [{ inboxItemId: ITEM(7), localDate: '2026-09-18', rating: 2 }],
      })
      // Byte for byte what a clean example renders: no word of the review gets through.
      expect(markup).toBe(clean)
      for (const word of wordsOf(text).filter((w) => !clean.includes(w)))
        expect(markup).not.toContain(word)
      expect(markup).not.toContain('<mark')
      expect(markup).not.toContain('<blockquote')
      expect(markup).not.toContain('…')
      // The link, its day and its stars survive the withheld words.
      expect(markup).toContain(`itemId=${ITEM(7)}`)
      expect(markup).toContain('2 stars')
      expect(markup).toContain('2026')
    },
  )

  it('says plainly that there is nothing to open when the checked sample has none', () => {
    const markup = evidence({ access: 'permitted', examples: [] })
    expect(markup).toContain('No examples to show.')
    expect(markup).not.toContain('/inbox')
  })

  it('does not point a reader without Inbox access at the Inbox', () => {
    const markup = evidence({ access: 'refused' })
    expect(markup).toContain('Examples aren’t available with your access.')
    expect(markup).not.toContain('/inbox')
    expect(markup).not.toContain('Inbox')
    expect(markup).not.toContain('itemId')
  })

  it('renders recent rows through the same link and never their text', () => {
    const recent = {
      inboxItemId: ITEM(9),
      reviewedAt: '2026-09-30',
      rating: 4 as const,
      text: NAMED,
    }
    const markup = render(
      createElement(GuestVoiceExampleList, {
        examples: [
          {
            inboxItemId: recent.inboxItemId,
            localDate: recent.reviewedAt,
            rating: recent.rating,
          },
        ],
      }),
    )
    expect(markup).toContain(`itemId=${ITEM(9)}`)
    expect(markup).toContain('4 stars')
    expect(markup).toContain('data-slot="guest-voice-example"')
    for (const word of wordsOf(NAMED)) expect(markup).not.toContain(word)
    expect(markup).not.toContain('Marta')
  })
})
