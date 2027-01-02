import { describe, expect, it } from 'vitest'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ReviewAnalysisProgressCard,
  reviewAnalysisShare,
} from './review-analysis-progress-card'

const renderCard = (
  progress: ComponentProps<typeof ReviewAnalysisProgressCard>['progress'],
): string => renderToStaticMarkup(createElement(ReviewAnalysisProgressCard, { progress }))

describe('reviewAnalysisShare', () => {
  it('counts settled reviews, with and without a result, against everything known', () => {
    expect(
      reviewAnalysisShare({
        status: 'analysing',
        analysed: 30,
        notAnalysable: 10,
        queued: 55,
        inProgress: 5,
        verifiedThroughEpochMillis: null,
      }),
    ).toBe(0.4)
  })

  it('treats an empty caught-up property as complete and an empty analysing one as not started', () => {
    const empty = {
      analysed: 0,
      notAnalysable: 0,
      queued: 0,
      inProgress: 0,
      verifiedThroughEpochMillis: null,
    }
    expect(reviewAnalysisShare({ status: 'caught_up', ...empty })).toBe(1)
    expect(reviewAnalysisShare({ status: 'analysing', ...empty })).toBe(0)
    expect(reviewAnalysisShare({ status: 'needs_attention', ...empty })).toBe(0)
  })

  it('renders failed enrollment as needing attention instead of up to date', () => {
    const html = renderCard({
      status: 'needs_attention',
      analysed: 0,
      notAnalysable: 0,
      queued: 0,
      inProgress: 0,
      verifiedThroughEpochMillis: null,
    })
    expect(html).toContain('Needs attention')
    expect(html).toContain(
      'We couldn&#x27;t finish checking this property&#x27;s reviews. We&#x27;re looking into it.',
    )
    expect(html).not.toContain('Up to date')
  })
})

describe('ReviewAnalysisProgressCard counters', () => {
  const counts = {
    analysed: 96,
    notAnalysable: 4,
    queued: 0,
    inProgress: 0,
    verifiedThroughEpochMillis: 1_789_000_000_000,
  }

  it('drops the bar, the counts and the footnote once every review has been checked', () => {
    const html = renderCard({ status: 'caught_up', ...counts })
    expect(html).toContain('Up to date')
    expect(html).not.toContain('role="progressbar"')
    expect(html).not.toContain('Not analyzable')
    expect(html).not.toContain('History verified complete')
  })

  it.each(['analysing', 'needs_attention'] as const)(
    'keeps the bar and the four counts while the status is %s',
    (status) => {
      const html = renderCard({ status, ...counts })
      expect(html).toContain(status === 'analysing' ? 'Analyzing' : 'Needs attention')
      expect(html).toContain('role="progressbar"')
      expect(html.match(/<dt/gu)).toHaveLength(4)
      expect(html).toContain('aria-label="Reviews analyzed"')
      expect(html).toContain('Analyzed')
      expect(html).toContain('Not analyzable')
    },
  )
})
