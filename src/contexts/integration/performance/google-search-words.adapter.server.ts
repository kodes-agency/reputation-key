import {
  MAX_GOOGLE_SEARCH_KEYWORD_PAGES,
  type GoogleProviderCallAuthorization,
  type GoogleSearchKeywordCount,
  type GoogleSearchKeywordsSourcePort,
} from '../provider/contracts'
import type { GoogleAuthorizedProviderExecutor } from '../provider/google-client.port.server'
import { createGoogleCallError } from '../domain/google-call-error'
import { executeGoogleProviderRaw } from '../provider/google-client.server'
import { validateGoogleProviderSuffix } from '../provider/google-resource-suffix.server'
import { parseGoogleSearchKeywordsPage } from './google-search-words-parser.server'

const OPERATION = 'fetchPerformanceKeywords'
const LOCAL_MONTH = /^[0-9]{4}-(0[1-9]|1[0-2])$/

type FetchKeywordsInput = Parameters<GoogleSearchKeywordsSourcePort['fetchKeywords']>[0]

/**
 * One month of Search keywords: at most `MAX_GOOGLE_SEARCH_KEYWORD_PAGES`
 * pages, each a separate admitted request under the performance quota policy.
 * A page token left over after the last allowed page is not followed; the
 * report says `truncated` so the page can say "top N" instead of implying the
 * list is whole. The list is Google's, sorted by Google.
 */
export const createGoogleSearchWordsAdapter = (
  deps: Readonly<{
    executor: GoogleAuthorizedProviderExecutor
    nowMs?: () => number
  }>,
): Readonly<{
  fetchKeywords(
    input: FetchKeywordsInput,
    accessToken: string,
    authorization: GoogleProviderCallAuthorization,
  ): ReturnType<GoogleSearchKeywordsSourcePort['fetchKeywords']>
}> => {
  const nowMs = deps.nowMs ?? Date.now

  return Object.freeze({
    fetchKeywords: async (input, accessToken, authorization) => {
      if (
        !validateGoogleProviderSuffix(input.locationId) ||
        !LOCAL_MONTH.test(input.month)
      ) {
        throw createGoogleCallError(OPERATION, 'parse_error')
      }
      const keywords: GoogleSearchKeywordCount[] = []
      const seen = new Set<string>()
      let pageToken: string | null = null
      let truncated = false
      for (let page = 0; page < MAX_GOOGLE_SEARCH_KEYWORD_PAGES; page += 1) {
        const response = await executeGoogleProviderRaw({
          operation: OPERATION,
          descriptor: Object.freeze({
            routeKey: 'performance.keywords',
            accessToken,
            locationId: input.locationId,
            month: input.month,
            ...(pageToken === null ? {} : { pageToken }),
          }),
          authorization,
          executor: deps.executor,
          nowMs,
          ...(input.signal ? { signal: input.signal } : {}),
        })
        const parsed = parseGoogleSearchKeywordsPage({
          body: response.body,
          ...(input.signal ? { signal: input.signal } : {}),
        })
        for (const entry of parsed.keywords) {
          if (seen.has(entry.keyword))
            throw createGoogleCallError(OPERATION, 'parse_error')
          seen.add(entry.keyword)
          keywords.push(entry)
        }
        if (parsed.nextPageToken === null) break
        pageToken = parsed.nextPageToken
        truncated = page === MAX_GOOGLE_SEARCH_KEYWORD_PAGES - 1
      }
      return Object.freeze({
        month: input.month,
        keywords: Object.freeze(keywords),
        truncated,
      })
    },
  })
}
