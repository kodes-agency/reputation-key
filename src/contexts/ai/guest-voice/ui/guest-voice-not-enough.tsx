import { useReadRetry } from '#/components/hooks/use-read-retry'
import { TouchInlineLink as InlineLink } from '#/components/ui/inline-touch-link'
import { RetryButton } from '#/components/ui/region-error'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { useGuestVoice } from './guest-voice-context'
import { countsAnswer, type GuestVoiceCountsRead } from './guest-voice-coverage'
import type { GuestVoiceRetry } from './guest-voice-reads'
import { GuestVoiceExampleLink } from './guest-voice-evidence'
import { GuestVoiceSection } from './guest-voice-section'
import { periodReviewsSearch } from './guest-voice-links'

function CountsRetry({ retry }: Readonly<{ retry: GuestVoiceRetry }>) {
  const { tryAgain, reloading } = useReadRetry(retry.onRetry)
  return <RetryButton onRetry={tryAgain} retrying={retry.retrying || reloading} />
}

/**
 * What a period with counts but no patterns says: why, the latest permitted reviews of
 * a quiet property as direct links (never their words), and a search of the period.
 */
export function GuestVoiceNotEnough({
  read,
  retry,
}: Readonly<{ read: GuestVoiceCountsRead; retry?: GuestVoiceRetry }>) {
  const { propertyId, startLocalDate, endLocalDate, inboxSearchPermitted } =
    useGuestVoice()
  const { can } = usePermissions()
  const { has } = useCapabilities()
  const { answer, hint, offerRetry } = countsAnswer(read)
  return (
    <div className="flex flex-col gap-4">
      <GuestVoiceSection
        title="What are customers saying?"
        icon="reviews"
        answer={answer}
        hint={hint}
        footer={offerRetry && retry ? <CountsRetry retry={retry} /> : undefined}
      >
        {inboxSearchPermitted && read.latestReviews.length > 0 ? (
          <>
            <h3 className="pt-2 text-sm font-medium text-muted-foreground">
              Latest reviews
            </h3>
            <ul className="divide-y">
              {read.latestReviews.map((review) => (
                <li key={review.inboxItemId} className="py-3">
                  <GuestVoiceExampleLink
                    example={{
                      inboxItemId: review.inboxItemId,
                      localDate: review.reviewedAt,
                      rating: review.rating,
                    }}
                    propertyId={propertyId}
                  />
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {inboxSearchPermitted && read.allReviewCount > 0 ? (
          <p className="py-2">
            <InlineLink
              underline="always"
              to="/inbox"
              search={periodReviewsSearch({ propertyId, startLocalDate, endLocalDate })}
            >
              Search this period in the Inbox
            </InlineLink>
          </p>
        ) : null}
      </GuestVoiceSection>
      {read.coverage.annual.status === 'below_ten' &&
      can('portal.read') &&
      has('portal.read') ? (
        <div className="rounded-xl border bg-muted/30 px-4 py-3 text-sm">
          <p>
            Invite more customers to review to see what’s working and what needs
            attention.
          </p>
          <InlineLink
            underline="always"
            to="/properties/$propertyId/portals"
            params={{ propertyId }}
          >
            Invite customers to review
          </InlineLink>
        </div>
      ) : null}
    </div>
  )
}
