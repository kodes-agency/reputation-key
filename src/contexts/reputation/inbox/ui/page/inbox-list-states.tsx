import { CalendarClock, Inbox } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { Button } from '#/components/ui/button'
import type { ReviewSetUnavailable } from './inbox-search-schema'
import type { ReactNode } from 'react'
import { ClearFiltersButton } from '#/components/ui/clear-filters-button'
import { EmptyState } from '#/components/ui/empty-state'
import { RegionError } from '#/components/ui/region-error'
import type { InboxQueue } from '#/contexts/reputation/public-api'
import { inboxEmptyCopy } from './inbox-queues'

/**
 * The list pane is narrow, so an empty or a failed list is a compact panel, with a gutter
 * of its own so its dashed edge does not touch the pane. On a phone the panel stands where
 * the card of rows would: right under the bar, edge to edge with it.
 */
function PanelInList({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="p-4 max-md:px-3 max-md:pt-0 max-md:pb-3">{children}</div>
}

export function InboxListError({
  error,
  onRetry,
  isRetrying = false,
}: Readonly<{
  error: string | ReviewSetUnavailable
  onRetry: () => void
  isRetrying?: boolean
}>) {
  if (typeof error !== 'string') {
    return (
      <PanelInList>
        <EmptyState
          size="compact"
          tone="error"
          icon={CalendarClock}
          title={error.message}
          description="The date range, reviews or your access may have changed. Open Customer voice to check the latest figures."
          action={
            <Button asChild size="sm">
              <Link
                to="/properties/$propertyId/guests"
                params={{ propertyId: error.propertyId }}
                search={error.search}
              >
                Reopen Customer voice
              </Link>
            </Button>
          }
        />
      </PanelInList>
    )
  }
  return (
    <PanelInList>
      <RegionError
        size="compact"
        message={error}
        onRetry={onRetry}
        retrying={isRetrying}
      />
    </PanelInList>
  )
}

export function InboxListEmpty({
  queue,
  hasReplyStages,
  mayHaveOlder,
  isFiltered,
  searching,
  onClearFilters,
  feedbackAction,
}: Readonly<{
  queue: InboxQueue
  /** Reply stages are available; without them the reply queue reads "Open". */
  hasReplyStages: boolean
  /** Older Reviews may be open outside this list, so the title speaks of new ones. */
  mayHaveOlder: boolean
  isFiltered: boolean
  /** A search is among what narrowed the list, so Clear takes it away too. */
  searching: boolean
  onClearFilters: () => void
  /** What an empty To handle queue offers beside its explanation. */
  feedbackAction?: ReactNode
}>) {
  const copy = inboxEmptyCopy(queue, isFiltered, hasReplyStages, mayHaveOlder)
  return (
    <PanelInList>
      <EmptyState
        size="compact"
        icon={Inbox}
        title={copy.title}
        description={copy.description}
        // No match is recoverable: say how, as the Properties and Portals lists do.
        action={
          isFiltered ? (
            <ClearFiltersButton
              variant="outline"
              size="sm"
              searching={searching}
              onClear={onClearFilters}
            />
          ) : queue === 'feedback' ? (
            feedbackAction
          ) : undefined
        }
      />
    </PanelInList>
  )
}

/** The end of a list that leaves older Reviews out: where they are. */
export function InboxListOlderLine({
  onShowOlder,
}: Readonly<{ onShowOlder: () => void }>) {
  return (
    <p className="px-4 py-4 text-center text-sm text-muted-foreground">
      Older imported reviews are under{' '}
      <Button type="button" variant="link" size="inline" onClick={onShowOlder}>
        Older
      </Button>
      .
    </p>
  )
}
