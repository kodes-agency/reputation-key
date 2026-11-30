// A search words report for tests and stories. The Property is "Harborline Suites".
import type {
  GoogleSearchWordRowV1,
  PropertyGoogleSearchWordsReportV1,
} from '#/shared/google-contracts/google-search-words-contract'

export const SEARCH_WORDS_PROPERTY_NAME = 'Harborline Suites'

const row = (
  keyword: string,
  value: number | null,
  comparisonValue: number | null,
  comparisonThreshold: number | null = null,
): GoogleSearchWordRowV1 => ({
  keyword,
  value,
  threshold: value === null ? 15 : null,
  comparisonValue,
  comparisonThreshold: comparisonValue === null ? comparisonThreshold : null,
})

export const SEARCH_WORDS_ROWS: readonly GoogleSearchWordRowV1[] = [
  row('harborline suites', 180, 150),
  row('hotels near the harbor', 140, 138),
  row('boutique hotel boston', 96, 61),
  row('harborline', 72, 80),
  row('cheap hotel boston waterfront', 44, null, 15),
  row('hotel with parking boston', 31, 36),
  row('pet friendly hotels boston', 22, 9),
  row('where to stay near the aquarium', 17, null),
  row('harborline suites parking', null, 18),
  row('boston hotel deals', null, null),
  row('late checkout hotel', null, 15),
]

export function searchWordsReportFixture(
  overrides: Partial<PropertyGoogleSearchWordsReportV1> = {},
): PropertyGoogleSearchWordsReportV1 {
  return {
    contractVersion: 1,
    sourceLabel: 'Google Business Profile',
    retrievedAt: '2030-08-12T12:20:00.000Z',
    contentExpiresAt: '2030-08-12T12:35:00.000Z',
    contentTtlSeconds: 900,
    authorizationLease: {
      leaseRef: 'lease-words',
      expiresAt: '2030-08-12T12:20:30.000Z',
      ttlSeconds: 30,
      renewAfterMs: 10_000,
    },
    month: '2026-10',
    comparisonMonth: '2026-09',
    comparison: 'available',
    truncated: false,
    rows: SEARCH_WORDS_ROWS,
    ...overrides,
  }
}
