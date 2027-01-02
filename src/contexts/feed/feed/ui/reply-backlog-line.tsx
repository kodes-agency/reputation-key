// "292 reviews need a reply": what an empty Needs you list adds under "No new
// notices need you". Notices and replies are counted apart: a notice that was read or
// dismissed leaves its review unanswered, so an empty list must not pass for an
// empty Inbox.
//
// The number is the Inbox's own for its Needs reply queue, read under the
// Inbox's cache key, so the two never disagree and a reply sent there refreshes
// it here. It is an extra: a count that is refused, fails or is still loading
// draws nothing. So does one taken without reply stages (publishing replies is
// switched off): it holds every open review, those already replied to included.

import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button } from '#/components/ui/button'
import { formatNumber } from '#/shared/format/format'
import { inboxKeys } from '#/shared/queries/query-keys'
import type { NotificationServerFns } from './types'

const NEEDS_REPLY_QUEUE = 'reply'
const REPLY_BACKLOG_STALE_MS = 30_000

type Props = Readonly<{
  getInboxPropertyCounts: NotificationServerFns['getInboxPropertyCounts']
  /** The Property the list is filtered to; absent counts every Property. */
  propertyId?: string
  /** Lets the bell close itself when the reader leaves for the Inbox. */
  onFollow?: () => void
}>

export function ReplyBacklogLine({
  getInboxPropertyCounts,
  propertyId,
  onFollow,
}: Props) {
  const { data, isSuccess } = useQuery({
    queryKey: inboxKeys.propertyCountsFor(NEEDS_REPLY_QUEUE),
    queryFn: () => getInboxPropertyCounts({ data: { queue: NEEDS_REPLY_QUEUE } }),
    staleTime: REPLY_BACKLOG_STALE_MS,
    retry: false,
  })
  if (!isSuccess || !data.replyStages) return null
  const count = propertyId ? (data.byProperty[propertyId] ?? 0) : data.total
  if (count <= 0) return null
  return (
    <Button asChild variant="link" size="inline" touch>
      <Link
        to="/inbox"
        search={{ queue: NEEDS_REPLY_QUEUE, propertyId }}
        onClick={onFollow}
        // An arriving notice takes the link away; the list then takes its focus.
        data-list-control="reply-backlog"
      >
        {formatNumber(count)} {count === 1 ? 'review needs' : 'reviews need'} a reply
      </Link>
    </Button>
  )
}
