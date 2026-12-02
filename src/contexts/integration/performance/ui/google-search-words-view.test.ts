import { describe, expect, it } from 'vitest'
import type {
  GoogleSearchWordRowV1,
  PropertyGoogleSearchWordsReportV1,
} from '#/shared/google-contracts/google-search-words-contract'
import {
  SEARCH_WORDS_AREA_TERMS,
  SEARCH_WORDS_PROPERTY_NAME,
  SEARCH_WORDS_ROWS,
  searchWordsReportFixture,
} from './google-search-words-fixtures'
import {
  searchWordsMonthFor,
  searchWordsMonthLabel,
  searchWordsView,
  type SearchWordsView,
} from './google-search-words-view'

type GroupsView = Extract<SearchWordsView, { kind: 'groups' }>

const build = (
  overrides: Partial<PropertyGoogleSearchWordsReportV1> = {},
  options: Readonly<{
    periodKey?: string
    confirmedThrough?: string
    family?: 'lodging' | 'food_drink' | 'beauty_wellness' | null
  }> = {},
): SearchWordsView =>
  searchWordsView({
    report: searchWordsReportFixture(overrides),
    propertyName: SEARCH_WORDS_PROPERTY_NAME,
    areaTerms: SEARCH_WORDS_AREA_TERMS,
    family: options.family === undefined ? 'lodging' : options.family,
    periodKey: options.periodKey ?? '28d',
    confirmedThrough: options.confirmedThrough ?? '2026-11-20',
  })

function groupsView(
  overrides: Partial<PropertyGoogleSearchWordsReportV1> = {},
  options: Parameters<typeof build>[1] = {},
): GroupsView {
  const view = build(overrides, options)
  if (view.kind !== 'groups') throw new Error(`expected groups, got ${view.kind}`)
  return view
}

const alone = (rows: readonly GoogleSearchWordRowV1[] = SEARCH_WORDS_ROWS) => ({
  comparison: 'off' as const,
  comparisonMonth: null,
  comparisonOnlyRows: [],
  rows: rows.map((row) => ({ ...row, comparisonValue: null, comparisonThreshold: null })),
})

const group = (view: GroupsView, id: string) => view.groups.find((line) => line.id === id)

describe('the groups', () => {
  it('puts each search where its words say, with Other always listed', () => {
    const view = groupsView()
    expect(view.groups.map((line) => line.label)).toEqual([
      'Your name',
      'Your area',
      'Something specific',
      'Kind of place',
      'Other',
    ])
    // harborline suites 180 + harborline 72
    expect(group(view, 'name')?.value).toBe('252')
    // boutique hotel boston 96
    expect(group(view, 'area')?.value).toBe('96')
    // waterfront 44, parking 31, pets 22
    expect(group(view, 'want')?.value).toBe('97')
    // hotels near the harbor 140, where to stay near the aquarium 17
    expect(group(view, 'kind')?.value).toBe('157')
    expect(group(view, 'other')?.value).toBe('0')
  })

  it('names what was asked for, most people first', () => {
    expect(group(groupsView(), 'want')?.line).toBe('the water, parking or charging, pets')
  })

  it('gives Kind of place and Other a description, not example phrases', () => {
    const view = groupsView()
    expect(group(view, 'kind')?.line).toMatch(/kind of place/)
    expect(group(view, 'other')?.line).toMatch(/Other places/)
  })

  it('weighs each group as a share "of counted"', () => {
    expect(group(groupsView(), 'name')?.share).toBe('42% of counted')
  })

  it('has only name, area and Other for a business with no word list', () => {
    const view = groupsView({}, { family: null })
    expect(group(view, 'want')).toBeUndefined()
    expect(group(view, 'kind')).toBeUndefined()
    // every search that names Boston is area, with or without a want or a kind
    expect(group(view, 'area')?.value).toBe('193')
  })
})

describe('the answer and the people counted', () => {
  it('says "most" only when the hidden phrases cannot flip it', () => {
    const view = groupsView()
    expect(view.answer).toBe('Most found you without your name')
    expect(view.hint).toBe(
      'Of the 602 counted (someone who typed two phrases is in both), 58% don’t seem to use your name. 3 more phrases were too small to list. Whatever those small phrases hold, your name stays under 45%. The biggest group of those asked for a kind of place.',
    )
  })

  it('claims no "most" when the hidden tail could move the share across half', () => {
    const rows: GoogleSearchWordRowV1[] = [
      {
        keyword: 'harborline suites',
        value: 50,
        threshold: null,
        comparisonValue: null,
        comparisonThreshold: null,
      },
      {
        keyword: 'hotels near the harbor',
        value: 48,
        threshold: null,
        comparisonValue: null,
        comparisonThreshold: null,
      },
      {
        keyword: 'hotels in boston',
        value: 20,
        threshold: null,
        comparisonValue: null,
        comparisonThreshold: null,
      },
      {
        keyword: 'inns near the harbor',
        value: 20,
        threshold: null,
        comparisonValue: null,
        comparisonThreshold: null,
      },
      {
        keyword: 'harborline',
        value: 18,
        threshold: null,
        comparisonValue: null,
        comparisonThreshold: null,
      },
      ...Array.from({ length: 12 }, (_, index) => ({
        keyword: `harborline suites extra ${index}`,
        value: null,
        threshold: 15,
        comparisonValue: null,
        comparisonThreshold: null,
      })),
    ]
    const view = groupsView({ ...alone(rows) })
    expect(view.answer).toBe(
      'Google counted people for 5 phrases; 12 more were too small to list',
    )
    expect(view.hint).toMatch(/so there is no “most” to claim/)
  })

  it('says what the coverage is, with N read from the rows', () => {
    expect(groupsView().coverage).toBe(
      'Google counted people for 8 phrases, 602 in all; someone who typed two is in both. 3 more phrases had fewer than 15 people each.',
    )
    const rows = SEARCH_WORDS_ROWS.map((row) =>
      row.threshold === null ? row : { ...row, threshold: 10 },
    )
    expect(groupsView({ ...alone(rows) }).coverage).toMatch(/fewer than 10 people each/)
  })

  it('never says "searches" for a sum of people', () => {
    const view = groupsView()
    expect(`${view.answer} ${view.hint} ${view.coverage} ${view.caption}`).not.toMatch(
      /searches Google counted|total of people/,
    )
    expect(view.caption).toMatch(/A person who typed two phrases is in both/)
  })

  it('counts phrases for a quiet profile, and says so, adding the people Google counted', () => {
    const quiet = SEARCH_WORDS_ROWS.filter(
      (row) => row.value === null || row.value > 100,
    ).slice(0, 5)
    const view = groupsView({ ...alone(quiet) })
    expect(view.answer).toMatch(/phrases/)
    expect(view.hint).toMatch(
      /Google gave a count for only 2 phrases; 3 more had fewer than 15 people each/,
    )
    expect(view.hint).toMatch(/So the groups count phrases, not people/)
    expect(view.hint).toMatch(
      /Of the 320 counted \(someone who typed two phrases is in both\), 180 seem to use your name/,
    )
    expect(view.groups[0]?.unit).toBe('phrases')
    expect(view.groups[0]?.share).toMatch(/of phrases$/)
  })

  it('says Google is starting to list searches when none has a count', () => {
    const none = SEARCH_WORDS_ROWS.filter((row) => row.value === null)
    const view = groupsView({ ...alone(none) })
    expect(view.answer).toBe('Google is starting to list your searches')
    expect(view.hint).toMatch(
      /each searched by fewer than 15 people, so there are no counts yet/,
    )
  })

  it('says so when Google listed nothing', () => {
    const view = build({ rows: [], comparisonOnlyRows: [] })
    expect(view).toMatchObject({
      kind: 'empty',
      answer: 'Google listed no search words for October 2026',
    })
  })
})

describe('a list cut at the cap', () => {
  const cut = () => groupsView({ truncated: true })

  it('claims no share and says only what RepKey read', () => {
    const view = cut()
    expect(view.answer).toBe('RepKey read the first 11 phrases Google sent')
    expect(view.hint).toMatch(/does not say in what order/)
    expect(view.bar).toEqual([])
    expect(view.groups.every((line) => line.share === '')).toBe(true)
    expect(view.coverage).toMatch(/RepKey read the first 11 phrases Google sent/)
    expect(view.coverage).not.toMatch(/Google sent no more than this/)
  })

  it('draws no change and says the comparison would be unfair', () => {
    const view = cut()
    expect(view.compare?.lead).toMatch(
      /cut at 11 phrases, so a comparison with September would be unfair/,
    )
    expect(view.groups.every((line) => line.change === null)).toBe(true)
    expect(view.news).toEqual([])
  })
})

describe('Compare on', () => {
  it('draws each group change over the phrases counted in both months, and says so', () => {
    const view = groupsView()
    // six phrases counted both months: 541 people now against 474
    expect(view.compare?.lead).toBe(
      'On the 6 phrases counted in both months: 541 people now against 474 in September:',
    )
    expect(view.changesNote).toMatch(/only the 6 phrases counted in both months/)
    const name = group(view, 'name')?.change
    expect(name).toMatchObject({
      kind: 'change',
      change: { current: 252, comparison: 230 },
    })
  })

  it('says "no phrase counted both months" for a group with none', () => {
    expect(group(groupsView(), 'other')?.change).toEqual({
      kind: 'none',
      text: 'no phrase counted both months',
    })
  })

  it('draws the month before as a thinner bar that includes searches only it listed', () => {
    const view = groupsView()
    expect(view.barBefore).not.toBeNull()
    const before = (id: string) =>
      view.barBefore?.find((segment) => segment.id === id)?.weight
    // last month: "harborline restaurant" (20) is only in the month before and "harborline suites parking" (18) was counted then
    expect(before('name')).toBe(268)
    expect(before('area')).toBe(61)
  })

  it('has "New in" and "Moved most" for a tap, new meaning not counted last month', () => {
    const news = groupsView().news
    expect(news.map((line) => line.title)).toEqual([
      'New in October',
      'Was under the line',
      'Moved most',
    ])
    expect(news[0]?.items.map((item) => item.keyword)).toEqual([
      'where to stay near the aquarium',
    ])
    expect(news[0]?.items[0]?.figure).toBe('17 · new')
    expect(news[1]?.items.map((item) => item.keyword)).toEqual([
      'cheap hotel boston waterfront',
    ])
    expect(news[1]?.items[0]?.figure).toBe('44 · was fewer than 15')
    // boutique hotel boston 61 → 96 and pet friendly hotels boston 9 → 22 are past ordinary ups and downs
    expect(news[2]?.items.map((item) => item.keyword)).toEqual([
      'boutique hotel boston',
      'pet friendly hotels boston',
    ])
  })

  it('says "not in the first N last month" when the month before was cut', () => {
    const view = groupsView({ comparison: 'partial' })
    const arrivals = view.news.find((line) => line.title.startsWith('New in'))
    expect(arrivals?.title).toBe("New in October, not in September's first 11")
    expect(arrivals?.items.map((item) => item.figure)).toContain(
      '17 · not in the first 11 last month',
    )
    expect(view.comparisonCut).toMatch(/September's list was cut at 11 phrases/)
    expect(view.barBefore).toBeNull()
    expect(
      view.list
        .flatMap((entry) => entry.counted)
        .some((row) => row.was === 'not in the first 11 last month'),
    ).toBe(true)
  })

  it('says what is missing when the month before has nothing or failed', () => {
    expect(groupsView({ comparison: 'no_figures' }).compare?.lead).toBe(
      'Google has no search words for September 2026, so there is nothing to compare with.',
    )
    expect(groupsView({ comparison: 'unavailable' }).compare?.lead).toBe(
      'September 2026 could not be read just now, so there is no comparison.',
    )
  })

  it('says nothing about a comparison when it is off', () => {
    const view = groupsView({ ...alone() })
    expect(view.compare).toBeNull()
    expect(view.barBefore).toBeNull()
    expect(view.news).toEqual([])
    expect(view.changesNote).toBeNull()
    expect(view.groups.every((line) => line.change === null)).toBe(true)
  })
})

describe('every search, grouped', () => {
  it('lists counts with what they were, then the small ones', () => {
    const list = groupsView().list
    const name = list.find((entry) => entry.id === 'name')
    expect(name?.counted.map((row) => [row.keyword, row.value, row.was])).toEqual([
      ['harborline suites', 180, 'was 150'],
      ['harborline', 72, 'was 80'],
    ])
    expect(name?.small).toEqual(['harborline suites parking'])
    expect(name?.smallLabel).toBe('fewer than 15 people each')
  })
})

describe('an early month', () => {
  it('says the month is not in yet on the first days, with a switch to the month before', () => {
    // Dec 2: the page is on November, nothing listed
    const view = build(
      {
        month: '2026-11',
        comparisonMonth: null,
        comparison: 'off',
        rows: [],
        comparisonOnlyRows: [],
      },
      { periodKey: '2026-11', confirmedThrough: '2026-12-01' },
    )
    expect(view).toMatchObject({
      kind: 'not_in_yet',
      answer: "November's search words aren't in from Google yet (up to 5 days)",
      switchTo: { month: '2026-10', label: 'October 2026' },
    })
  })

  it('holds on Dec 1 too, when yesterday is still November', () => {
    const view = build(
      { month: '2026-11', rows: [], comparisonOnlyRows: [] },
      { periodKey: '2026-11', confirmedThrough: '2026-11-30' },
    )
    expect(view.kind).toBe('not_in_yet')
  })

  it('says nothing is wrong after the fifth day: the profile simply has none', () => {
    const view = build(
      { month: '2026-11', rows: [], comparisonOnlyRows: [] },
      { periodKey: '2026-11', confirmedThrough: '2026-12-05' },
    )
    expect(view).toMatchObject({
      kind: 'empty',
      answer: 'Google listed no search words for November 2026',
    })
  })

  it('shows the month before with a switch when the page is on a preset', () => {
    const view = groupsView(
      { month: '2026-10' },
      { periodKey: '28d', confirmedThrough: '2026-12-01' },
    )
    expect(view.early).toEqual({
      text: "November's search words aren't in from Google yet (up to 5 days).",
      switchTo: { month: '2026-10', label: 'October 2026' },
    })
  })

  it('says nothing about an early month when the page is already on the month shown', () => {
    const view = groupsView(
      { month: '2026-10' },
      { periodKey: '2026-10', confirmedThrough: '2026-12-01' },
    )
    expect(view.early).toBeNull()
  })
})

describe('the month line', () => {
  it('says search words come monthly, whatever the period', () => {
    expect(groupsView().monthLine).toBe(
      'October 2026. Google sends search words once a month, whatever the period.',
    )
  })

  it('drops "whatever the period" when the period is that month', () => {
    expect(groupsView({}, { periodKey: '2026-10' }).monthLine).toBe(
      'October 2026. Google sends search words once a month.',
    )
  })
})

describe('searchWordsMonthFor', () => {
  it('asks for a whole month already behind today', () => {
    expect(searchWordsMonthFor('2026-10', '2026-11-29')).toBe('2026-10')
  })

  it('asks for the latest when the month is in progress or the period is a preset', () => {
    expect(searchWordsMonthFor('2026-11', '2026-11-29')).toBeUndefined()
    expect(searchWordsMonthFor('28d', '2026-11-29')).toBeUndefined()
  })

  it('asks for the month that ended yesterday on the 1st, not for the latest', () => {
    expect(searchWordsMonthFor('2026-11', '2026-11-30')).toBe('2026-11')
  })
})

describe('searchWordsMonthLabel', () => {
  it('names the month', () => {
    expect(searchWordsMonthLabel('2026-03')).toBe('March 2026')
  })
})

describe('quiet profiles and small counts', () => {
  const counted = (
    keyword: string,
    value: number,
    comparisonValue: number | null = null,
  ) => ({
    keyword,
    value,
    threshold: null,
    comparisonValue,
    comparisonThreshold: null,
  })
  const quiet = [
    counted('harborline suites', 100, 90),
    counted('harborline', 50, 40),
    counted('late checkout hotel', 20, 10),
    counted('boston hotel deals', 10, 8),
  ]

  it('says "most" only for more than half of the phrases', () => {
    const view = groupsView({ ...alone(quiet) })
    expect(view.answer).toBe('The biggest group of phrases used your name')
  })

  it('does not set phrases listed against a month cut at the cap', () => {
    const view = groupsView({
      rows: quiet,
      comparison: 'partial',
      comparisonOnlyRows: [],
    })
    expect(view.compare?.change).toBeNull()
    expect(view.compare?.lead).toMatch(/September's list was cut at/)
  })

  it('names no people total in the headline, and puts a count with its bound the right way round', () => {
    const view = groupsView()
    expect(`${view.answer} ${view.hint}`).not.toMatch(/Even at their|people Google/)
  })

  it('formats thousands of small phrases and reads a missing threshold plainly', () => {
    const rows = [
      ...SEARCH_WORDS_ROWS.filter((row) => row.value !== null),
      ...Array.from({ length: 1204 }, (_, index) => ({
        keyword: `small ${index}`,
        value: null,
        threshold: null,
        comparisonValue: null,
        comparisonThreshold: null,
      })),
    ]
    const view = groupsView({ ...alone(rows) })
    expect(view.hint).toMatch(/1,204 more phrases were too small to list/)
    expect(view.coverage).toMatch(/1,204 more phrases had too few to list\./)
    expect(view.coverage).not.toMatch(/people each/)
  })
})
