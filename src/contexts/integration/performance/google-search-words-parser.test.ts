import { describe, expect, it } from 'vitest'
import {
  MAX_GOOGLE_PERFORMANCE_DAILY_VALUE,
  MAX_GOOGLE_SEARCH_KEYWORD_LENGTH,
  MAX_GOOGLE_SEARCH_KEYWORDS_PER_PAGE,
} from '../provider/contracts'
import { isGoogleCallError } from '../domain/google-call-error'
import { parseGoogleSearchKeywordsPage } from './google-search-words-parser.server'

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const entry = (searchKeyword: unknown, insightsValue: unknown) => ({
  searchKeyword,
  insightsValue,
})

function parse(response: unknown) {
  const body = encode(response)
  return { body, result: parseGoogleSearchKeywordsPage({ body }) }
}

function expectParseError(response: unknown) {
  const body = encode(response)
  let thrown: unknown
  try {
    parseGoogleSearchKeywordsPage({ body })
  } catch (error) {
    thrown = error
  }
  expect(isGoogleCallError(thrown) && thrown.kind === 'parse_error').toBe(true)
  expect(String(thrown)).not.toContain('secret keyword')
  expect(body.every((byte) => byte === 0)).toBe(true)
}

describe('Google search keywords parser', () => {
  it('reads values and thresholds, keeps order, and zeroes the body', () => {
    const { body, result } = parse({
      searchKeywordsCounts: [
        entry('hotel near me', { value: '120' }),
        entry('café', { threshold: '15' }),
        entry('zero', { value: '0' }),
      ],
      nextPageToken: 'next',
      ignoredAdditiveField: true,
    })
    expect(result).toEqual({
      keywords: [
        { keyword: 'hotel near me', value: 120, threshold: null },
        { keyword: 'café', value: null, threshold: 15 },
        { keyword: 'zero', value: 0, threshold: null },
      ],
      nextPageToken: 'next',
    })
    expect(body.every((byte) => byte === 0)).toBe(true)
  })

  it('accepts Google-lowercased non-ASCII keywords', () => {
    const { result } = parse({
      searchKeywordsCounts: [
        entry('i\u0307stanbul otel', { value: '3' }),
        entry('\u03c3\u03bf\u03c6\u03cc\u03c2 \u03c2', { value: '2' }),
      ],
    })
    expect(result.keywords.map((k) => k.keyword)).toEqual([
      'i\u0307stanbul otel',
      '\u03c3\u03bf\u03c6\u03cc\u03c2 \u03c2',
    ])
  })

  it('accepts an empty page without a token', () => {
    expect(parse({}).result).toEqual({ keywords: [], nextPageToken: null })
  })

  it('accepts the exact count bound and the page and length caps', () => {
    const keywords = Array.from({ length: MAX_GOOGLE_SEARCH_KEYWORDS_PER_PAGE }, (_, i) =>
      entry(`k${i}`, { value: String(MAX_GOOGLE_PERFORMANCE_DAILY_VALUE) }),
    )
    keywords[0] = entry('a'.repeat(MAX_GOOGLE_SEARCH_KEYWORD_LENGTH), { value: '1' })
    expect(parse({ searchKeywordsCounts: keywords }).result.keywords).toHaveLength(
      MAX_GOOGLE_SEARCH_KEYWORDS_PER_PAGE,
    )
  })

  it.each([
    [
      'both value and threshold',
      entry('secret keyword', { value: '1', threshold: '15' }),
    ],
    ['neither value nor threshold', entry('secret keyword', {})],
    ['a numeric value', entry('secret keyword', { value: 3 })],
    ['a leading-zero value', entry('secret keyword', { value: '03' })],
    ['a negative value', entry('secret keyword', { value: '-1' })],
    ['a fractional value', entry('secret keyword', { value: '1.5' })],
    [
      'an over-bound value',
      entry('secret keyword', { value: String(MAX_GOOGLE_PERFORMANCE_DAILY_VALUE + 1) }),
    ],
    ['a zero threshold', entry('secret keyword', { threshold: '0' })],
    ['a non-integer threshold', entry('secret keyword', { threshold: '<15' })],
    ['an upper-case keyword', entry('Secret keyword', { value: '1' })],
    ['an empty keyword', entry('', { value: '1' })],
    ['a padded keyword', entry(' secret keyword', { value: '1' })],
    ['a control character', entry('secret\u0000keyword', { value: '1' })],
    [
      'an over-long keyword',
      entry('s'.repeat(MAX_GOOGLE_SEARCH_KEYWORD_LENGTH + 1), { value: '1' }),
    ],
    ['a missing insightsValue', { searchKeyword: 'secret keyword' }],
    ['a non-string keyword', entry(7, { value: '1' })],
  ])('fails the read on %s', (_name, bad) => {
    expectParseError({ searchKeywordsCounts: [entry('fine', { value: '1' }), bad] })
  })

  it('fails the read on a duplicate keyword', () => {
    expectParseError({
      searchKeywordsCounts: [entry('dup', { value: '1' }), entry('dup', { value: '2' })],
    })
  })

  it('fails the read on more entries than the page cap', () => {
    expectParseError({
      searchKeywordsCounts: Array.from(
        { length: MAX_GOOGLE_SEARCH_KEYWORDS_PER_PAGE + 1 },
        (_, i) => entry(`k${i}`, { value: '1' }),
      ),
    })
  })

  it('fails the read on a bad token, bad JSON and a wrong shape', () => {
    expectParseError({ nextPageToken: '' })
    expectParseError({ nextPageToken: 'x'.repeat(2_049) })
    expectParseError({ searchKeywordsCounts: 'nope' })
    const body = new TextEncoder().encode('{not json')
    expect(() => parseGoogleSearchKeywordsPage({ body })).toThrow(/parse_error/)
    expect(body.every((byte) => byte === 0)).toBe(true)
  })

  it('fails the read on an oversized body', () => {
    const body = new Uint8Array(1024 * 1024 + 1)
    expect(() => parseGoogleSearchKeywordsPage({ body })).toThrow(/parse_error/)
  })
})
