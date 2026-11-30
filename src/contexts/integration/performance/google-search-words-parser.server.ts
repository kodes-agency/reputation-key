import { z } from 'zod/v4'
import {
  MAX_GOOGLE_PERFORMANCE_DAILY_VALUE,
  MAX_GOOGLE_SEARCH_KEYWORD_LENGTH,
  MAX_GOOGLE_SEARCH_KEYWORDS_PER_PAGE,
  MAX_GOOGLE_SEARCH_KEYWORDS_RESPONSE_BYTES,
  type GoogleSearchKeywordCount,
} from '../provider/contracts'
import { createGoogleCallError } from '../domain/google-call-error'

const OPERATION = 'fetchPerformanceKeywords'
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
const INTEGER_VALUE = /^(0|[1-9][0-9]*)$/
const MAX_PAGE_TOKEN_LENGTH = 2_048
// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/

const insightsValueSchema = z.looseObject({
  value: z.string().optional(),
  threshold: z.string().optional(),
})
const keywordCountSchema = z.looseObject({
  searchKeyword: z.string(),
  insightsValue: insightsValueSchema,
})
const keywordsResponseSchema = z.looseObject({
  searchKeywordsCounts: z.array(keywordCountSchema).optional(),
  nextPageToken: z.string().optional(),
})

export type GoogleSearchKeywordsPage = Readonly<{
  keywords: readonly GoogleSearchKeywordCount[]
  /** Absent on the last page. */
  nextPageToken: string | null
}>

function parseCount(raw: string, malformed: () => never): number {
  if (!INTEGER_VALUE.test(raw)) return malformed()
  const exact = BigInt(raw)
  if (exact > BigInt(MAX_GOOGLE_PERFORMANCE_DAILY_VALUE)) return malformed()
  return Number(exact)
}

/**
 * Strict parser for one page of `searchkeywords/impressions/monthly`. A keyword
 * is lowercased, non-empty, bounded and free of control characters; its count
 * is either a canonical non-negative integer `value` or a positive `threshold`
 * (Google's "fewer than N"), never both and never neither. Anything else fails
 * the whole read. The body is zeroed on every path and no keyword text reaches
 * an error, a log or a trace.
 */
export function parseGoogleSearchKeywordsPage(
  input: Readonly<{ body: Uint8Array; signal?: AbortSignal }>,
): GoogleSearchKeywordsPage {
  const providerBodyBytes = input.body.byteLength
  const malformed = (): never => {
    throw createGoogleCallError(OPERATION, 'parse_error', { providerBodyBytes })
  }

  try {
    input.signal?.throwIfAborted()
    if (providerBodyBytes > MAX_GOOGLE_SEARCH_KEYWORDS_RESPONSE_BYTES) malformed()
    let decoded: unknown
    try {
      decoded = JSON.parse(utf8Decoder.decode(input.body))
    } catch {
      malformed()
    }
    input.signal?.throwIfAborted()
    const parsed = keywordsResponseSchema.safeParse(decoded)
    if (!parsed.success) return malformed()

    const rawCounts = parsed.data.searchKeywordsCounts ?? []
    if (rawCounts.length > MAX_GOOGLE_SEARCH_KEYWORDS_PER_PAGE) malformed()

    const seen = new Set<string>()
    const keywords: GoogleSearchKeywordCount[] = []
    for (const raw of rawCounts) {
      const keyword = raw.searchKeyword
      if (
        keyword.length === 0 ||
        keyword.length > MAX_GOOGLE_SEARCH_KEYWORD_LENGTH ||
        keyword !== keyword.trim() ||
        keyword !== keyword.toLowerCase() ||
        CONTROL_CHARACTERS.test(keyword) ||
        seen.has(keyword)
      ) {
        malformed()
      }
      seen.add(keyword)
      const { value, threshold } = raw.insightsValue
      if ((value === undefined) === (threshold === undefined)) malformed()
      if (value !== undefined) {
        keywords.push(
          Object.freeze({
            keyword,
            value: parseCount(value, malformed),
            threshold: null,
          }),
        )
        continue
      }
      const bound = parseCount(threshold ?? '', malformed)
      if (bound < 1) malformed()
      keywords.push(Object.freeze({ keyword, value: null, threshold: bound }))
    }

    const token = parsed.data.nextPageToken
    if (
      token !== undefined &&
      (token.length === 0 || token.length > MAX_PAGE_TOKEN_LENGTH)
    ) {
      malformed()
    }
    return Object.freeze({
      keywords: Object.freeze(keywords),
      nextPageToken: token ?? null,
    })
  } finally {
    input.body.fill(0)
  }
}
