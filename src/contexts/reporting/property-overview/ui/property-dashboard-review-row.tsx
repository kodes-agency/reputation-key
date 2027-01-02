import { Link } from '@tanstack/react-router'
import type { AwaitingReply } from '#/contexts/reporting/public-api'
import { formatDate } from '#/shared/format/format'
import { ROW_LINK_SURFACE } from '#/components/ui/row-link'
import { StarRating } from '#/components/ui/star-rating'
import { cn } from '#/shared/class-names/utils'

/**
 * The day a review was written on the property's clock, as every other date of the
 * page, or nothing when the value is not a real instant.
 *
 * `reviewedAt` is typed `Date`, which says nothing about what arrives: a value
 * that is not an instant made `Intl.DateTimeFormat#format` throw `RangeError:
 * Invalid time value` during render, so the whole property page died rather than
 * one row losing its date. `formatDate` answers null for such a value.
 */
export function formatReviewedAt(value: Date, timeZone: string): string | null {
  return formatDate(value, timeZone)
}

/** The guest's words, or why there are none to show. */
function reviewWords({ contentAvailability, snippet }: AwaitingReply): string {
  if (contentAvailability === 'rating_only') return 'Stars only, no written review'
  if (contentAvailability === 'unavailable' || snippet === null) {
    return 'Review text is not available'
  }
  return snippet
}

/** One review that waits for a reply. The whole row opens it in the Inbox. */
export function WaitingReviewRow({
  review,
  propertyId,
  timeZone,
}: Readonly<{ review: AwaitingReply; propertyId: string; timeZone: string }>) {
  const reviewedAt = formatReviewedAt(review.reviewedAt, timeZone)
  return (
    <Link
      to="/inbox"
      search={{ propertyId, queue: 'reply', itemId: review.inboxItemId }}
      className={cn(
        'flex min-h-11 min-w-0 flex-col gap-1 rounded-lg border p-3',
        ROW_LINK_SURFACE,
      )}
    >
      <span className="flex min-w-0 items-center gap-2 text-sm">
        {review.rating !== null && (
          <StarRating
            value={review.rating}
            label={review.rating === 1 ? '1 star' : `${review.rating} stars`}
          />
        )}
        <span className="truncate font-medium">{review.reviewerName ?? 'Anonymous'}</span>
      </span>
      <span className="line-clamp-2 text-sm wrap-anywhere">{reviewWords(review)}</span>
      {reviewedAt !== null && (
        <span className="text-xs text-muted-foreground">{reviewedAt}</span>
      )}
    </Link>
  )
}
