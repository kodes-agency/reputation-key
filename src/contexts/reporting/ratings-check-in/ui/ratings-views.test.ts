import { describe, expect, it } from 'vitest'
import {
  BUSY,
  BUSY_COMPARING,
  QUIET,
  THIN,
  THIN_COMPARING,
  WITHOUT_REPLIES,
} from './ratings-check-in-fixtures'
import { earlierWords } from './ratings-words'
import { ratingBandView } from './ratings-rating-view'
import { replyBandView } from './ratings-replies-view'
import { shownBandView } from './ratings-shown-view'
import {
  ratingsLoadingWords,
  ratingsShownDates,
  todaySoFarText,
} from './ratings-status-words'
import { volumeBandView } from './ratings-volume-view'

describe('ratingBandView', () => {
  it('gives the plain average and the mix, with no change, while comparing is off', () => {
    const view = ratingBandView(BUSY)
    expect(view.answer).toBe('4.1★ from 27 reviews')
    expect(view.hint).toContain('The public rating covers the whole listing')
    expect(view.rows.map((row) => [row.stars, row.count, row.share])).toEqual([
      [5, 12, '44%'],
      [4, 9, '33%'],
      [3, 3, '11%'],
      [2, 2, '7%'],
      [1, 1, '4%'],
    ])
    expect(view.rows.every((row) => row.change === null && row.before === null)).toBe(
      true,
    )
  })

  it('shows the change in stars and in each row while comparing', () => {
    const view = ratingBandView(BUSY_COMPARING)
    expect(view.answer).toBe('4.1★ from 27 reviews')
    expect(view.hint).toMatch(
      /^Against 3\.4★ from 12 reviews the 28 days before: up 0\.7★/,
    )
    const five = view.rows.find((row) => row.stars === 5)
    expect(five?.before).toBe(3)
    expect(five?.change).toMatchObject({
      direction: 'up',
      moved: true,
      risingIsGood: true,
    })
    const one = view.rows.find((row) => row.stars === 1)
    expect(one?.change?.risingIsGood).toBe(false)
  })

  it('gives the counts and the stars, not an average, below 5 reviews', () => {
    const view = ratingBandView(THIN)
    expect(view.answer).toBe('4 new reviews (5★, 5★, 5★, 4★)')
    expect(view.hint).toBe('An average shows from 5 reviews. The stars are below.')
    expect(view.rows.every((row) => row.share === null)).toBe(true)
  })

  it('says why there is no average when the earlier period is thin', () => {
    const view = ratingBandView(THIN_COMPARING)
    expect(view.hint).toContain('The 28 days before had 2 reviews')
    expect(view.hint).toContain('an average shows from 5 reviews in each period')
  })

  it('names a month with no reviews plainly', () => {
    expect(ratingBandView(QUIET).answer).toBe('No new reviews in these days')
  })
})

describe('volumeBandView', () => {
  it('draws weekly bars from 10 reviews and names no comparison while off', () => {
    const view = volumeBandView(BUSY)
    expect(view.answer).toBe('27 new reviews')
    expect(view.hint).toBe('About 6.8 a week.')
    expect(view.evidence.kind).toBe('bars')
    if (view.evidence.kind === 'bars') {
      expect(view.evidence.bars).toHaveLength(4)
      expect(view.evidence.bars.reduce((total, bar) => total + bar.count, 0)).toBe(27)
    }
  })

  it('says how many more or fewer than the earlier period, with the change', () => {
    const view = volumeBandView(BUSY_COMPARING)
    expect(view.answer).toBe('15 more reviews than the 28 days before')
    expect(view.hint).toBe('27 against 12 the 28 days before: up 15 · +125%.')
    expect(view.change).toMatchObject({ direction: 'up' })
  })

  it('replaces the bars with the dates when there are fewer than 10 reviews', () => {
    const view = volumeBandView(THIN)
    expect(view.evidence).toEqual({
      kind: 'dates',
      sentence:
        'Too few for a pattern. They came on Nov 6 (5★), Nov 13 (5★, 4★) and Nov 27 (5★).',
    })
  })

  it('names the earlier count beside the dates while comparing', () => {
    const view = volumeBandView(THIN_COMPARING)
    expect(view.evidence).toMatchObject({
      kind: 'dates',
      sentence: expect.stringContaining('The 28 days before: 2 reviews.'),
    })
  })

  it("pairs each bar with the earlier period's bar while comparing", () => {
    const view = volumeBandView(BUSY_COMPARING)
    if (view.evidence.kind !== 'bars') throw new Error('expected bars')
    expect(view.evidence.bars.map((bar) => bar.compared?.count)).toEqual([3, 4, 3, 2])
    expect(view.evidence.bars[0]?.compared?.label).toBe('Oct 7 – 13')
    const off = volumeBandView(BUSY)
    if (off.evidence.kind !== 'bars') throw new Error('expected bars')
    expect(off.evidence.bars.every((bar) => bar.compared === null)).toBe(true)
  })

  it('leaves the years to the header when the weeks span New Year', () => {
    const view = volumeBandView({
      ...BUSY,
      period: { ...BUSY.period, throughLocalDate: '2027-01-01' },
      bars: [
        {
          startLocalDate: '2026-12-26',
          endLocalDate: '2027-01-01',
          unit: 'week',
          stars: [0, 0, 0, 4, 8],
        },
      ],
    })
    if (view.evidence.kind !== 'bars') throw new Error('expected bars')
    expect(view.evidence.bars[0]?.axisLabel).toBe('Dec 26 – Jan 1')
    expect(view.evidence.bars[0]?.label).toBe('Dec 26 – Jan 1')
  })

  it('names no year on a week of an earlier year, which the header already says', () => {
    const view = volumeBandView({
      ...BUSY,
      period: {
        ...BUSY.period,
        current: {
          startLocalDate: '2026-12-05',
          endLocalDate: '2027-01-01',
          dayCount: 28,
        },
        throughLocalDate: '2027-01-01',
      },
      bars: [
        {
          startLocalDate: '2026-12-05',
          endLocalDate: '2026-12-11',
          unit: 'week',
          stars: [0, 0, 0, 4, 8],
        },
      ],
    })
    if (view.evidence.kind !== 'bars') throw new Error('expected bars')
    expect(view.evidence.bars[0]?.label).toBe('Dec 5 – 11')
  })

  it('names the year on each week once the page spans more than twelve months', () => {
    const view = volumeBandView({
      ...BUSY_COMPARING,
      period: {
        ...BUSY_COMPARING.period,
        comparison: {
          startLocalDate: '2025-10-07',
          endLocalDate: '2025-11-03',
          dayCount: 28,
        },
      },
    })
    if (view.evidence.kind !== 'bars') throw new Error('expected bars')
    expect(view.evidence.bars[0]?.label).toMatch(/, 2026$/u)
  })

  it('says so when nothing came', () => {
    const view = volumeBandView(QUIET)
    expect(view.evidence).toEqual({
      kind: 'dates',
      sentence: 'Too few for a pattern. None in these days.',
    })
  })
})

describe('replyBandView', () => {
  it('gives the three numbers without a change while comparing is off', () => {
    const view = replyBandView(BUSY)
    if (view.status !== 'ready') throw new Error('expected figures')
    expect(view.answer).toBe('Replied to 24 of 27')
    expect(view.hint).toContain('89% of these reviews have a reply on Google.')
    expect(view.hint).toContain('3 have no reply.')
    expect(view.cells.map((cell) => [cell.label, cell.value])).toEqual([
      ['Replied', '89%'],
      ['Typical reply time', 'about 6 hours'],
      ['On time', '85%'],
    ])
    expect(view.cells[2]?.note).toContain('your reply target: 2 days')
    expect(view.cells.every((cell) => cell.change === null)).toBe(true)
  })

  it('shows the change in points and the earlier numbers while comparing', () => {
    const view = replyBandView(BUSY_COMPARING)
    if (view.status !== 'ready') throw new Error('expected figures')
    expect(view.hint).toMatch(
      /^89% against 50% \(6 of 12\) the 28 days before: up 39 pts/,
    )
    expect(view.cells[0]?.change).toMatchObject({ text: '+39 pts', direction: 'up' })
    expect(view.cells[1]?.note).toContain('about 30 hours in Oct 7 – Nov 3')
    expect(view.cells[2]?.note).toContain('4 of 8 in Oct 7 – Nov 3')
  })

  it('shows how much faster or slower the typical time got while comparing', () => {
    const view = replyBandView(BUSY_COMPARING)
    if (view.status !== 'ready') throw new Error('expected figures')
    expect(view.cells[1]?.change).toMatchObject({
      text: '24 hours faster',
      direction: 'down',
      risingIsGood: false,
      moved: true,
    })
  })

  it('gives no typical time below 5 timed replies, however many reviews there are', () => {
    if (BUSY.replies.status !== 'ready') throw new Error('expected figures')
    const few: typeof BUSY = {
      ...BUSY,
      replies: {
        ...BUSY.replies,
        current: { ...BUSY.replies.current, replied: 2, timedReplies: 2 },
      },
    }
    const view = replyBandView(few)
    if (view.status !== 'ready') throw new Error('expected figures')
    expect(view.cells[1]).toMatchObject({
      value: '–',
      dim: true,
      note: 'from 2 replies, too few for a typical time',
    })
  })

  it('shows no time change when the earlier period has under 5 timed replies', () => {
    const view = replyBandView(THIN_COMPARING)
    if (view.status !== 'ready') throw new Error('expected figures')
    expect(view.cells[1]?.change).toBeNull()
  })

  it('gives the counts only below 5 reviews', () => {
    const view = replyBandView(THIN)
    if (view.status !== 'ready') throw new Error('expected figures')
    expect(view.answer).toBe('3 of 4 replied')
    expect(view.hint).toContain('Too few reviews for a percentage or a comparison.')
    expect(view.cells[0]).toMatchObject({
      value: '3 of 4',
      note: 'too few for a percentage',
    })
    expect(view.cells[1]).toMatchObject({ value: '–', dim: true })
    expect(view.cells[2]).toMatchObject({ value: '2 of 3' })
  })

  const onTimeOf = (report: typeof BUSY) => {
    const view = replyBandView(report)
    if (view.status !== 'ready') throw new Error('expected figures')
    return view.cells[2]
  }

  it('says a period before reply targets were measured is not measured yet', () => {
    const cell = onTimeOf({
      ...QUIET,
      period: {
        ...QUIET.period,
        current: {
          startLocalDate: '2026-09-03',
          endLocalDate: '2026-09-30',
          dayCount: 28,
        },
      },
    })
    expect(cell).toMatchObject({ value: 'Not measured yet', dim: true })
    expect(cell?.note).toContain('October 2026')
  })

  it('says no replies were due in a measured period without reviews', () => {
    expect(onTimeOf(QUIET)).toMatchObject({
      value: '–',
      note: 'No replies were due',
      dim: true,
    })
  })

  it('says when reviews came but none of them has a reply target', () => {
    if (QUIET.replies.status !== 'ready') throw new Error('expected figures')
    const cell = onTimeOf({
      ...QUIET,
      replies: {
        ...QUIET.replies,
        current: { ...QUIET.replies.current, reviews: 3 },
      },
    })
    expect(cell).toMatchObject({
      value: '–',
      note: 'None of these reviews has a reply target',
      dim: true,
    })
  })

  it('shows nothing to a reader who may not reply', () => {
    expect(replyBandView(WITHOUT_REPLIES)).toMatchObject({
      status: 'hidden',
      answer: 'Shown to people who reply',
    })
  })
})

describe('shownBandView', () => {
  it('answers with the number and where it came from', () => {
    const view = shownBandView(BUSY)
    expect(view.figure).toBe('4.4★')
    expect(view.answer).toBe('up from 4.3★ on Nov 12')
    expect(view.hint).toContain('From 212 reviews on Google.')
    expect(view.change).toBeNull()
  })

  it('names the earlier number and the change while comparing', () => {
    const view = shownBandView(BUSY_COMPARING)
    expect(view.comparedLevel).toBe('4.3★ at the end of Oct 7 – Nov 3')
    expect(view.hint).not.toContain('28 days before')
    expect(view.change).toMatchObject({ text: '+0.1★', direction: 'up', moved: true })
  })

  it('says where records begin when there is nothing earlier to compare with', () => {
    const view = shownBandView(THIN_COMPARING)
    expect(view.note).toBe('Recorded since Nov 10: nothing earlier to compare with yet')
  })

  it('says it is not recorded when no number exists for the dates', () => {
    expect(shownBandView(QUIET)).toMatchObject({
      figure: null,
      answer: 'Not recorded for these dates',
    })
  })
})

describe('status words', () => {
  it('names the stars of today so far and says it counts from tomorrow', () => {
    expect(todaySoFarText(BUSY)).toBe(
      'Today so far: 1 new review (1★) · counted from tomorrow',
    )
    expect(todaySoFarText(THIN)).toBe('Today so far: no new reviews')
  })

  it('names the dates on screen and what is loading', () => {
    expect(ratingsShownDates(BUSY)).toBe('Nov 4 – Dec 1')
    expect(ratingsLoadingWords({ period: '91d', compare: 'off' }, BUSY)).toBe(
      'Loading the last 3 months… still showing Nov 4 – Dec 1',
    )
    expect(ratingsLoadingWords({ period: '28d', compare: 'previous' }, BUSY)).toBe(
      'Loading Oct 7 – Nov 3… still showing Nov 4 – Dec 1',
    )
    // A picked month can be later than the one shown: it is named, never "earlier".
    expect(ratingsLoadingWords({ period: '28d', compare: '2026-12' }, BUSY)).toBe(
      'Loading December 2026… still showing Nov 4 – Dec 1',
    )
  })
})

describe('earlierWords', () => {
  it('keeps "the 28 days before" for the default 28 days', () => {
    expect(earlierWords(BUSY_COMPARING.period)).toEqual({
      noun: 'the 28 days before',
      when: 'the 28 days before',
    })
  })

  it('names the dates for any other length, never "before"', () => {
    const words = earlierWords({ ...BUSY_COMPARING.period, key: '7d' })
    expect(words?.noun).not.toMatch(/before/)
    expect(words?.when).toBe(`in ${words?.noun}`)
  })
})
