// The two blocks of the Team page that other areas own: who gets review alerts, and
// who gets each portal's private feedback. A story of the page draws the real blocks,
// because what they say together with the manager cards is what it checks.
import type { ComponentProps } from 'react'
import { PrivateFeedbackRecipients } from '#/contexts/feed/preferences/ui/notification-recipients'
import { TeamReviewAlerts } from '#/contexts/property/responsibility/ui/team-review-alerts'
import { mockAction } from './mocks/mock-action'

type ReviewAlertsProps = ComponentProps<typeof TeamReviewAlerts>

/** As the page draws it for a viewer who can change the recipients. */
export function TeamReviewAlertsStory({
  managers,
  assignments,
}: Readonly<{
  managers: ReviewAlertsProps['members']
  assignments: ReviewAlertsProps['state']['assignments']
}>) {
  return (
    <TeamReviewAlerts
      propertyId="prop-1"
      state={{
        assignments,
        eligibleManagers: managers,
        revision: 1,
        responsibilityNeeded: false,
      }}
      members={managers}
      disabled={false}
      update={mockAction()}
    />
  )
}

/** Closed, as on Team: the page names the recipients only to someone who asks. */
export function TeamFeedbackRecipientsStory({
  recipients,
}: Readonly<{ recipients: string }>) {
  return (
    <PrivateFeedbackRecipients
      defaultOpen={false}
      feedback={{
        status: 'ready',
        portals: [{ portalId: 'desk', name: 'Reception', recipients }],
      }}
    />
  )
}
