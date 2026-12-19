import { Link } from '@tanstack/react-router'
import { Button } from '#/components/ui/button'
import { Popover, PopoverContent } from '#/components/ui/popover'
import { ExplainTrigger } from '#/components/ui/explain-trigger'
import { InlineLink } from '#/components/ui/inline-link'
import { usePermissions } from '#/shared/hooks/usePermissions'
import type { GuestVoiceMatchingReviewScope } from '../contracts'
import { useGuestVoice } from './guest-voice-context'
import { reviewsPhrase } from './guest-voice-words'
import { issueReviewsSearch, urgentReviewsSearch } from './guest-voice-links'

/** The Inbox search that comes closest to a detail: the same days, and its issue and sense or its urgency. */
function inboxSearch(propertyId: string, scope: GuestVoiceMatchingReviewScope) {
  return scope.issueId === null
    ? {
        ...urgentReviewsSearch(propertyId),
        since: scope.startLocalDate,
        until: scope.endLocalDate,
      }
    : issueReviewsSearch({
        propertyId,
        ...scope,
        issueId: scope.issueId,
        sense: scope.sense ?? 'complaint',
      })
}

/**
 * A broader Inbox search for a detail, named as one. It is not the list of reviews
 * counted here: a search can miss a handled report and include other reviews, so the
 * exact reviews are the examples above it. `search` is null whenever the server or a
 * newer page read refused this reader the Inbox; then nothing is drawn.
 */
export function GuestVoiceIssueActions({
  search,
  reviewCount,
}: Readonly<{ search: GuestVoiceMatchingReviewScope | null; reviewCount: number }>) {
  const { propertyId } = useGuestVoice()
  const { can } = usePermissions()
  if (search === null || !can('inbox.read')) return null
  const to = inboxSearch(propertyId, search)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild size="sm" className="flex-1 whitespace-normal">
        <Link
          to="/inbox"
          search={to}
          aria-label={`Search the Inbox for this period · a broader search, not only the ${reviewsPhrase(reviewCount)} counted here`}
        >
          Search the Inbox
        </Link>
      </Button>
      <Popover>
        <ExplainTrigger asChild>
          <Button type="button" variant="ghost" size="sm">
            Not right?
          </Button>
        </ExplainTrigger>
        <PopoverContent>
          <p className="text-sm">
            Open one of the example reviews, or find the review in the Inbox, then correct
            its reading. Corrections change these counts.{' '}
            <InlineLink underline="always" to="/inbox" search={to}>
              Search the Inbox
            </InlineLink>
          </p>
        </PopoverContent>
      </Popover>
    </div>
  )
}
