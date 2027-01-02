// Several-subject goals retain their page and history, with Stop as their only action.

import { Link } from '@tanstack/react-router'
import type { PortalGoalSeveralPageView } from '../contracts'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { PageShell } from '#/components/layout/page-shell'
import { PHONE_LINK_TOUCH, ROW_NAME_LINK } from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { GoalLiveLine } from './goal-live-line'
import { PAGE_HEADER_ID, focusPortalGoalPageTitle } from './portal-goal-page'
import { usePortalGoalPageActions } from './portal-goal-page-actions'
import { goalStateLine } from './portal-goal-single-page-view'
import {
  severalGoalWords,
  severalMonthLine,
  severalTargets,
  type SeveralTarget,
} from './portal-goal-several-view'
import type { PortalGoalStopCommands } from './portal-goal-stop-dialog'

type Props = Readonly<{
  propertyId: string
  propertyName: string
  view: PortalGoalSeveralPageView
  /** `goal.cancel`: "Stop this goal". */
  canStop: boolean
  stop: PortalGoalStopCommands
}>

export function PortalGoalSeveralPage({
  propertyId,
  propertyName,
  view,
  canStop,
  stop,
}: Props) {
  const { goal } = view
  const words = severalGoalWords(goal.metric, view.subjects, propertyName)
  const { actions, dialog } = usePortalGoalPageActions({
    goal: { ...goal, measure: null },
    name: words.title,
    kind: 'single',
    propertyId,
    canChange: false,
    canStop,
    stop,
    focusTitle: focusPortalGoalPageTitle,
  })
  const month = severalMonthLine(goal)
  const state = goalStateLine(goal)
  const targets = severalTargets(view, propertyName)
  return (
    <PageShell>
      <div id={PAGE_HEADER_ID}>
        <PageHeader
          title={words.title}
          titleOnPhone
          breadcrumbs={trailCrumbs('goals', { propertyId, propertyName }, words.title)}
          actions={actions}
        />
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{words.line}</p>
        {month === null ? null : <p className="text-sm tabular-nums">{month}</p>}
        {state === null ? null : <p className="text-sm">{state}</p>}
      </div>
      {targets.length === 0 ? null : (
        <SeveralTargetList propertyId={propertyId} targets={targets} />
      )}
      {dialog}
    </PageShell>
  )
}

/** Each target's own month, so the page says which one is behind. */
function SeveralTargetList({
  propertyId,
  targets,
}: Readonly<{ propertyId: string; targets: readonly SeveralTarget[] }>) {
  const { can } = usePermissions()
  const { has } = useCapabilities()
  const canOpen = can('portal.read') && has('portal.read')
  return (
    <ul aria-label="Targets this month" className="divide-y">
      {targets.map((target) => (
        <li key={target.key} className="min-w-0 py-3">
          <TargetName propertyId={propertyId} target={target} canOpen={canOpen} />
          <GoalLiveLine goal={target.progress} />
        </li>
      ))}
    </ul>
  )
}

const TARGET_LINK = cn('font-medium', ROW_NAME_LINK, PHONE_LINK_TOUCH)

function TargetName({
  propertyId,
  target: { name, portalId, groupId },
  canOpen,
}: Readonly<{ propertyId: string; target: SeveralTarget; canOpen: boolean }>) {
  if (canOpen && portalId !== null) {
    return (
      <Link
        to="/properties/$propertyId/portals/$portalId"
        params={{ propertyId, portalId }}
        className={TARGET_LINK}
      >
        {name}
      </Link>
    )
  }
  if (canOpen && groupId !== null) {
    return (
      <Link
        to="/properties/$propertyId/portals/groups/$groupId"
        params={{ propertyId, groupId }}
        className={TARGET_LINK}
      >
        {name}
      </Link>
    )
  }
  return <span className="font-medium">{name}</span>
}
