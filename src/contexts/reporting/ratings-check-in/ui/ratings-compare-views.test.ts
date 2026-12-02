// What the Ratings bands say when two periods sit side by side: paired rows with
// both counts printed, the per-day rule where the lengths differ, the section
// total, the tint, and the compared level on the Google line. Pure.
import { describe, expect, it } from 'vitest'
import type { RatingsCheckIn } from '../contracts'
import {
  BUSY,
  BUSY_COMPARING,
  MONTH_AGAINST_SHORTER,
  THIN_COMPARING,
} from './ratings-check-in-fixtures'
import { ratingBandView } from './ratings-rating-view'
import { replyBandView } from './ratings-replies-view'
import { shownChartModel, tenthTicks } from './ratings-shown-chart-model'
import { volumeBandView } from './ratings-volume-view'

const withMixes = (
  report: RatingsCheckIn,
  current: RatingsCheckIn['stars']['current'],
  comparison: NonNullable<RatingsCheckIn['stars']['comparison']>,
): RatingsCheckIn => ({ ...report, stars: { current, comparison } })

describe('star rows while comparing', () => {
  it('prints the count and the share of both periods, shown first', () => {
    const view = ratingBandView(BUSY_COMPARING)
    const five = view.rows.find((row) => row.stars === 5)
    expect([five?.shownText, five?.beforeText]).toEqual(['12 (44%)', '3 (25%)'])
    expect(view.rows.map((row) => row.stars)).toEqual([5, 4, 3, 2, 1])
  })

  it('prints counts only while off, and drops the percentage below 5 reviews', () => {
    expect(ratingBandView(BUSY).rows.every((row) => row.beforeText === null)).toBe(true)
    const thin = ratingBandView(THIN_COMPARING)
    expect(thin.rows.map((row) => row.shownText)).toEqual(['3', '1', '0', '0', '0'])
  })

  it('names the compared window in "none in …", never "none before"', () => {
    const four = ratingBandView(THIN_COMPARING).rows.find((row) => row.stars === 4)
    expect(four?.change?.text).toBe('+1 · none in the 28 days before')
  })

  it('is never tinted: the average is a status, not a change', () => {
    expect('tone' in ratingBandView(BUSY_COMPARING)).toBe(false)
    expect('tone' in replyBandView(BUSY_COMPARING)).toBe(false)
  })

  it('says a little more of every star is a move together when no row is one alone', () => {
    const view = ratingBandView(
      withMixes(BUSY_COMPARING, [20, 20, 20, 20, 20], [14, 14, 14, 14, 14]),
    )
    expect(view.hint).toContain(
      'Each star count is an ordinary move alone; together there are 30 more reviews.',
    )
  })

  it('stays quiet about the section when a row matters by itself', () => {
    expect(ratingBandView(BUSY_COMPARING).hint).not.toContain('together')
  })
})

describe('volumeBandView against a shorter month', () => {
  it('leads with the per-day change when both the total and the rate matter', () => {
    const view = volumeBandView(MONTH_AGAINST_SHORTER)
    expect(view.answer).toBe('About 81% more reviews a day than February')
    expect(view.hint).toContain('Reviews a day: 1.9 against 1.1 · +81% a day.')
    expect(view.change?.moved).toBe(true)
    expect(view.tone).toBe('positive')
  })

  it('says "much like, day for day" and stays grey when only the total could pass', () => {
    const view = volumeBandView(
      withMixes(MONTH_AGAINST_SHORTER, [1, 2, 3, 14, 20], [1, 2, 3, 10, 14]),
    )
    expect(view.answer).toBe('40 new reviews, much like February, day for day')
    expect(view.change?.moved).toBe(false)
    expect(view.tone).toBe('neutral')
  })

  it('names both windows with their lengths in the key', () => {
    const view = volumeBandView(MONTH_AGAINST_SHORTER)
    expect(view.key).toMatchObject({
      shown: 'Mar 1 – 31 · 31 days',
      compared: 'Feb 1 – 28 · 28 days',
    })
  })

  it('leaves the lengths out of the key and the per-day line out of the hint when equal', () => {
    const view = volumeBandView(BUSY_COMPARING)
    expect(view.key).toMatchObject({
      shown: 'Nov 4 – Dec 1',
      compared: 'Oct 7 – Nov 3',
    })
    expect(view.hint).not.toContain('a day')
  })

  it('tints red only for a fall that matters', () => {
    const fewer = volumeBandView(
      withMixes(BUSY_COMPARING, [2, 1, 2, 4, 3], [1, 2, 3, 9, 12]),
    )
    expect(fewer.answer).toBe('15 fewer reviews than the 28 days before')
    expect(fewer.tone).toBe('negative')
    expect(volumeBandView(BUSY).tone).toBe('neutral')
  })

  it('has no key while off', () => {
    expect(volumeBandView(BUSY).key).toBeNull()
  })
})

describe('shownChartModel against the compared level', () => {
  it('puts a tick on every tenth and labels them all while there are few', () => {
    expect(tenthTicks([4.1, 4.6])).toEqual([4.1, 4.2, 4.3, 4.4, 4.5, 4.6])
    const model = shownChartModel(BUSY_COMPARING)
    expect(model?.ticks).toEqual([4.1, 4.2, 4.3, 4.4, 4.5, 4.6])
    expect(model?.labelledTicks).toEqual(model?.ticks)
  })

  it('labels only the lowest and the highest tick when the range is tall', () => {
    const tall: RatingsCheckIn = {
      ...BUSY,
      shown: {
        ...BUSY.shown,
        steps: [
          { atLocalDate: '2026-11-05', rating: 3.6, reviewCount: 100 },
          { atLocalDate: '2026-11-12', rating: 4.4, reviewCount: 212 },
        ],
      },
    }
    const model = shownChartModel(tall)
    expect(model?.labelledTicks).toEqual([model?.ticks[0], model?.ticks.at(-1)])
  })

  it('carries the compared rating as the reference level, inside the range', () => {
    const model = shownChartModel(BUSY_COMPARING)
    expect(model?.reference).toBe(4.3)
    expect(shownChartModel(BUSY)?.reference).toBeNull()
  })

  it('starts the line at the first record when records begin inside the window', () => {
    const late: RatingsCheckIn = {
      ...BUSY,
      shown: {
        ...BUSY.shown,
        steps: [
          { atLocalDate: '2026-11-12', rating: 4.3, reviewCount: 205 },
          { atLocalDate: '2026-11-20', rating: 4.4, reviewCount: 212 },
        ],
      },
    }
    const model = shownChartModel(late)
    expect(model?.firstDay).toBe(model?.points[0]?.day)
    expect(model?.points[0]?.label).toBe('Nov 12')
  })
})
