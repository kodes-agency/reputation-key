import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GoogleImportCandidateResults } from './google-import-candidate-results'

const renderEmpty = (isSearching: boolean, hasMore: boolean) =>
  renderToStaticMarkup(
    createElement(GoogleImportCandidateResults, {
      candidates: [],
      selectedIds: new Set<string>(),
      isLoading: false,
      error: null,
      hasMore,
      onClearSearch: isSearching ? () => undefined : null,
      onToggleCandidate: () => undefined,
      onToggleLoaded: () => undefined,
    }),
  )

// What to do next depends on what is left to do: a search to clear, a page to load.
describe('GoogleImportCandidateResults without a location to show', () => {
  it.each([
    [
      'an account that holds none',
      false,
      false,
      'No locations in this account',
      'Choose another business account, or connect the Google account that manages your business.',
    ],
    [
      'a first page without any',
      false,
      true,
      'No locations so far',
      'Load more locations to see the rest.',
    ],
    ['a search', true, false, 'No locations match', 'Clear the search.'],
    [
      'a search before the last page',
      true,
      true,
      'No locations match',
      'Clear the search or load more locations.',
    ],
  ])('words %s', (_case, isSearching, hasMore, title, description) => {
    const html = renderEmpty(isSearching, hasMore)

    expect(html).toContain(`>${title}<`)
    expect(html).toContain(`>${description}<`)
    expect(html.includes('Clear search')).toBe(isSearching)
  })
})
