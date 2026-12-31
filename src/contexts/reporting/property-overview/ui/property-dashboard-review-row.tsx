import { Link } from '@tanstack/react-router'
import { Stars, ReplyStatusBadge } from './property-dashboard-helpers'
import type { RecentReview } from '#/contexts/reporting/public-api'
import { formatDate } from '#/shared/format/format'
import { ROW_LINK_SURFACE } from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'

/**
 * Format a review date, or render nothing when it is not a real instant.
 *
 * `reviewedAt` is typed `Date`, and for a while it was not one: Review's
 * serving read selected the column through a raw `sql` template, which decodes
 * nothing, so the row carried the database driver's text for the timestamp.
 * `Intl.DateTimeFormat#format` throws `RangeError: Invalid time value` on a
 * value that is not an instant. That threw during render, so the whole
 * property page died rather than one row losing its date — which is what the
 * e2e error gate caught on /properties/$id. The read returns a Date now
 * (`reputation/reviews/serving-stats.server.ts`); this guard stays, because
 * `formatDate` answers null for anything that is not a real instant.
 */
export function formatReviewedAt(value: Date): string | null {
  return formatDate(value)
}

/**
 * Where a recent review opens: its own Inbox item, for a reader who has one,
 * else the Property's Inbox. The link used to carry `reviewId`, a key the Inbox
 * does not read (it opens an item by `itemId`, the Inbox item's id, which is not
 * the review's), so every row landed on the default queue with nothing open.
 */
export function reviewRowSearch(
  review: Pick<RecentReview, 'inboxItemId'>,
  propertyId: string,
): Readonly<{ propertyId: string; itemId?: string }> {
  return review.inboxItemId ? { propertyId, itemId: review.inboxItemId } : { propertyId }
}

/**
 * The whole row is the link. It used to be inert, with a single "View all"
 * above the list — so the five reviews a manager most wants to open were the
 * only things on the page that could not be clicked (redesign row 4).
 */
export function ReviewRow({
  review,
  propertyId,
}: Readonly<{ review: RecentReview; propertyId: string }>) {
  return (
    <Link
      to="/inbox"
      search={reviewRowSearch(review, propertyId)}
      className={cn(
        'flex min-h-11 min-w-0 items-center gap-2 rounded-lg border p-3 sm:gap-4',
        ROW_LINK_SURFACE,
      )}
    >
      <span className="flex flex-col items-center gap-1">
        <span className="text-lg font-semibold">{review.rating}</span>
        <Stars rating={review.rating} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm wrap-anywhere">{review.snippet}</span>
        {formatReviewedAt(review.reviewedAt) !== null && (
          <span className="mt-1 block text-xs text-muted-foreground">
            {formatReviewedAt(review.reviewedAt)}
          </span>
        )}
      </span>
      <ReplyStatusBadge status={review.replyStatus} />
    </Link>
  )
}
