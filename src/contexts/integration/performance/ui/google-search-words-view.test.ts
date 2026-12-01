import { describe, expect, it } from 'vitest'
import type { PropertyGoogleSearchWordsReportV1 } from '#/shared/google-contracts/google-search-words-contract'
import {
  SEARCH_WORDS_PROPERTY_NAME,
  SEARCH_WORDS_ROWS,
  searchWordsReportFixture,
} from './google-search-words-fixtures'
import {
  searchWordsMonthFor,
  searchWordsMonthLabel,
  searchWordsView,
} from './google-search-words-view'

const view = (
  overrides: Partial<PropertyGoogleSearchWordsReportV1> = {},
  periodKey = '28d',
) =>
  searchWordsView(
    searchWordsReportFixture(overrides),
    SEARCH_WORDS_PROPERTY_NAME,
    periodKey,
  )

describe('searchWordsView answer', () => {
  it('counts the searches with a count that do not seem to use the name', () => {
    // Eight counts; "harborline suites" and "harborline" seem to use the name.
    expect(view().answer).toBe(
      "6 of the 8 searches with a count don't seem to use your name",
    )
  })

  it('says one search with a count in the singular', () => {
    const answer = view({ rows: [SEARCH_WORDS_ROWS[1]!, SEARCH_WORDS_ROWS[9]!] }).answer
    expect(answer).toBe("1 of the 1 search with a count doesn't seem to use your name")
  })

  it("names Google's line when no search reached a count", () => {
    expect(view({ rows: SEARCH_WORDS_ROWS.filter((r) => r.value === null) }).answer).toBe(
      'No search word was made 15 or more times',
    )
  })

  it('says so when Google listed nothing', () => {
    const empty = view({ rows: [] })
    expect(empty.empty).toBe(true)
    expect(empty.answer).toBe('Google listed no search words for October 2026')
  })
})

describe('searchWordsView rows', () => {
  it('keeps the report order: counts largest first, "fewer than" last', () => {
    const rows = view().rows
    expect(rows[0]?.keyword).toBe('harborline suites')
    expect(rows[1]?.keyword).toBe('hotels near the harbor')
    const firstThreshold = rows.findIndex((r) => r.now.text.startsWith('fewer'))
    expect(rows.slice(firstThreshold).every((r) => r.now.text.startsWith('fewer'))).toBe(
      true,
    )
  })

  it('words a threshold as "fewer than N"', () => {
    expect(view().rows.at(-1)?.now.text).toBe('fewer than 15')
  })

  it('gives a count change, flagging small moves as noise', () => {
    const rows = view().rows
    expect(rows.find((r) => r.keyword === 'boutique hotel boston')?.change).toMatchObject(
      { diff: 35, noise: false },
    )
    expect(
      rows.find((r) => r.keyword === 'hotels near the harbor')?.change,
    ).toMatchObject({ diff: 2, noise: true })
  })

  it('says what a "fewer than" row was when the month before gave a count', () => {
    const row = view().rows.find(
      (r) => r.now.text.startsWith('fewer') && r.before && !r.before.soft,
    )
    expect(row).toBeDefined()
    expect(row?.change).toBeNull()
    expect(row?.note).toBe(`was ${row?.before?.text}`)
    expect(row?.spoken).toContain(`was ${row?.before?.text}`)
  })

  it('marks "fewer than" figures soft, counts solid', () => {
    const rows = view().rows
    expect(rows.at(-1)?.now.soft).toBe(true)
    expect(rows[0]?.now.soft).toBe(false)
  })

  it('words the caption and legend in searches, not people', () => {
    const v = view()
    expect(v.caption).toBe('Searches that showed your profile in October 2026')
    expect(v.caption).not.toMatch(/people/i)
  })

  it('notes what a count was when the month before only said "fewer than"', () => {
    const row = view().rows.find((r) => r.keyword === 'cheap hotel boston waterfront')
    expect(row?.change).toBeNull()
    expect(row?.note).toBe('was fewer than 15')
  })

  it('notes a search the month before did not list', () => {
    const row = view().rows.find((r) => r.keyword === 'where to stay near the aquarium')
    expect(row?.note).toBe('not listed in September 2026')
  })

  it('draws no before bars when the month before has no figures', () => {
    const v = view({ comparison: 'no_figures' })
    expect(v.comparisonLabel).toBeNull()
    expect(v.rows.every((r) => r.before === null && r.note === null)).toBe(true)
    expect(v.notes[0]).toMatch(/no search words for September 2026/)
  })

  it('does not call a search new when the month before was cut at the cap', () => {
    const row = view({ comparison: 'partial' }).rows.find(
      (r) => r.keyword === 'where to stay near the aquarium',
    )
    expect(row?.note).toBeNull()
  })

  it('keeps every bar inside its track and visible', () => {
    for (const r of view().rows) {
      expect(r.nowWidth).toBeGreaterThanOrEqual(0.6)
      expect(r.nowWidth).toBeLessThanOrEqual(80)
    }
  })

  it('marks searches that seem to use the name', () => {
    const used = view()
      .rows.filter((r) => r.usesName)
      .map((r) => r.keyword)
    expect(used).toEqual(['harborline suites', 'harborline', 'harborline suites parking'])
  })
})

describe('searchWordsView with comparing off', () => {
  const alone = () =>
    view({
      comparison: 'off',
      comparisonMonth: null,
      rows: SEARCH_WORDS_ROWS.map((row) => ({
        ...row,
        comparisonValue: null,
        comparisonThreshold: null,
      })),
    })

  it('lists the month with no before bars, changes, notes or comparison month', () => {
    const words = alone()
    expect(words.comparisonLabel).toBeNull()
    expect(words.notes).toEqual([])
    expect(words.rows.length).toBeGreaterThan(0)
    for (const row of words.rows) {
      expect(row.before).toBeNull()
      expect(row.change).toBeNull()
      expect(row.note).toBeNull()
    }
  })
})

describe('searchWordsView month lines', () => {
  it('says search words come monthly, whatever the period', () => {
    expect(view().monthLine).toBe(
      'October 2026. Google sends search words once a month, whatever the period.',
    )
  })

  it('drops "whatever the period" when the period is that month', () => {
    expect(view({}, '2026-10').monthLine).toBe(
      'October 2026. Google sends search words once a month.',
    )
  })

  it('says "top N" when the list was cut at the cap', () => {
    expect(view({ truncated: true }).notes.join(' ')).toMatch(/^Top 11:/)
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
})

describe('searchWordsMonthLabel', () => {
  it('names the month', () => {
    expect(searchWordsMonthLabel('2026-03')).toBe('March 2026')
  })
})
