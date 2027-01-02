import { TouchInlineLink as InlineLink } from '#/components/ui/inline-touch-link'
import { formatNumber } from '#/shared/format/format'
import { useGuestVoice } from './guest-voice-context'
import { periodReviewsSearch } from './guest-voice-links'

/**
 * Items the page counted but does not list. The count stays; the search beside it opens
 * the period in the Inbox, which is a search, not the reviews behind these items, and
 * appears only while the reader may search.
 */
export function GuestVoiceOverflow({
  count,
  noun,
}: Readonly<{ count: number; noun: readonly [singular: string, plural: string] }>) {
  const { propertyId, startLocalDate, endLocalDate, inboxSearchPermitted } =
    useGuestVoice()
  if (!count) return null
  return (
    <p className="py-2 text-sm text-muted-foreground">
      {formatNumber(count)} more {count === 1 ? noun[0] : noun[1]}{' '}
      {count === 1 ? 'isn’t' : 'aren’t'} listed here.
      {inboxSearchPermitted ? (
        <>
          {' '}
          <InlineLink
            underline="always"
            to="/inbox"
            search={periodReviewsSearch({ propertyId, startLocalDate, endLocalDate })}
          >
            Search this period in the Inbox
          </InlineLink>
        </>
      ) : null}
    </p>
  )
}
