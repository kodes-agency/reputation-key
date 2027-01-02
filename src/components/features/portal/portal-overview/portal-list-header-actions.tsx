import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import { usePermissions } from '#/shared/hooks/usePermissions'
// The Portals page's header actions. From `sm` they are buttons in the header; on
// a phone, where they stood as two full rows above the first portal, the two
// secondary ones (Property look, New group) are one "more actions" menu. The bottom
// of a phone's screen is the shell's navigation, so New portal stays here too.
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { FolderPlus, Palette } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { RowActionsItem, RowActionsMenu } from '#/components/ui/row-actions-menu'
import { describePortalCounts, type PortalCounts } from './portal-overview-view'

type Props = Readonly<{
  propertyId: string
  /** The role may read portals, so it may see the Property look. */
  showPropertyLook: boolean
  /** May make a group: a portal create with portal writes on. */
  onNewGroup: (() => void) | undefined
  addStaffButton?: ReactNode
  /** New portal's button, or nothing for a reader who may not make one. */
  newPortalButton: ReactNode
}>

function PortalListHeaderActions({
  propertyId,
  showPropertyLook,
  onNewGroup,
  addStaffButton,
  newPortalButton,
}: Props) {
  const hasSecondary = showPropertyLook || onNewGroup !== undefined
  return (
    <>
      {hasSecondary ? (
        <>
          <span className="hidden sm:contents">
            {showPropertyLook ? (
              <Button variant="outline" asChild>
                <Link
                  to="/properties/$propertyId/portals/look"
                  params={{ propertyId }}
                  title="The look every portal starts with"
                >
                  <Palette aria-hidden="true" />
                  Property look
                </Link>
              </Button>
            ) : null}
            {onNewGroup ? (
              <Button variant="outline" onClick={onNewGroup}>
                <FolderPlus aria-hidden="true" />
                New group
              </Button>
            ) : null}
          </span>
          <span className="sm:hidden">
            <RowActionsMenu name="portals" variant="outline">
              {showPropertyLook ? (
                <RowActionsItem asChild>
                  <Link to="/properties/$propertyId/portals/look" params={{ propertyId }}>
                    Property look
                  </Link>
                </RowActionsItem>
              ) : null}
              {onNewGroup ? (
                <RowActionsItem opensDialog onSelect={onNewGroup}>
                  New group
                </RowActionsItem>
              ) : null}
            </RowActionsMenu>
          </span>
        </>
      ) : null}
      {addStaffButton}
      {newPortalButton}
    </>
  )
}

export function PortalListHeader({
  propertyName,
  counts,
  canCreate,
  onNewGroup,
  ...actions
}: Omit<Props, 'onNewGroup' | 'showPropertyLook'> &
  Readonly<{
    propertyName: string
    counts: PortalCounts
    canCreate: boolean
    onNewGroup: () => void
  }>) {
  const { can } = usePermissions()
  const portals = describePortalCounts(counts)
  return (
    <PageHeader
      title="Portals"
      meta={portals === undefined ? undefined : [portals]}
      breadcrumbs={trailCrumbs(
        'property',
        { propertyId: actions.propertyId, propertyName },
        NAV_LABEL.portals,
      )}
      actions={
        <PortalListHeaderActions
          {...actions}
          showPropertyLook={can('portal.read')}
          onNewGroup={canCreate ? onNewGroup : undefined}
        />
      }
    />
  )
}
