import { MapPinOff, SearchX } from 'lucide-react'
import type { ImportCandidateDto } from '#/contexts/integration/public-api'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { ClearFiltersButton } from '#/components/ui/clear-filters-button'
import { EmptyState } from '#/components/ui/empty-state'
import { GoogleImportCandidateList } from './google-import-candidate-list'
import { GoogleImportLoadingRows } from './google-import-loading-rows'

type Props = Readonly<{
  candidates: readonly ImportCandidateDto[]
  selectedIds: ReadonlySet<string>
  isLoading: boolean
  error: string | null
  /** Google has more pages of this account than the list shows. */
  hasMore: boolean
  /** Restart discovery; null when a restart cannot clear the failure. */
  onRecover?: (() => void) | null
  /** Clears the search that emptied the list; null while there is none to clear. */
  onClearSearch?: (() => void) | null
  onToggleCandidate: (candidate: ImportCandidateDto, checked: boolean) => void
  onToggleLoaded: (checked: boolean) => void
}>

/** Why no location is shown, and the next step that exists: a search to clear, a page to load. */
function nothingToShow(isSearching: boolean, hasMore: boolean) {
  if (isSearching) {
    return {
      title: 'No locations match',
      description: hasMore
        ? 'Clear the search or load more locations.'
        : 'Clear the search.',
    }
  }
  return hasMore
    ? {
        title: 'No locations so far',
        description: 'Load more locations to see the rest.',
      }
    : {
        title: 'No locations in this account',
        description:
          'Choose another business account, or connect the Google account that manages your business.',
      }
}

/**
 * The four mutually exclusive states of the location list: provider failure,
 * first load, nothing to show, and the list itself. Kept as early returns so the
 * branch order stays readable.
 */
export function GoogleImportCandidateResults({
  candidates,
  selectedIds,
  isLoading,
  error,
  hasMore,
  onRecover = null,
  onClearSearch = null,
  onToggleCandidate,
  onToggleLoaded,
}: Props) {
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Locations unavailable</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>{error}</p>
          {onRecover ? (
            // An expired discovery handle cannot be cleared by waiting or by
            // clicking the same account again, so the surface that reports it
            // owns the restart.
            <Button type="button" variant="outline" size="sm" onClick={onRecover}>
              Rediscover locations
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    )
  }
  if (isLoading) {
    return <GoogleImportLoadingRows label="Loading Google locations" />
  }
  if (candidates.length === 0) {
    return (
      <EmptyState
        size="compact"
        icon={onClearSearch ? SearchX : MapPinOff}
        {...nothingToShow(onClearSearch !== null, hasMore)}
        action={
          onClearSearch ? (
            // The list has a search and no filters: it says what it takes away.
            <ClearFiltersButton
              variant="outline"
              searching
              filters={false}
              onClear={onClearSearch}
            />
          ) : undefined
        }
      />
    )
  }
  return (
    <GoogleImportCandidateList
      candidates={candidates}
      selectedIds={selectedIds}
      onToggleCandidate={onToggleCandidate}
      onToggleLoaded={onToggleLoaded}
    />
  )
}
