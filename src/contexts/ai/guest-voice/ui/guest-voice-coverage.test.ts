import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GuestVoicePageRead, PeriodCoverage } from '../contracts'
import {
  changeKeyOf,
  comparisonText,
  countsAnswer,
  GuestVoiceChangeAnnouncer,
  GuestVoiceCoverage,
  isProvisional,
  nextAnnouncement,
  periodCoverageText,
  PROVISIONAL_HINT,
  provisionalText,
  starOnlyText,
  withProvisional,
  type GuestVoiceChange,
  type GuestVoiceCountsRead,
} from './guest-voice-coverage'
import {
  CHECK_IN_ALL_UNAVAILABLE,
  CHECK_IN_COMPARISON_PROVISIONAL,
  CHECK_IN_ONE_OF_TWELVE,
  CHECK_IN_PREPARING,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_SMALL_CONCERN,
  CHECK_IN_UNKNOWN_BREAKDOWN,
  CHECK_IN_WAITING,
  HAMPTON_READ,
} from './guest-voice-fixtures-check-in'

// The journeys' own patterns (e2e/critical/workflows/guest-voice-coverage.spec.ts): a
// state must explain itself and never read as another one.
const EMPTY_WORDS =
  /no (guest )?(reviews|comments)[^.\n]*(this|the|that) (period|range|time)/iu
const STAR_ONLY_WORDS =
  /\b4\b[^.\n]*(ratings?|stars?)[^.\n]*(without|no|with no) (words|text|comments?)/iu
const ALL_CLEAR =
  /all clear|nothing (urgent|to worry)|no (problems|issues|concerns) (found|reported)/iu
const IN_PROGRESS = /provisional|processing|still (reading|working|analys)/iu
const CHANGE_CLAIM = /(happier|less happy|better|worse) than|[+−]\d+(\.\d+)?\s?★/u

const OCTOBER = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-30' } as const
const EMPTY: PeriodCoverage = {
  ...OCTOBER,
  liveReviewCount: 0,
  textReviewCount: 0,
  starOnlyCount: 0,
  breakdown: {
    status: 'known',
    analysedTextReviewCount: 0,
    pendingTextReviewCount: 0,
    unavailableTextReviewCount: 0,
  },
}
const STARS_ONLY: PeriodCoverage = { ...EMPTY, liveReviewCount: 4, starOnlyCount: 4 }

function countsOf(page: GuestVoicePageRead): GuestVoiceCountsRead {
  if (
    page.status === 'preparing' ||
    page.status === 'coverage_only' ||
    page.status === 'not_enough_reviews'
  )
    return page
  throw new Error(`Not a counts-only read: ${page.status}`)
}

function withSelected(
  read: GuestVoiceCountsRead,
  selected: PeriodCoverage,
): GuestVoiceCountsRead {
  return { ...read, coverage: { ...read.coverage, selected } }
}

const textOf = (markup: string) =>
  markup
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()

const lineOf = (coverage: PeriodCoverage) =>
  renderToStaticMarkup(createElement(GuestVoiceCoverage, { coverage }))

describe('the coverage line', () => {
  it('says one of twelve exactly, with the four star-only ratings counted apart', () => {
    const { selected } = CHECK_IN_ONE_OF_TWELVE.coverage
    expect(periodCoverageText(selected)).toBe(
      '1 of 12 comments assessed · 0 pending · 11 unavailable',
    )
    const line = textOf(lineOf(selected))
    expect(line).toBe(
      'Oct 1 to Oct 30, 2026 · 1 of 12 comments assessed · 0 pending · 11 unavailable · 4 star-only ratings without comments',
    )
    expect(line).toMatch(STAR_ONLY_WORDS)
    expect(line).not.toMatch(IN_PROGRESS)
  })

  it('says every comment is excluded as final, with no progress and no all-clear', () => {
    const read = countsOf(CHECK_IN_ALL_UNAVAILABLE)
    expect(read.status).toBe('coverage_only')
    expect(periodCoverageText(read.coverage.selected)).toBe(
      '0 of 12 comments assessed · 0 pending · 12 unavailable',
    )
    const answer = countsAnswer(read)
    expect(answer).toEqual({
      answer: 'These comments can’t be assessed',
      hint: 'None of the 12 comments here could be assessed, so there are no findings to show.',
      offerRetry: false,
    })
    const words = [textOf(lineOf(read.coverage.selected)), answer.answer, answer.hint]
    for (const text of words) {
      expect(text).not.toMatch(IN_PROGRESS)
      expect(text).not.toMatch(ALL_CLEAR)
    }
  })

  it('names comments still waiting, apart from those that can never be assessed', () => {
    const waiting = countsOf(CHECK_IN_WAITING)
    expect(periodCoverageText(waiting.coverage.selected)).toBe(
      '0 of 12 comments assessed · 12 pending · 0 unavailable',
    )
    expect(countsAnswer(waiting)).toEqual({
      answer: 'No comments assessed yet',
      hint: '12 comments waiting to be assessed.',
      offerRetry: false,
    })
    const mixed = withSelected(waiting, {
      ...waiting.coverage.selected,
      breakdown: {
        status: 'known',
        analysedTextReviewCount: 0,
        pendingTextReviewCount: 3,
        unavailableTextReviewCount: 9,
      },
    })
    expect(countsAnswer(mixed).hint).toBe(
      '3 comments waiting to be assessed; 9 can’t be assessed.',
    )
  })

  it('says an empty period has no reviews, never zero of zero', () => {
    expect(periodCoverageText(EMPTY)).toBe('No comments')
    expect(textOf(lineOf(EMPTY))).toBe('Oct 1 to Oct 30, 2026 · No reviews')
    const answer = countsAnswer(withSelected(countsOf(CHECK_IN_ALL_UNAVAILABLE), EMPTY))
    expect(answer).toEqual({ answer: 'No reviews in this period', offerRetry: false })
    expect(answer.answer).toMatch(EMPTY_WORDS)
    expect(answer.answer).not.toMatch(ALL_CLEAR)
  })

  it('counts a period of star ratings only without calling them comments', () => {
    const line = textOf(lineOf(STARS_ONLY))
    expect(line).toBe(
      'Oct 1 to Oct 30, 2026 · No comments · 4 star-only ratings without comments',
    )
    expect(line).toMatch(STAR_ONLY_WORDS)
    expect(line).not.toMatch(/of \d+ comments? assessed/u)
    expect(
      countsAnswer(withSelected(countsOf(CHECK_IN_ALL_UNAVAILABLE), STARS_ONLY)),
    ).toEqual({
      answer: 'Star ratings only in this period',
      hint: 'This period has star ratings only, so there are no comments to find patterns in.',
      offerRetry: false,
    })
    expect(starOnlyText(1)).toBe('1 star-only rating without a comment')
  })

  it('gives an unknown breakdown no figure, so it is never read as a zero', () => {
    const unknown = countsOf(CHECK_IN_UNKNOWN_BREAKDOWN)
    const text = periodCoverageText(unknown.coverage.selected)
    expect(text).toBe('12 comments · assessment progress unknown')
    expect(text).not.toMatch(/\d+ (pending|unavailable)|\d+ of \d+/u)
    expect(countsAnswer(unknown)).toEqual({
      answer: 'Assessment can’t be confirmed',
      hint: 'We couldn’t check how many comments have been assessed. The review totals are still available.',
      offerRetry: true,
    })
    const starting = countsOf(CHECK_IN_PREPARING)
    expect(starting.status).toBe('preparing')
    expect(countsAnswer(starting)).toMatchObject({
      answer: 'Getting these reviews ready',
      offerRetry: true,
    })
  })

  it('distinguishes an uncounted year from a year with fewer than ten comments', () => {
    const few = countsOf(CHECK_IN_SMALL_CONCERN)
    const unknown = countsAnswer({
      ...few,
      coverage: { ...few.coverage, annual: { status: 'unknown' } },
      latestReviews: [],
      latestReviewCount: 0,
    })
    expect(unknown.answer).toBe('We can’t check the 12-month total')
    expect(unknown.hint).toContain('couldn’t be counted')
    expect(unknown.offerRetry).toBe(true)
    expect(countsAnswer(few).offerRetry).toBe(false)
  })

  it('formats large counts with separators and stays out of every live region', () => {
    expect(
      periodCoverageText({
        textReviewCount: 12_345,
        breakdown: {
          status: 'known',
          analysedTextReviewCount: 1_234,
          pendingTextReviewCount: 11_000,
          unavailableTextReviewCount: 111,
        },
      }),
    ).toBe('1,234 of 12,345 comments assessed · 11,000 pending · 111 unavailable')
    const markup = lineOf(CHECK_IN_ONE_OF_TWELVE.coverage.selected)
    expect(markup).not.toContain('aria-live')
    expect(markup).not.toContain('role=')
    expect(markup).not.toContain('Changes')
  })
})

describe('the comparison', () => {
  it('names a missing previous year instead of comparing with zero', () => {
    const text = comparisonText(CHECK_IN_ONE_OF_TWELVE.coverage)
    expect(text).toBe(
      'Changes aren’t shown: the 12 months before these dates couldn’t be counted.',
    )
    expect(text).not.toMatch(CHANGE_CLAIM)
  })

  it('states the 12 months before with their own coverage', () => {
    expect(comparisonText(HAMPTON_READ.coverage)).toMatch(
      /^Changes compare with the 12 months before \(.+\): 50 of 50 comments assessed · 0 pending · 0 unavailable\.$/u,
    )
    expect(comparisonText(CHECK_IN_COMPARISON_PROVISIONAL.coverage)).toMatch(
      /^Changes aren’t shown: not every comment in the 12 months before is assessed\. The 12 months before \(.+\): 45 of 50 comments assessed · 5 pending · 0 unavailable\.$/u,
    )
    expect(comparisonText(CHECK_IN_PROVISIONAL.coverage)).toMatch(
      /^Changes aren’t shown: not every comment in these dates is assessed\. /u,
    )
  })

  it('draws the comparison beneath the line only when it is passed', () => {
    const markup = renderToStaticMarkup(
      createElement(GuestVoiceCoverage, {
        coverage: CHECK_IN_ONE_OF_TWELVE.coverage.selected,
        comparison: CHECK_IN_ONE_OF_TWELVE.coverage,
        showDates: false,
      }),
    )
    expect(textOf(markup)).toBe(
      '1 of 12 comments assessed · 0 pending · 11 unavailable · 4 star-only ratings without comments Changes aren’t shown: the 12 months before these dates couldn’t be counted.',
    )
  })
})

describe('announcing a change', () => {
  const coverage: GuestVoiceChange = { key: 'coverage-1', text: 'Coverage one.' }
  const serious: GuestVoiceChange = { key: 'serious-1', text: 'Serious one.' }
  const findings: GuestVoiceChange = { key: 'findings-1', text: 'The findings changed.' }

  it('is silent on the first read and on an identical refresh', () => {
    const first = nextAnnouncement(null, [coverage, serious, findings])
    expect(first).toEqual({
      keys: ['coverage-1', 'serious-1', 'findings-1'],
      sequence: 0,
      text: null,
    })
    const refreshed = [coverage, serious, findings].map((part) => ({ ...part }))
    expect(nextAnnouncement(first, refreshed)).toBe(first)
  })

  it('announces an actual change once, naming only the part that changed', () => {
    const first = nextAnnouncement(null, [coverage, serious, findings])
    const moved = { key: 'serious-2', text: 'Serious two.' }
    const changed = nextAnnouncement(first, [coverage, moved, findings])
    expect(changed).toEqual({
      keys: ['coverage-1', 'serious-2', 'findings-1'],
      sequence: 1,
      text: 'Customer voice updated. Serious two.',
    })
    expect(nextAnnouncement(changed, [coverage, { ...moved }, findings])).toBe(changed)
    const back = nextAnnouncement(changed, [coverage, serious, findings])
    expect(back).toMatchObject({
      sequence: 2,
      text: 'Customer voice updated. Serious one.',
    })
  })

  it('names every part when the read changes shape', () => {
    const first = nextAnnouncement(null, [coverage, serious])
    expect(nextAnnouncement(first, [coverage, serious, findings]).text).toBe(
      'Customer voice updated. Coverage one. Serious one. The findings changed.',
    )
  })

  it('keys a part by its content, cheaply and stably', () => {
    const selected = HAMPTON_READ.coverage.selected
    expect(changeKeyOf(structuredClone(selected))).toBe(changeKeyOf(selected))
    expect(changeKeyOf(CHECK_IN_PROVISIONAL.coverage.selected)).not.toBe(
      changeKeyOf(selected),
    )
    // Equal length, different words: a renamed finding with equal totals still changes.
    expect(changeKeyOf({ title: 'Room' })).not.toBe(changeKeyOf({ title: 'Roof' }))
    expect(changeKeyOf(undefined)).toMatch(/^0\./u)
  })

  it('mounts one empty polite region, so the first read is not read out', () => {
    const markup = renderToStaticMarkup(
      createElement(GuestVoiceChangeAnnouncer, { parts: [coverage, serious] }),
    )
    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('aria-atomic="true"')
    expect(textOf(markup)).toBe('')
  })
})

describe('the provisional label', () => {
  const words = (analysed: number, pending: number, unavailable: number) => ({
    textReviewCount: analysed + pending + unavailable,
    breakdown: {
      status: 'known' as const,
      analysedTextReviewCount: analysed,
      pendingTextReviewCount: pending,
      unavailableTextReviewCount: unavailable,
    },
  })

  it('labels assessed findings provisional while other comments wait', () => {
    expect(provisionalText(words(10, 3, 0))).toBe(
      'Provisional: 3 comments are still being assessed, so what’s shown may change.',
    )
    expect(provisionalText(words(12, 1, 0))).toBe(
      'Provisional: 1 comment is still being assessed, so what’s shown may change.',
    )
    expect(provisionalText(words(10, 2, 1))).toMatch(/^Provisional: 2 comments are/u)
  })

  it('drops the label once the work settles, and never gives it to final or empty reads', () => {
    // Settled, unavailable only, nothing assessed yet, an unknown breakdown.
    for (const period of [
      words(13, 0, 0),
      words(1, 0, 11),
      words(0, 12, 0),
      { textReviewCount: 12, breakdown: { status: 'unknown' as const } },
    ]) {
      expect(isProvisional(period)).toBe(false)
      expect(provisionalText(period)).toBeNull()
    }
  })

  it('draws the label on the coverage line only while it holds', () => {
    const held = textOf(lineOf(CHECK_IN_PROVISIONAL.coverage.selected))
    expect(held).toContain('132 of 144 comments assessed · 12 pending · 0 unavailable')
    expect(held).toContain(
      'Provisional: 12 comments are still being assessed, so what’s shown may change.',
    )
    for (const settled of [
      HAMPTON_READ.coverage.selected,
      CHECK_IN_ONE_OF_TWELVE.coverage.selected,
      countsOf(CHECK_IN_WAITING).coverage.selected,
      countsOf(CHECK_IN_ALL_UNAVAILABLE).coverage.selected,
    ]) {
      expect(textOf(lineOf(settled))).not.toMatch(/provisional/iu)
    }
  })

  it('leads a section’s hint with the label only while it holds', () => {
    expect(withProvisional(words(10, 3, 0), 'Look at these first.')).toBe(
      `${PROVISIONAL_HINT} Look at these first.`,
    )
    expect(withProvisional(words(10, 3, 0))).toBe(PROVISIONAL_HINT)
    expect(withProvisional(words(13, 0, 0), 'Look at these first.')).toBe(
      'Look at these first.',
    )
    expect(withProvisional(words(13, 0, 0))).toBeUndefined()
    expect(withProvisional(words(1, 0, 11), 'Look at these first.')).toBe(
      'Look at these first.',
    )
  })
})
