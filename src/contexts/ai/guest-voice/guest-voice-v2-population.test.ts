import { describe, expect, it } from 'vitest'
import type {
  AiTrendPopulationRequest,
  AiTrendPopulationResult,
  AiTrendPopulationReview,
} from '#/contexts/reputation/public-api'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import {
  POPULATION_QUERY_LIMIT,
  choosePopulation,
  selectInteractivePopulation,
  type InteractivePopulation,
  type PopulationScope,
  type SelectedPopulation,
} from './guest-voice-v2-population.server'

const END = '2026-10-30'
/** The first day of each read, for a selection ending on END. */
const TWO_YEARS = '2024-10-31'
const YEAR = '2025-10-31'
const QUARTER = '2026-08-02'
const MONTH = '2026-10-01'
/** The 365 days before a 30-day selection. */
const MONTH_AND_YEAR_BEFORE = '2025-10-01'

const SCOPE: PopulationScope = {
  organizationId: organizationId('org-1'),
  propertyId: propertyId('11111111-1111-4111-8111-111111111111'),
  sourceEpoch: 4,
  timezone: 'America/New_York',
  calendarProfileVersion: 'property-calendar-v1',
  endLocalDate: END,
  limit: POPULATION_QUERY_LIMIT,
}

function rows(
  prefix: string,
  count: number,
  localDate: string,
  hasText = true,
): readonly AiTrendPopulationReview[] {
  return Array.from({ length: count }, (_, index) => ({
    reviewId: reviewId(`${prefix}-${index}`),
    sourceRevision: 1,
    analysisSequence: 1,
    localDate,
    hasText,
    rating: 5,
    analysisSizeEligible: true,
  }))
}

function complete(reviews: readonly AiTrendPopulationReview[]): AiTrendPopulationResult {
  return { status: 'complete', reviews, hasEvidenceBeforeStart: false }
}
const TOO_MANY: AiTrendPopulationResult = { status: 'limit_exceeded' }
const REFUSED: AiTrendPopulationResult = { status: 'policy_unavailable' }

/** Review's answer for each first day; a read from any other day fails the test. */
function reader(answers: Readonly<Record<string, AiTrendPopulationResult>>) {
  const requests: AiTrendPopulationRequest[] = []
  return {
    requests,
    starts: () => requests.map((request) => request.startLocalDate),
    readTrendPopulation: (request: AiTrendPopulationRequest) => {
      requests.push(request)
      const answer = answers[request.startLocalDate]
      if (answer === undefined) {
        return Promise.reject(new Error(`unexpected read from ${request.startLocalDate}`))
      }
      return Promise.resolve(answer)
    },
  }
}

function selected(result: InteractivePopulation): SelectedPopulation {
  if (result.status !== 'selected') throw new Error(`not selected: ${result.reason}`)
  return result
}

describe('selectInteractivePopulation: automatic', () => {
  it('reads two years once and keeps the three windows apart', async () => {
    const reviews = [
      ...rows('month', 60, '2026-10-01'),
      ...rows('year-first-day', 1, YEAR),
      // Inside the comparison year but before the eligibility year.
      ...rows('older', 5, '2025-10-15'),
      ...rows('stars', 40, '2026-10-20', false),
    ]
    const source = reader({ [TWO_YEARS]: complete(reviews) })

    const result = selected(await selectInteractivePopulation(source, SCOPE, 'auto'))

    expect(source.starts()).toEqual([TWO_YEARS])
    expect(source.requests[0]).toEqual({
      ...SCOPE,
      startLocalDate: TWO_YEARS,
      detectEvidenceBeforeStart: false,
    })
    expect(result).toEqual({
      status: 'selected',
      window: '30d',
      selected: { startLocalDate: MONTH, endLocalDate: END },
      eligibilityYear: { startLocalDate: YEAR, endLocalDate: END },
      comparison: { startLocalDate: MONTH_AND_YEAR_BEFORE, endLocalDate: '2026-09-30' },
      annual: { status: 'qualified', textReviewCount: 61 },
      coveredStartLocalDate: TWO_YEARS,
      reviews,
    })
  })

  it('keeps the comparison of a year-long selection when two years were read', async () => {
    const source = reader({ [TWO_YEARS]: complete(rows('few', 12, '2026-06-01')) })

    const result = selected(await selectInteractivePopulation(source, SCOPE, 'auto'))

    expect(result.window).toBe('365d')
    expect(result.selected).toEqual({ startLocalDate: YEAR, endLocalDate: END })
    expect(result.comparison).toEqual({
      startLocalDate: TWO_YEARS,
      endLocalDate: '2025-10-30',
    })
    expect(result.annual).toEqual({ status: 'qualified', textReviewCount: 12 })
  })

  it('reads the eligibility year when two years overflow, and claims no comparison', async () => {
    const year = [...rows('month', 60, '2026-10-12'), ...rows('spring', 3, '2026-04-01')]
    const source = reader({ [TWO_YEARS]: TOO_MANY, [YEAR]: complete(year) })

    const result = selected(await selectInteractivePopulation(source, SCOPE, 'auto'))

    expect(source.starts()).toEqual([TWO_YEARS, YEAR])
    expect(result.window).toBe('30d')
    // The year read holds part of the 365 days before the selection, never all of them.
    expect(result.comparison).toBeNull()
    expect(result.annual).toEqual({ status: 'qualified', textReviewCount: 63 })
    expect(result.coveredStartLocalDate).toBe(YEAR)
    expect(result.reviews).toBe(year)
  })

  it('falls back to 90 days when the year overflows on ratings alone', async () => {
    const stars = rows('stars', 500, '2026-09-01', false)
    const nine = reader({
      [TWO_YEARS]: TOO_MANY,
      [YEAR]: TOO_MANY,
      [QUARTER]: complete([...stars, ...rows('comment', 9, '2026-09-02')]),
    })
    const ten = reader({
      [TWO_YEARS]: TOO_MANY,
      [YEAR]: TOO_MANY,
      [QUARTER]: complete([...stars, ...rows('comment', 10, '2026-09-02')]),
    })

    const withNine = selected(await selectInteractivePopulation(nine, SCOPE, 'auto'))
    const withTen = selected(await selectInteractivePopulation(ten, SCOPE, 'auto'))

    expect(nine.starts()).toEqual([TWO_YEARS, YEAR, QUARTER])
    expect(withNine).toMatchObject({
      window: '90d',
      selected: { startLocalDate: QUARTER, endLocalDate: END },
      eligibilityYear: { startLocalDate: YEAR, endLocalDate: END },
      comparison: null,
      coveredStartLocalDate: QUARTER,
    })
    // Nine comments in 90 days prove nothing about the year; ten already qualify.
    expect(withNine.annual).toEqual({ status: 'unknown' })
    expect(withTen.annual).toEqual({ status: 'qualified', textReviewCount: null })
  })

  it('reports too many reviews only when every permitted window overflows', async () => {
    const source = reader({
      [TWO_YEARS]: TOO_MANY,
      [YEAR]: TOO_MANY,
      [QUARTER]: TOO_MANY,
    })

    expect(await selectInteractivePopulation(source, SCOPE, 'auto')).toEqual({
      status: 'unavailable',
      reason: 'too_many_reviews',
    })
    expect(source.starts()).toEqual([TWO_YEARS, YEAR, QUARTER])
  })

  it('stops at a refused read instead of treating it as a limit', async () => {
    const first = reader({ [TWO_YEARS]: REFUSED })
    const second = reader({ [TWO_YEARS]: TOO_MANY, [YEAR]: REFUSED })
    const third = reader({ [TWO_YEARS]: TOO_MANY, [YEAR]: TOO_MANY, [QUARTER]: REFUSED })

    for (const source of [first, second, third]) {
      expect(await selectInteractivePopulation(source, SCOPE, 'auto')).toEqual({
        status: 'unavailable',
        reason: 'source_unavailable',
      })
    }
    expect(first.starts()).toEqual([TWO_YEARS])
    expect(second.starts()).toEqual([TWO_YEARS, YEAR])
    expect(third.starts()).toEqual([TWO_YEARS, YEAR, QUARTER])
  })
})

describe('selectInteractivePopulation: explicit dates', () => {
  it('reads the selection with the year before it and counts the eligibility year', async () => {
    const reviews = [
      ...rows('month', 4, '2026-10-30'),
      ...rows('year', 3, '2026-01-10'),
      ...rows('comparison-only', 5, '2025-10-30'),
    ]
    const source = reader({ [MONTH_AND_YEAR_BEFORE]: complete(reviews) })

    const result = selected(await selectInteractivePopulation(source, SCOPE, '30d'))

    expect(source.starts()).toEqual([MONTH_AND_YEAR_BEFORE])
    expect(result).toEqual({
      status: 'selected',
      window: '30d',
      selected: { startLocalDate: MONTH, endLocalDate: END },
      eligibilityYear: { startLocalDate: YEAR, endLocalDate: END },
      comparison: { startLocalDate: MONTH_AND_YEAR_BEFORE, endLocalDate: '2026-09-30' },
      // The five comments of 2025-10-30 lie before the eligibility year.
      annual: { status: 'below_ten', textReviewCount: 7 },
      coveredStartLocalDate: MONTH_AND_YEAR_BEFORE,
      reviews,
    })
  })

  it('keeps an overflowing selection’s exact dates when they hold ten comments', async () => {
    const selection = [
      ...rows('comment', 10, '2026-10-05'),
      ...rows('s', 900, END, false),
    ]
    const source = reader({
      [MONTH_AND_YEAR_BEFORE]: TOO_MANY,
      [MONTH]: complete(selection),
    })

    const result = selected(await selectInteractivePopulation(source, SCOPE, '30d'))

    expect(source.starts()).toEqual([MONTH_AND_YEAR_BEFORE, MONTH])
    expect(result).toMatchObject({
      window: '30d',
      selected: { startLocalDate: MONTH, endLocalDate: END },
      comparison: null,
      annual: { status: 'qualified', textReviewCount: null },
      coveredStartLocalDate: MONTH,
    })
    expect(result.reviews).toBe(selection)
  })

  it('asks the bounded year when the selection proves fewer than ten comments', async () => {
    const year = [...rows('month', 9, '2026-10-05'), ...rows('spring', 4, '2026-03-03')]
    const source = reader({
      [MONTH_AND_YEAR_BEFORE]: TOO_MANY,
      [MONTH]: complete([
        ...rows('month', 9, '2026-10-05'),
        ...rows('s', 900, END, false),
      ]),
      [YEAR]: complete(year),
    })

    const result = selected(await selectInteractivePopulation(source, SCOPE, '30d'))

    expect(source.starts()).toEqual([MONTH_AND_YEAR_BEFORE, MONTH, YEAR])
    // One snapshot, the year's, never the selection spliced onto it.
    expect(result.reviews).toBe(year)
    expect(result).toMatchObject({
      selected: { startLocalDate: MONTH, endLocalDate: END },
      comparison: null,
      annual: { status: 'qualified', textReviewCount: 13 },
      coveredStartLocalDate: YEAR,
    })
  })

  it('keeps the selection with eligibility unknown when the year cannot be read', async () => {
    for (const yearAnswer of [TOO_MANY, REFUSED]) {
      const selection = rows('month', 9, '2026-10-05')
      const source = reader({
        [MONTH_AND_YEAR_BEFORE]: TOO_MANY,
        [MONTH]: complete(selection),
        [YEAR]: yearAnswer,
      })

      const result = selected(await selectInteractivePopulation(source, SCOPE, '30d'))

      expect(source.starts()).toEqual([MONTH_AND_YEAR_BEFORE, MONTH, YEAR])
      expect(result.annual).toEqual({ status: 'unknown' })
      expect(result.comparison).toBeNull()
      expect(result.coveredStartLocalDate).toBe(MONTH)
      expect(result.reviews).toBe(selection)
    }
  })

  it('needs no second year read for a year-long selection', async () => {
    const source = reader({
      [TWO_YEARS]: TOO_MANY,
      [YEAR]: complete(rows('year', 9, '2026-02-02')),
    })

    const result = selected(await selectInteractivePopulation(source, SCOPE, '365d'))

    expect(source.starts()).toEqual([TWO_YEARS, YEAR])
    expect(result).toMatchObject({
      window: '365d',
      selected: { startLocalDate: YEAR, endLocalDate: END },
      comparison: null,
      annual: { status: 'below_ten', textReviewCount: 9 },
    })
  })

  it('says why a selection could not be read', async () => {
    const overflow = reader({ [MONTH_AND_YEAR_BEFORE]: TOO_MANY, [MONTH]: TOO_MANY })
    const refusedFirst = reader({ [MONTH_AND_YEAR_BEFORE]: REFUSED })
    const refusedSecond = reader({ [MONTH_AND_YEAR_BEFORE]: TOO_MANY, [MONTH]: REFUSED })

    expect(await selectInteractivePopulation(overflow, SCOPE, '30d')).toEqual({
      status: 'unavailable',
      reason: 'too_many_reviews',
    })
    expect(await selectInteractivePopulation(refusedFirst, SCOPE, '30d')).toEqual({
      status: 'unavailable',
      reason: 'source_unavailable',
    })
    expect(await selectInteractivePopulation(refusedSecond, SCOPE, '30d')).toEqual({
      status: 'unavailable',
      reason: 'source_unavailable',
    })
    expect(refusedFirst.starts()).toEqual([MONTH_AND_YEAR_BEFORE])
  })
})

describe('choosePopulation (Monday email)', () => {
  it('still reads two years automatically and claims the comparison', async () => {
    const source = reader({ [TWO_YEARS]: complete(rows('few', 12, '2026-06-01')) })

    expect(await choosePopulation(source, SCOPE, 'auto')).toMatchObject({
      window: '365d',
      startLocalDate: YEAR,
      coveredStartLocalDate: TWO_YEARS,
      hasBaseline: true,
      enough: true,
    })
  })

  it('still answers nothing when the bounded year cannot be read', async () => {
    const source = reader({
      [MONTH_AND_YEAR_BEFORE]: TOO_MANY,
      [MONTH]: complete(rows('month', 9, '2026-10-05')),
      [YEAR]: TOO_MANY,
    })

    expect(await choosePopulation(source, SCOPE, '30d')).toBeNull()
  })
})
