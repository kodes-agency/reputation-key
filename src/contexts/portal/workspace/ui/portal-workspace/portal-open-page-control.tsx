// The header supplies the same code it used for its status line.
import type { PortalTokenStatus } from '#/contexts/portal/application/portal-management-contracts'
import type { PortalDetailTab } from '#/contexts/portal/workspace/ui/portal-detail-rules'
import type { PortalShareMutations } from '../../../printing/ui/portal-share/portal-share-types'
import type { PortalPublicationState } from '../shared/types'
import { PortalOpenPageButton } from './portal-open-page-button'
import { deriveOpenPageMode, type OpenableLink } from './portal-open-page'

export type PortalOpenPageControlProps = Readonly<{
  propertyId: string
  portalId: string
  /** `portal.update`. */
  canUpdate: boolean
  /** The `portal.write` capability. */
  portalWriteEnabled: boolean
  publicationState: PortalPublicationState
  tokenStatus: PortalTokenStatus
  heldLink: OpenableLink | null
  activeTab: PortalDetailTab
  revealMutation: PortalShareMutations['revealMutation']
}>

export function PortalOpenPageControl(props: PortalOpenPageControlProps) {
  const { heldLink } = props
  const mode = deriveOpenPageMode({
    canUpdate: props.canUpdate,
    portalWriteEnabled: props.portalWriteEnabled,
    publicationState: props.publicationState,
    tokenStatus: props.tokenStatus,
    activeTab: props.activeTab,
    hasHeldAddress: heldLink !== null,
  })
  if (mode === 'hidden') return null
  return (
    <PortalOpenPageButton
      propertyId={props.propertyId}
      portalId={props.portalId}
      mode={mode}
      heldLink={heldLink}
      revealMutation={props.revealMutation}
    />
  )
}
