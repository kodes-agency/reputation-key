import type {
  InboxSort,
  ReviewAspect,
  ReviewAspectPolarity,
  SourceType,
} from '#/contexts/reputation/public-api'
import type { InboxPriorityFilterValue } from './inbox-priority-filter'

import type { InboxSearchParams } from './inbox-search-schema'

export type InboxFilterValues = Readonly<{
  voice?: InboxSearchParams['voice']
  propertyId: string | undefined
  sourceType: SourceType | undefined
  ratingMin: number | undefined
  ratingMax: number | undefined
  attention: InboxPriorityFilterValue | undefined
  aspect: ReviewAspect | undefined
  polarity: ReviewAspectPolarity | undefined
  /** A Property issue of the v3 analysis, by id. */
  issue: string | undefined
  /** First and last Property-local day of the reviews shown (`YYYY-MM-DD`). */
  since: string | undefined
  until: string | undefined
  q: string | undefined
  sort: InboxSort | undefined
}>

export type InboxListFilterValues = Pick<
  InboxFilterValues,
  | 'sourceType'
  | 'ratingMin'
  | 'ratingMax'
  | 'attention'
  | 'aspect'
  | 'polarity'
  | 'issue'
  | 'since'
  | 'until'
>

export const CLEARED_INBOX_LIST_FILTERS: InboxListFilterValues = {
  sourceType: undefined,
  ratingMin: undefined,
  ratingMax: undefined,
  attention: undefined,
  aspect: undefined,
  polarity: undefined,
  issue: undefined,
  since: undefined,
  until: undefined,
}

export function countActiveInboxFilters(value: InboxListFilterValues): number {
  return (
    Number(value.sourceType !== undefined) +
    Number(value.ratingMin !== undefined || value.ratingMax !== undefined) +
    Number(value.attention !== undefined) +
    Number(value.aspect !== undefined) +
    Number(value.polarity !== undefined) +
    Number(value.issue !== undefined) +
    Number(value.since !== undefined || value.until !== undefined)
  )
}
