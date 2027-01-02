// The Google section's view does not affect this section. Read the card only for
// viewers allowed to set goals. Commands and stale refusals invalidate Portal-goal
// reads, not Google-goal reads.

import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import type { PortalGoalCommands } from '#/contexts/reporting/monthly-goals/ui/portal-goal-card-ready'
import type { PortalGoalSheetCommands } from '#/contexts/reporting/monthly-goals/ui/portal-goal-sheet'
import {
  PortalGoalSection,
  type PortalGoalRead,
} from '#/contexts/reporting/monthly-goals/ui/portal-goal-section'
import { usePermissions } from '#/shared/hooks/usePermissions'
import {
  markPortalGoalReadsStale,
  portalGoalCardQuery,
  portalGoalCommands,
} from './-portal-goal-queries'
import {
  focusPortalGoalCardTitle,
  portalGoalDoorShown,
  usePortalGoalSheet,
} from '../../../../../contexts/reporting/monthly-goals/ui/portal-goal-sheet-host'

type Props = Readonly<{
  propertyId: string
  overview: Readonly<{ propertyName: string; rating: ReactNode }>
  /** The table identifies the Program whose progress the monthly card shows. */
  extras?: (monthlyGoalId: string | null) => ReactNode
  /** What stands at the foot of the section. */
  footer?: ReactNode
}>

export function PortalGoalPanel({ propertyId, extras, overview, footer }: Props) {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const drawsCard = can('goal.create')
  const card = useQuery({
    ...portalGoalCardQuery(propertyId),
    enabled: drawsCard,
    retry: false,
  })
  const read: PortalGoalRead | null = drawsCard
    ? {
        data: card.data,
        failed: hasFailed(card),
        retrying: isRetrying(card),
        retry: () => void card.refetch(),
      }
    : null
  const set = {
    setMonthlyPortalGoalFn: portalGoalCommands.setMonthlyPortalGoal,
    changeMonthlyPortalGoalNowFn: portalGoalCommands.changeMonthlyPortalGoalNow,
    reviseMonthlyPortalGoalFn: portalGoalCommands.reviseMonthlyPortalGoal,
    onSet: () => markPortalGoalReadsStale(queryClient, propertyId),
    checkIn: {
      changeMonthlyPortalGoalNowFn: portalGoalCommands.changeMonthlyPortalGoalNow,
      keepMonthlyPortalGoalFn: portalGoalCommands.keepMonthlyPortalGoal,
    },
  } satisfies PortalGoalCommands & PortalGoalSheetCommands
  const shown = drawsCard ? card.data : undefined
  const sheet = usePortalGoalSheet({
    propertyId,
    card: shown,
    commands: set,
    focusTitle: focusPortalGoalCardTitle,
    reread: async () => (await card.refetch()).data,
    doorShown: portalGoalDoorShown(shown, can('goal.update'), 'card'),
  })
  // A failed read draws no card, even over an earlier answer: the row then stays.
  const monthlyGoalId =
    !hasFailed(card) && card.data?.state === 'goal' ? card.data.goal.programId : null
  return (
    <>
      <PortalGoalSection
        propertyId={propertyId}
        card={read}
        canCreatePortal={can('portal.create')}
        commands={{ ...set, openSheet: sheet.open }}
        extras={extras?.(drawsCard ? monthlyGoalId : null)}
        overview={overview}
        footer={footer}
      />
      {sheet.sheet}
    </>
  )
}
