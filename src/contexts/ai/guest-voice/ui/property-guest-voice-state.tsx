import { Link } from '@tanstack/react-router'
import { CalendarSearch, MessageCircle } from 'lucide-react'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { EmptyState } from '#/components/ui/empty-state'
import { RegionError, RetryButton } from '#/components/ui/region-error'
import { usePermissions } from '#/shared/hooks/usePermissions'
import type { GuestVoiceReadFailure } from '../contracts'
import type { GuestVoiceRetry } from './guest-voice-reads'

/** AI analysis is off: the settings action only for a reader who may manage it. */
export function GuestVoiceDisabled({ propertyId }: Readonly<{ propertyId: string }>) {
  const { can } = usePermissions()
  return (
    <Alert variant="info">
      <AlertTitle>AI analysis is off for this property</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <p>
          Customer voice needs AI analysis. Nothing is sent to the AI provider until it is
          enabled.
        </p>
        {can('ai.manage') ? (
          // The column stretches its children; one action keeps its own width.
          <div>
            <Button asChild size="sm">
              <Link to="/properties/$propertyId/settings/ai" params={{ propertyId }}>
                Turn on AI analysis
              </Link>
            </Button>
          </div>
        ) : (
          <p>An account admin can enable it from this property&rsquo;s AI settings.</p>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** A period with no review at all: the only empty answer (ratings alone are counts). */
export function GuestVoiceEmptyPeriod() {
  return (
    <EmptyState
      icon={MessageCircle}
      title="No reviews in this period"
      description="Reviews left on these dates will show here."
    />
  )
}

const FAILURE_WORDS: Readonly<Record<GuestVoiceReadFailure, string>> = {
  calendar: 'The property’s calendar couldn’t be read, so no dates could be counted.',
  source: 'The reviews couldn’t be read just now.',
  // The server cannot tell which moved (the reviews read, or the reader's access), so
  // neither is named as the cause.
  scope_changed: 'These figures or your access changed while we were checking them.',
}

/** Why the server gave up on a read, in the manager's terms: the page and Overview alike. */
export function guestVoiceFailureText(reason: GuestVoiceReadFailure): string {
  return FAILURE_WORDS[reason]
}

/**
 * A read that failed: the server's bounded failure, or a request or answer the browser
 * could not use. Nothing is counted; the range stays usable beside it, and every
 * failure, a scope change included, can be tried again.
 */
export function GuestVoiceReadFailed({
  retry,
  reason,
  reload = false,
}: Readonly<{
  retry: GuestVoiceRetry
  reason?: GuestVoiceReadFailure
  reload?: boolean
}>) {
  const why = reload
    ? 'This tab is out of date. Reload the page to see current figures.'
    : reason
      ? FAILURE_WORDS[reason]
      : null
  const message = 'Customer voice couldn’t be loaded.'
  return (
    <RegionError
      message={message}
      description={`${why ? `${why} ` : ''}Try again, or choose another time range.`}
      onRetry={retry.onRetry}
      retrying={retry.retrying}
    />
  )
}

function UnknownTotalRetry({ retry }: Readonly<{ retry: GuestVoiceRetry }>) {
  const { tryAgain, reloading } = useReadRetry(retry.onRetry)
  return <RetryButton onRetry={tryAgain} retrying={retry.retrying || reloading} />
}

/** Every period Customer voice may read held more reviews than one read counts: a bounded unknown, not a failure. */
export function GuestVoiceUnknownTotal({ retry }: Readonly<{ retry?: GuestVoiceRetry }>) {
  return (
    <EmptyState
      icon={CalendarSearch}
      title="Too many reviews to count in one read"
      description="These dates hold more reviews than Customer voice counts at once, so no total is shown. Choose a shorter time range."
      action={retry ? <UnknownTotalRetry retry={retry} /> : undefined}
    />
  )
}
