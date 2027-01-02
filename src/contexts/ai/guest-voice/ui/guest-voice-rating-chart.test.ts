import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GuestVoiceRatingChart } from './guest-voice-rating-chart'
import { GuestVoiceMonthAxis } from './guest-voice-month-axis'
import { GuestVoiceRatingComparison } from './guest-voice-rating-comparison'
import { HAMPTON_READ } from './guest-voice-fixtures-check-in'
describe('honest chart scales and unavailable averages', () => {
  it('distinguishes the two Decembers at the edges of a year of comments', () => {
    const months = [
      { month: '2025-12' },
      ...Array.from({ length: 12 }, (_, index) => ({
        month: `2026-${String(index + 1).padStart(2, '0')}`,
      })),
    ]
    const text = renderToStaticMarkup(
      createElement(GuestVoiceMonthAxis, { months, gap: 'regular' }),
    ).replace(/<[^>]+>/gu, '')
    expect(text).toBe('Dec2025JanFebMarAprMayJunJulAugSepOctNovDec2026')
  })
  it('keeps a gap null and the last partial month explicitly dated and counted', () => {
    const markup = renderToStaticMarkup(
      createElement(GuestVoiceRatingChart, { months: HAMPTON_READ.ratingTrend.months }),
    )
    expect(markup).toContain('Oct: 1 review with a comment · through Oct 1')
    expect(markup).toContain('Monthly comment ratings')
    expect(markup).toContain('Not available')
    expect(markup).toContain('tabindex="0"')
    expect(markup).not.toContain('role="slider"')
  })
  it('names the ink of the months before the recent ones', () => {
    const markup = renderToStaticMarkup(
      createElement(GuestVoiceRatingChart, {
        months: HAMPTON_READ.ratingTrend.months,
        recentStart: '2026-07-01',
      }),
    )
    expect(markup).toContain('earlier months in gray')
  })
  it('shows a one-star month as a bar and counts only reviews with a comment', () => {
    const month = (id: string, reviewCount: number, averageStars: number | null) => ({
      month: id,
      startLocalDate: `${id}-01`,
      endLocalDate: `${id}-28`,
      reviewCount,
      averageStars,
      happyReviewCount: 0,
      partialStart: false,
      partialEnd: false,
    })
    const markup = renderToStaticMarkup(
      createElement(GuestVoiceRatingChart, {
        months: [
          month('2026-08', 10, 4),
          month('2026-09', 0, null),
          month('2026-10', 1, 1),
        ],
      }),
    ).replaceAll('<!-- -->', '')
    const bar = (id: string) =>
      markup.match(new RegExp(`<span[^>]*data-month="${id}"[^>]*>`, 'u'))?.[0]
    expect(bar('2026-10')).toContain('min-height:4px')
    expect(bar('2026-09')).not.toContain('min-height')
    expect(markup).toContain('Oct: 1 review with a comment')
    expect(markup).toContain(
      'Average stars each month, reviews with a comment · 1–5 stars',
    )
    const list = markup.slice(markup.indexOf('Monthly comment ratings'))
    expect(list).toContain(': no reviews with a comment')
    expect(list).toContain(': 10 reviews with a comment')
    expect(list).not.toContain(': 0 reviews')
  })
  it('draws exactly zero width at one star and omits the side without a mean', () => {
    const markup = renderToStaticMarkup(
      createElement(GuestVoiceRatingComparison, {
        comparison: {
          mentionedCount: 1,
          otherCount: 0,
          mentionedAverage: 1,
          othersAverage: null,
        },
      }),
    )
    expect(markup).toContain('With this issue')
    expect(markup).toContain('1.0 stars · 1 review')
    expect(markup).not.toContain('Without it')
    expect(markup).toContain('style="width:0%"')
    expect(markup).not.toContain('0.0★')
  })
  it('omits the whole comparison if neither side can be assessed', () => {
    const markup = renderToStaticMarkup(
      createElement(GuestVoiceRatingComparison, {
        comparison: {
          mentionedCount: 0,
          otherCount: 0,
          mentionedAverage: null,
          othersAverage: null,
        },
      }),
    )
    expect(markup).toBe('')
  })
})
