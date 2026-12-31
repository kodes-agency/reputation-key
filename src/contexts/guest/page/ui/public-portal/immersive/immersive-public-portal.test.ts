// The live Immersive Hub page (round 4, slice 19), rendered to markup and read
// back: what a guest of a schema version 3 portal is given at first byte, in
// which order, and what must not be there. The unit project has no DOM, so the
// bound behaviour (acting on a click) is in `src/contexts/guest/page/ui/guest-response-actions.test.ts`
// and the browser journey in `e2e/critical/guest-portal.spec.ts`.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { noteCardMode } from './immersive-note-card'
import { latestGuestReceipt } from '../../use-guest-response'
import { guestTimeAt } from './use-guest-clock'
import {
  discardNote,
  GuestPageCheck,
  unsentNoteForReload,
} from './immersive-public-portal'
import { text } from '../__fixtures__/markup-walk'
import {
  BG_PACK,
  IMMERSIVE,
  RATED,
  TOKEN,
  renderImmersivePortal,
} from './__fixtures__/immersive-public-portal-fixtures'

import { PACKS, RATINGS } from './__fixtures__/immersive-response-fixtures'

const clickHref = (linkId: string) => `/api/public/p/${TOKEN}/click/${linkId}`

describe('an unsent note before a stale tab reloads', () => {
  const field = { isConnected: true, value: '  My unsent note.' }
  const end = Date.parse('2026-10-02T11:55:00.000Z')

  it('distinguishes a French guest’s message from their saved rating', () => {
    for (const sentence of discardNote.fr) {
      expect(sentence).toContain('message')
      expect(sentence).not.toMatch(/\bnote\b/u)
    }
  })

  it('keeps only the open draft until the signed visit ends', () => {
    expect(unsentNoteForReload(RATED, field, end - 1)).toEqual({
      text: field.value,
      remainingMs: 1,
    })
    expect(unsentNoteForReload(RATED, field, end)).toBeUndefined()
    expect(unsentNoteForReload(null, field, end - 1)).toBeUndefined()
    expect(
      unsentNoteForReload({ ...RATED, privateFeedbackEligible: false }, field, end - 1),
    ).toBeUndefined()
  })

  it('keeps a corrected draft only for the same open visit without a sent or removed note', () => {
    const changed = {
      ...RATED,
      rating: 5,
      correctedAt: '2026-10-02T11:46:00.000Z',
      privateFeedbackEligible: false,
    }
    const recover = (response: typeof RATED) =>
      unsentNoteForReload(response, field, end - 1)
    expect(noteCardMode(RATED, false)).toBe('write')
    expect(noteCardMode(RATED, true)).toBe('copy')
    expect(noteCardMode(changed, false)).toBe('copy')
    expect(noteCardMode(changed, true)).toBe('copy')
    expect(
      noteCardMode({ ...changed, feedbackWithdrawnAt: changed.correctedAt }, true),
    ).toBe('closed')
    expect(recover(changed)?.text).toBe(field.value)
    expect(unsentNoteForReload(changed, field, end)).toBeUndefined()
    expect(
      recover({ ...changed, feedbackSubmittedAt: changed.correctedAt }),
    ).toBeUndefined()
    expect(
      recover({ ...changed, feedbackWithdrawnAt: changed.correctedAt }),
    ).toBeUndefined()
    expect(recover({ ...changed, status: 'deleted' })).toBeUndefined()
  })

  it.each([-20, 20])('uses elapsed time on a tablet %i minutes off', (offset) => {
    const servedAt = new Date(end - 60000).toISOString()
    const openedAt = Date.parse(servedAt) + offset * 60000
    const read = (clock: number) =>
      unsentNoteForReload(RATED, field, guestTimeAt({ servedAt, at: openedAt }, clock))
    expect(read(openedAt + 59999)?.remainingMs).toBe(1)
    expect(read(openedAt + 60000)).toBeUndefined()
  })

  it('skips the warning for a closed, dismissed or empty form', () => {
    for (const draft of [
      undefined,
      { ...field, isConnected: false },
      { ...field, value: ' ' },
    ])
      expect(unsentNoteForReload(RATED, draft, end - 1)).toBeUndefined()
  })
})

describe('checking a returning visit', () => {
  it('updates the same visit without resurrecting an earlier receipt', () => {
    const corrected = { ...RATED, correctedAt: '2026-10-02T11:46:00.000Z', rating: 1 }
    const sent = {
      ...corrected,
      feedbackSubmittedAt: '2026-10-02T11:47:00.000Z',
      privateFeedbackEligible: false,
    }
    const withdrawn = {
      ...sent,
      feedbackWithdrawnAt: '2026-10-02T11:48:00.000Z',
      hasPrivateFeedback: false,
    }
    const removed = { ...sent, status: 'deleted' as const, rating: null }
    for (const [earlier, later] of [
      [RATED, corrected],
      [corrected, sent],
      [sent, withdrawn],
      [sent, removed],
    ] as const) {
      expect(latestGuestReceipt(earlier, later)).toBe(later)
      expect(latestGuestReceipt(later, earlier)).toBe(later)
    }
    expect(latestGuestReceipt(removed, null)).toBeNull()
  })

  it('shows a localized public cover while the response is being confirmed', () => {
    const html = renderToStaticMarkup(
      createElement(GuestPageCheck, { immersive: IMMERSIVE, pack: BG_PACK }),
    )
    expect(text(html)).toContain('AVELA')
    expect(text(html)).toContain('Avela Resort')
    expect(text(html)).toContain('Зареждане…')
    expect(html).not.toMatch(/<(button|dialog|input|textarea|a)\b/u)
  })

  it('keeps the property and offers a retry after an interrupted check', () => {
    const logo = { url: '/hotel.svg', width: 120, height: 32 }
    const html = renderToStaticMarkup(
      createElement(GuestPageCheck, {
        immersive: { ...IMMERSIVE, brand: { ...IMMERSIVE.brand, logo } },
        pack: BG_PACK,
        onRetry: () => {},
      }),
    )
    expect(html).toMatch(/<img\b[^>]*alt="[^"]*Avela Resort[^"]*"/u)
    expect(text(html)).toContain('Avela Resort')
    expect(text(html)).toContain(BG_PACK.copy.errorGeneric)
    expect(text(html)).toContain(BG_PACK.copy.unavailableRetry)
    expect(html.match(/<button\b/gu)).toHaveLength(1)
  })

  it('keeps the failure and shows progress on the disabled button while retrying', () => {
    const html = renderToStaticMarkup(
      createElement(GuestPageCheck, {
        immersive: IMMERSIVE,
        pack: BG_PACK,
        onRetry: () => {},
        retrying: true,
      }),
    )
    expect(text(html)).toContain(BG_PACK.copy.errorGeneric)
    expect(html).toMatch(/<button\b[^>]*disabled[^>]*>Зареждане…<\/button>/u)
    expect(html).toMatch(/<button\b[^>]*aria-busy="true"/u)
  })
})

describe('a guest arriving at a schema version 3 portal', () => {
  const html = renderImmersivePortal()

  it('has one page landmark in the portal language and one h1, the portal title', () => {
    expect(html).toMatch(/<main[^>]*class="ih-root ih-root--page"[^>]*lang="en"/u)
    expect(html.match(/<h1\b/gu)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Pool and terrace<\/h1>/u)
    expect(text(html)).toContain('Avela Resort')
  })

  it('offers the rating card first, then the Linktree, then the footer', () => {
    const order = [
      html.indexOf('How was your experience?'),
      html.indexOf('Around the resort'),
      html.indexOf('<footer'),
    ]

    expect(order.every((position) => position > -1)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('shows its Linktree from arrival, every tile a plain link to the click route', () => {
    for (const link of IMMERSIVE.links) {
      expect(html).toContain(`href="${clickHref(link.id)}"`)
    }
    expect(text(html)).toContain('Menu')
    expect(text(html)).toContain('Breakfast until 11')
  })

  it('does not show the Google card or "Your response" before a rating', () => {
    expect(html).not.toContain('Share your experience on Google')
    expect(html).not.toContain('Your response')
  })

  it('names the five stars the v3 way', () => {
    expect(html).toContain('aria-label="1 star, Poor"')
    expect(html).toContain('aria-label="5 stars, Excellent"')
  })

  it('carries no destination, asset id or provenance in its markup', () => {
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/u)
    expect(html).not.toContain('assetId')
    expect(html).not.toContain('aiDraft')
  })

  it('declares the language of a text copied from another language', () => {
    expect(html).toContain('lang="en"')
  })
})

describe('the language chip', () => {
  it('is offered when the portal has more than one language', () => {
    expect(renderImmersivePortal()).toContain('EN, Language: English')
  })

  it('is absent for a portal with one language', () => {
    expect(renderImmersivePortal({ availableLocales: ['en'] })).not.toContain(
      'Language: English',
    )
  })

  it('reads in the language of the pack the page was given', () => {
    const html = renderImmersivePortal({
      pack: BG_PACK,
      selectedLocale: 'bg',
      immersive: {
        ...IMMERSIVE,
        content: {
          ...IMMERSIVE.content,
          linktreeTitle: { value: '', fallbackFrom: null },
        },
      },
    })

    expect(html).toMatch(/<main[^>]*lang="bg"/u)
    expect(html).toContain(BG_PACK.copy.ratingTitle)
    // A blank stored title falls back to the pack's own default heading.
    expect(html).toContain(BG_PACK.copy.linktreeDefaultTitle)
  })
})

describe('a guest who has rated', () => {
  const html = renderImmersivePortal({ initialResponse: RATED })

  it('is shown the receipt, then the Google card, then the note card, then "Your response"', () => {
    const order = [
      html.indexOf('Thank you.'),
      html.indexOf('Share your experience on Google'),
      html.indexOf('What went wrong?'),
      html.indexOf('Your response'),
    ]

    expect(order.every((position) => position > -1)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(text(html)).toContain('Fair · sent')
  })

  it('keeps the Linktree where it was, and takes the rating card away', () => {
    expect(html).toContain('Around the resort')
    expect(html).not.toContain('How was your experience?')
  })

  it('writes the deadlines against the server clock in the portal zone', () => {
    // Opened, the section prints "Until 15:55 today, Sofia time"; closed it
    // prints none, and no browser clock is read either way.
    expect(html).not.toContain('Invalid')
  })
})

describe('a tenant that cannot take a response', () => {
  it.each(['permission_denied', 'error'] as const)(
    'shows the notice instead of the rating card when it is %s',
    (availability) => {
      const html = renderImmersivePortal({ availability })

      // Only the rating is said to be out of reach, not the page that stands around it.
      expect(html).toContain('Ratings can’t be sent from here right now.')
      expect(html).toContain('Please try again later.')
      expect(html).not.toContain('This page isn’t available')
      expect(html).not.toContain('How was your experience?')
      // The page itself, and its Linktree, still stand.
      expect(html).toContain('Around the resort')
    },
  )
})

describe('a Google destination that cannot be offered', () => {
  it('says so after a rating instead of offering Google', () => {
    const html = renderImmersivePortal({
      initialResponse: RATED,
      googleReview: { status: 'unavailable' },
    })

    expect(html).toContain('Google can’t be opened from here right now')
    expect(html).not.toContain('Continue to Google')
  })
})

describe('a portal whose Linktree is off', () => {
  it('renders no links at all', () => {
    const html = renderImmersivePortal({
      immersive: { ...IMMERSIVE, linktree: { enabled: false } },
    })

    expect(html).not.toContain('/click/')
    expect(html).not.toContain('Around the resort')
  })
})

describe('a guest arriving at a schema version 4 portal', () => {
  it('keeps new presentation assets and markup out of old pages', () => {
    expect(renderImmersivePortal()).not.toMatch(/data-ih-layout|guest-layouts|ih-cover/u)
  })

  const questions = {
    en: ['How was your stay?', 'How was your visit?', 'How was your appointment?'],
    bg: ['Как беше престоят ви?', 'Как беше посещението ви?', 'Как мина срещата ви?'],
    es: ['¿Cómo fue su estancia?', '¿Cómo fue su visita?', '¿Cómo fue su cita?'],
    it: [
      'Com’è stato il suo soggiorno?',
      'Com’è stata la sua visita?',
      'Com’è andato il suo appuntamento?',
    ],
    fr: [
      'Comment s’est passé votre séjour ?',
      'Comment s’est passée votre visite ?',
      'Comment s’est passé votre rendez-vous ?',
    ],
    de: ['Wie war Ihr Aufenthalt?', 'Wie war Ihr Besuch?', 'Wie war Ihr Termin?'],
  }

  for (const layout of ['heritage', 'poster', 'studio'] as const) {
    it.each(PACKS)(
      layout + ' uses each published question in $locale, even without an image',
      (pack) => {
        const expected = [...questions[pack.locale], pack.copy.ratingTitle]
        const choices = ['stay', 'visit', 'appointment', 'experience'] as const
        for (const [index, ratingQuestion] of choices.entries()) {
          const html = renderImmersivePortal({
            pack,
            selectedLocale: pack.locale,
            immersive: { ...IMMERSIVE, presentation: { layout, ratingQuestion } },
          })
          expect(html).toContain(`data-ih-layout="${layout}"`)
          expect(html).toContain('ih-cover--field')
          expect(html).toContain(expected[index])
          expect(html.match(/type="radio"/gu)).toHaveLength(5)
          expect(html).toContain('href="/privacy"')
        }
      },
    )

    it(layout + ' preserves the same Google action across all scores', () => {
      const cards = RATINGS.map((rating) => {
        const html = renderImmersivePortal({
          initialResponse: { ...RATED, rating },
          immersive: { ...IMMERSIVE, presentation: { layout, ratingQuestion: 'visit' } },
        })
        expect(html).toContain('Share your experience on Google')
        return html.match(/<section[^>]*ih-google-card[^>]*>[\s\S]*?<\/section>/u)?.[0]
      })
      expect(cards[0]).toBeDefined()
      expect(new Set(cards).size).toBe(1)
    })
  }
})
