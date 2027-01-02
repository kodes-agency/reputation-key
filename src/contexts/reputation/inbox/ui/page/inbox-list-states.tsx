import { CalendarClock, Inbox } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { Button } from '#/components/ui/button'
import type { ReviewSetUnavailable } from './inbox-search-schema'
import type { ReactNode } from 'react'
import { ClearFiltersButton } from '#/components/ui/clear-filters-button'
import { EmptyState } from '#/components/ui/empty-state'
import { RegionError } from '#/components/ui/region-error'
import { Skeleton } from '#/components/ui/skeleton'
import type { InboxQueue } from '#/contexts/reputation/public-api'
import { inboxEmptyCopy } from './inbox-queues'

export function InboxListSkeleton() {
  return (
    <div>
      {Array.from({ length: 8 }).map((_, index) => (
        // Phone rows start on the 16px gutter and have no selection gutter at
        // rest, so the skeleton drops its leading square there too: rows would
        // otherwise jump from x=40 to x=16 when the data arrives.
        <div
          key={index}
          className="flex h-[78px] items-center gap-3 border-b px-3 py-3 max-md:px-4"
        >
          <Skeleton className="size-4 rounded max-md:hidden" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-3 w-16" />
        </div>
      ))}
    </div>
  )
}

// Both states sit in the list pane as a compact panel: the pane is narrow, and
// the panel needs a gutter of its own so its dashed edge does not touch the pane.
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
      <div className="p-4">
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
      </div>
    )
  }
  return (
    <div className="p-4">
      <RegionError
        size="compact"
        message={error}
        onRetry={onRetry}
        retrying={isRetrying}
      />
    </div>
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
    <div className="p-4">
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
    </div>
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
