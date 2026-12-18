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
    expect(markup).toContain('Oct: 1 review · through Oct 1')
    expect(markup).toContain('Monthly comment ratings')
    expect(markup).toContain('Not available')
    expect(markup).toContain('tabindex="0"')
    expect(markup).not.toContain('role="slider"')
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
