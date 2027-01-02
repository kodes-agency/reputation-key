// After two missed months the code itself is the first thing to check. The line
// asks nothing and changes nothing: it leads to where the code can be printed.

import { TouchInlineLink } from '#/components/ui/inline-touch-link'
import type { PortalGoalCheckIn } from '#/contexts/reporting/monthly-goals/contracts'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { MISSED_TWICE } from './portal-goal-check-in-view'

export function PortalGoalMissedTwice({
  missedTwice,
  propertyId,
}: Readonly<{ missedTwice: PortalGoalCheckIn['missedTwice']; propertyId: string }>) {
  const { can } = usePermissions()
  const { has } = useCapabilities()
  if (missedTwice === undefined) return null
  const { printPortalId } = missedTwice
  return (
    <p
      data-slot="portal-goal-missed-twice"
      className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
    >
      {MISSED_TWICE.text}
      {can('portal.read') && has('portal.read') ? (
        printPortalId === null ? (
          <TouchInlineLink to="/properties/$propertyId/portals" params={{ propertyId }}>
            {MISSED_TWICE.link}
          </TouchInlineLink>
        ) : (
          <TouchInlineLink
            to="/properties/$propertyId/portals/$portalId"
            params={{ propertyId, portalId: printPortalId }}
            search={{ tab: 'share' }}
          >
            {MISSED_TWICE.link}
          </TouchInlineLink>
        )
      ) : null}
    </p>
  )
}
