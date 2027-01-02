// The property dashboard died on one bad date.
//
// `AwaitingReply.reviewedAt` is typed `Date`, which says nothing about what
// arrives at runtime: a null or unparsable provider timestamp deserializes
// across the server-function boundary as an Invalid Date, and
// `Intl.DateTimeFormat#format` throws RangeError on one. That threw during
// render, so the whole /properties/$id page went down instead of a single row
// losing its timestamp — the e2e error gate caught it as
// "RangeError: Invalid time value".
//
// These assert BOTH directions. A guard that swallowed every date would pass
// the degradation cases and silently delete the feature, so the valid-date
// case is what keeps the fix honest.
//
// The guard is exercised here as the pure function it is;
// `property-overview.stories.tsx` renders a row with an unparsable date under a
// real router to prove the render path, and where each row's link goes.

import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AwaitingReply } from '#/contexts/reporting/public-api'
import { inboxItemId } from '#/shared/domain/ids'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => createElement('a', null, children),
}))

const { formatReviewedAt, WaitingReviewRow } =
  await import('./property-dashboard-review-row')

describe('WaitingReviewRow review date', () => {
  it('formats a real instant', () => {
    expect(formatReviewedAt(new Date('2026-03-14T00:00:00.000Z'), 'UTC')).toBe(
      'Mar 14, 2026',
    )
  })

  it('is the day on the property’s clock, not the UTC day', () => {
    // 19:30 on New Year’s Eve in Los Angeles; half past midnight, a day on, in Sofia.
    const evening = new Date('2027-01-01T03:30:00.000Z')
    expect(formatReviewedAt(evening, 'America/Los_Angeles')).toBe('Dec 31, 2026')
    const night = new Date('2026-12-31T22:30:00.000Z')
    expect(formatReviewedAt(night, 'Europe/Sofia')).toBe('Jan 1, 2027')
  })

  it('returns nothing rather than throwing on an unparsable timestamp', () => {
    expect(() => formatReviewedAt(new Date('not-a-date'), 'UTC')).not.toThrow()
    expect(formatReviewedAt(new Date('not-a-date'), 'UTC')).toBeNull()
  })

  it('returns nothing rather than printing a broken value', () => {
    // Null, not the string "Invalid Date": the row omits the element entirely.
    expect(formatReviewedAt(new Date(Number.NaN), 'UTC')).toBeNull()
  })
})

describe('WaitingReviewRow', () => {
  const html = (review: Partial<AwaitingReply>) =>
    renderToStaticMarkup(
      createElement(WaitingReviewRow, {
        timeZone: 'America/Los_Angeles',
        propertyId: '0b9d7c1a-3e5f-4b2a-8c6d-1e2f3a4b5c6d',
        review: {
          inboxItemId: inboxItemId('7f1c2c9e-6c7b-4a0e-9d0e-2f6a3b1c4d5e'),
          rating: 3,
          reviewerName: 'Jane Doe',
          snippet: 'The room was not ready.',
          contentAvailability: 'text',
          reviewedAt: new Date('2027-01-01T03:30:00.000Z'),
          ...review,
        },
      }),
    )
  /** What the row says, in order; the star glyphs themselves say nothing. */
  const said = (review: Partial<AwaitingReply>) =>
    html(review)
      .split(/<[^>]+>/u)
      .filter((words) => words !== '')

  it('says the stars, the name, the words and the date, and no reply status', () => {
    expect(said({})).toEqual([
      '3 stars',
      'Jane Doe',
      'The room was not ready.',
      'Dec 31, 2026',
    ])
  })

  it('says one star in the singular', () => {
    expect(said({ rating: 1 })[0]).toBe('1 star')
  })

  it('draws no stars for a review whose rating is not stored', () => {
    expect(html({})).toContain('data-slot="star-rating"')
    expect(html({ rating: null })).not.toContain('data-slot="star-rating"')
    expect(said({ rating: null })[0]).toBe('Jane Doe')
  })

  it('calls a guest without a name Anonymous', () => {
    expect(said({ reviewerName: null })[1]).toBe('Anonymous')
  })

  it.each([
    ['rating_only', 'Stars only, no written review'],
    ['unavailable', 'Review text is not available'],
  ] as const)('says why there is no text: %s', (contentAvailability, sentence) => {
    expect(said({ snippet: null, contentAvailability })[2]).toBe(sentence)
  })

  it('leaves the date out when it is not a real instant', () => {
    expect(said({ reviewedAt: new Date('not-a-date') })).toEqual([
      '3 stars',
      'Jane Doe',
      'The room was not ready.',
    ])
  })
})
