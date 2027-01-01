import { ArrowRight } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { Button } from '#/components/ui/button'
import { Popover, PopoverContent } from '#/components/ui/popover'
import { ExplainTrigger } from '#/components/ui/explain-trigger'
import { InlineLink } from '#/components/ui/inline-link'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { detailTargetKey } from './guest-voice-detail-navigation'
import type { GuestVoiceDrawer, GuestVoiceMatchingReviewScope } from '../contracts'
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

function findingSearch(
  drawer: GuestVoiceDrawer,
  propertyId: string,
  startLocalDate: string,
  endLocalDate: string,
) {
  const evidence = drawer.kind === 'topic' ? null : drawer.evidence
  if (evidence?.access === 'refused') return null
  const target = drawer.kind === 'concern' ? drawer.target : drawer
  if (drawer.reviewSet)
    return {
      propertyId,
      voice: {
        ...drawer.reviewSet,
        startLocalDate,
        endLocalDate,
        detail: detailTargetKey(target),
      },
    }
  // An older drawer may offer a broader search. An open-only report never does.
  if (!evidence || (target.kind === 'concern' && target.openOnly)) return null
  return inboxSearch(propertyId, evidence.search)
}

/**
 * Open the complete set from this drawer. A pre-redesign detail can only
 * supply the legacy, explicitly broader issue search.
 */
export function GuestVoiceIssueActions({
  drawer,
  correctionOnly = false,
}: Readonly<{ drawer: GuestVoiceDrawer; correctionOnly?: boolean }>) {
  const { propertyId, startLocalDate, endLocalDate, inboxSearchPermitted } =
    useGuestVoice()
  const { can } = usePermissions()
  if (!inboxSearchPermitted || !can('inbox.read')) return null
  const to = findingSearch(drawer, propertyId, startLocalDate, endLocalDate)
  const exact = drawer.reviewSet
  const reviewCount =
    drawer.kind === 'topic'
      ? drawer.assessment.mentionedReviewCount
      : drawer.kind === 'concern'
        ? drawer.reviewCount
        : drawer.statistics.reviewCount
  if (!reviewCount) return null
  if (!to) return null
  const correction = (
    <p className="text-sm">
      Open the review in the Inbox to correct its reading. Corrections change these
      counts.{' '}
      <InlineLink underline="always" to="/inbox" search={to}>
        {exact ? 'Open in Reviews Inbox' : 'Search the Inbox'}
      </InlineLink>
    </p>
  )
  if (correctionOnly) return correction
  if (drawer.kind === 'topic') {
    return (
      <div className="grid">
        <Button asChild wrap>
          <Link to="/inbox" search={to}>
            {`View ${reviewsPhrase(reviewCount)} in Inbox`}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild wrap>
        <Link
          to="/inbox"
          search={to}
          aria-label={
            exact
              ? `Open in Reviews Inbox · all ${reviewsPhrase(reviewCount)}`
              : `Search the Inbox for this period · a broader search, not only the ${reviewsPhrase(reviewCount)} counted here`
          }
        >
          {exact ? (
            <>
              Open in Reviews Inbox
              <ArrowRight aria-hidden="true" className="size-4" />
            </>
          ) : (
            'Search the Inbox'
          )}
        </Link>
      </Button>
      <Popover>
        <ExplainTrigger asChild>
          <Button type="button" variant="ghost" size="sm">
            Not right?
          </Button>
        </ExplainTrigger>
        <PopoverContent>{correction}</PopoverContent>
      </Popover>
    </div>
  )
}
