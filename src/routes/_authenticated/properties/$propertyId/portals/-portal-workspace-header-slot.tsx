import { useHydrated } from '#/components/hooks/use-hydrated'
import { hasFailed } from '#/components/hooks/is-retrying'
import { PortalReadState } from '#/contexts/portal/workspace/ui/portal-read-state'
// Publication status and group labels load locally, so a failed status read
// cannot replace the workspace. Publish affordances wait for those facts.
import { notFound, useRouter } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { usePermissions } from '#/shared/hooks/usePermissions'
import {
  canReviewAndPublish,
  describePendingChanges,
  type PortalDetailTab,
} from '#/contexts/portal/workspace/ui/portal-detail-rules'
import type { PortalEditorSection } from '#/contexts/portal/editor/ui/portal-editor-sections'
import { PortalDraftSaveStatus } from '#/contexts/portal/editor/ui/portal-draft-save-status'
import { PortalOpenPageControl } from '#/contexts/portal/workspace/ui/portal-workspace/portal-open-page-control'
import { useWorkspaceCode } from '#/contexts/portal/workspace/ui/portal-workspace/portal-link-issuance'
import { PortalWorkspaceHeader } from '#/contexts/portal/workspace/ui/portal-workspace/portal-workspace-header'
import {
  workspaceBackTarget,
  type WorkspaceOriginLocation,
} from '#/contexts/portal/workspace/ui/portal-workspace/portal-workspace-origin'
import {
  hasSomethingToPublish,
  workspaceStatus,
} from '#/contexts/portal/workspace/ui/portal-workspace/portal-workspace-status'
import { propertyQuery } from '#/routes/-queries/route-queries'
import { usePortalOpenPageReveal } from './-portal-detail-actions'
import {
  portalGroupsQuery,
  portalPublicationHistoryQuery,
  portalQuery,
} from './-portal-detail-data'

type Props = Readonly<{
  propertyId: string
  portalId: string
  reviewing: boolean
  activeTab: PortalDetailTab
  activeSection?: PortalEditorSection
}>

/**
 * The location the manager was on before the workspace opened. The router marks
 * a navigation resolved only after the new page has rendered, so on the first
 * render this is still the page the manager left; it is read once and kept, so
 * moving between tabs and sections does not change where the way back leads. On
 * a first load (or the server) it is the workspace itself, which leads to the
 * property's list.
 */
function useOriginOnce(): WorkspaceOriginLocation | undefined {
  const router = useRouter()
  const [origin] = useState(() => {
    const resolved = router.state.resolvedLocation
    return resolved === undefined
      ? undefined
      : {
          pathname: resolved.pathname,
          search: resolved.search as Readonly<Record<string, unknown>>,
        }
  })
  return origin
}

export function PortalWorkspaceHeaderSlot({
  propertyId,
  portalId,
  reviewing,
  activeTab,
  activeSection,
}: Props) {
  const origin = useOriginOnce()
  const { has } = useCapabilities()
  const { can } = usePermissions()
  const { data: portalData } = useSuspenseQuery(portalQuery(portalId))
  const { data: propData } = useSuspenseQuery(propertyQuery(propertyId))
  const historyQuery = useQuery(portalPublicationHistoryQuery(portalId))
  const groupsQuery = useQuery(portalGroupsQuery(propertyId))
  // The server drew these reads unanswered; the first browser render must too.
  const hydrated = useHydrated()
  const historyData = hydrated ? historyQuery.data : undefined
  const groupsDataRead = hydrated ? groupsQuery.data : undefined
  const revealForOpenPage = usePortalOpenPageReveal()
  const { portal } = portalData
  const { tokenStatus, heldLink } = useWorkspaceCode(portalData.tokenStatus)
  if (!portal) throw notFound()

  const queries = [historyQuery, groupsQuery]
  if (
    queries.some((query) => query.data === undefined && hasFailed(query)) ||
    !historyData ||
    !groupsDataRead
  ) {
    return <PortalReadState queries={queries} label="portal status" />
  }
  const history = historyData
  const groupsData = groupsDataRead
  const access = {
    canUpdate: can('portal.update'),
    portalWriteEnabled: has('portal.write'),
  }
  const groupName = (groupId: string) =>
    groupsData.groups.find((group) => group.id === groupId)?.name ?? null
  const status = workspaceStatus({
    publicationState: portal.publicationState,
    propertyAvailable: propData.property.lifecycleState === 'active',
    hasLiveVersion: history.liveVersion !== null,
    token: tokenStatus,
    liveVersion: history.liveVersion,
    hasPendingChanges: history.hasPendingChanges,
  })
  return (
    <PortalWorkspaceHeader
      mode={reviewing ? 'review' : 'edit'}
      propertyId={propertyId}
      portalId={portalId}
      portalName={portal.name}
      publicName={
        has('staff.accounts') && portal.kind === 'personal'
          ? (portal.publicName ?? undefined)
          : undefined
      }
      propertyName={propData.property.name}
      statusLine={status.line}
      statusProblem={status.problem}
      pendingNote={describePendingChanges(history)}
      canReview={canReviewAndPublish(access, portal.publicationState)}
      publishWaiting={hasSomethingToPublish(
        portal.publicationState,
        history.hasPendingChanges,
      )}
      back={workspaceBackTarget(origin, propertyId, groupName)}
      activeTab={activeTab}
      activeSection={activeSection}
      saveStatus={<PortalDraftSaveStatus />}
      openPage={
        <PortalOpenPageControl
          propertyId={propertyId}
          portalId={portalId}
          canUpdate={access.canUpdate}
          portalWriteEnabled={access.portalWriteEnabled}
          publicationState={portal.publicationState}
          tokenStatus={tokenStatus}
          heldLink={heldLink}
          activeTab={activeTab}
          revealMutation={revealForOpenPage}
        />
      }
    />
  )
}
