import { ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'
import { InlineLink } from '#/components/ui/inline-link'
import { SectionTitle } from '#/components/ui/section-title'
import { RegionError } from '#/components/ui/region-error'

type PortalRecipients = Readonly<{
  portalId: string
  name: string
  recipients: string
  note?: string
}>

type RecipientStatus =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'failed'; retrying: boolean; onRetry: () => void }>

export type FeedbackRecipients =
  | RecipientStatus
  | Readonly<{ status: 'ready'; portals: readonly PortalRecipients[] }>

export function RecipientReadStatus({
  read,
  feedback = false,
}: Readonly<{ read: RecipientStatus; feedback?: boolean }>) {
  if (read.status === 'loading') {
    return (
      <p role="status" className="text-sm">
        {feedback ? 'Loading private feedback recipients…' : 'Loading alert recipients…'}
      </p>
    )
  }
  return (
    <RegionError
      size="compact"
      message={
        feedback
          ? 'Private feedback recipients couldn’t be loaded.'
          : 'Alert recipients couldn’t be loaded.'
      }
      onRetry={read.onRetry}
      retrying={read.retrying}
    />
  )
}

export function PrivateFeedbackRecipients({
  feedback,
  defaultOpen,
}: Readonly<{
  feedback: FeedbackRecipients
  /** Without it, a list of up to three portals starts open. */
  defaultOpen?: boolean
}>) {
  if (feedback.status !== 'ready') {
    return <RecipientReadStatus read={feedback} feedback />
  }
  const { portals } = feedback
  if (!portals.length) {
    return (
      <p className="text-sm text-muted-foreground">
        No portals for private feedback yet.
      </p>
    )
  }
  return (
    <Collapsible defaultOpen={defaultOpen ?? portals.length <= 3}>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="link" size="inline" touch wrap>
          Private feedback by portal ({portals.length})
          <ChevronDown aria-hidden />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pt-2 wrap-anywhere">
          <DescriptionList aria-label="Private feedback recipients" termWidth="wide">
            {portals.map(({ portalId, name, recipients, note }) => (
              <DescriptionItem key={portalId} term={name} note={note}>
                {recipients}
              </DescriptionItem>
            ))}
          </DescriptionList>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function NotificationRecipients({
  propertyId,
  canOpenTeam,
  review,
  feedback,
}: Readonly<{
  propertyId: string
  canOpenTeam: boolean
  review: string
  feedback?: FeedbackRecipients
}>) {
  return (
    <section
      aria-label="Alert recipients"
      className="min-w-0 space-y-3 rounded-lg border p-4 text-sm wrap-anywhere"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>Who gets alerts?</SectionTitle>
        {canOpenTeam ? (
          <InlineLink
            standalone
            to="/properties/$propertyId/people"
            params={{ propertyId }}
          >
            View Team
          </InlineLink>
        ) : null}
      </div>
      <DescriptionList termWidth="wide">
        <DescriptionItem term="Review alerts">{review}</DescriptionItem>
      </DescriptionList>
      {feedback && <PrivateFeedbackRecipients feedback={feedback} />}
      <p className="text-muted-foreground">
        Account admins get alerts when no eligible recipient is selected. The switches
        below only change how you receive notifications.
      </p>
    </section>
  )
}
