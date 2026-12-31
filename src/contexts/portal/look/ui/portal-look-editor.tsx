// The portal's draft follows the property independently for each group.
// The rating question lives in Rating & Google.
import type { PortalLookView } from '#/contexts/portal/application/portal-management-contracts'
import type { PortalEditorResources } from '#/contexts/portal/editor/ui/portal-editor-types'
import type { PortalExperienceSettings } from '#/contexts/portal/editor/ui/portal-settings/portal-experience-settings-types'
import { PortalLayoutChoice } from './portal-presentation'
import { PortalLookColoursBlock } from './portal-look-colours-block'
import { PortalLookIdentityBlock } from './portal-look-identity-block'
import { PortalLookPhotoBlock } from './portal-look-photo-block'
import { FOLLOWS_THE_PROPERTY, offeredLocalesOf } from './portal-look-rules'
import type { PortalLookActions } from './portal-look-types'

type Props = Readonly<{
  portal: PortalEditorResources['portal']
  propertyId: string
  /** The settings read, whose property profile is known: without one there is no look to edit. */
  experience: PortalExperienceSettings
  profile: NonNullable<PortalExperienceSettings['profile']>
  actions: PortalLookActions
  getPortalPreview: PortalEditorResources['getPortalPreview']
}>

export function PortalLookEditor({
  portal,
  propertyId,
  experience,
  profile,
  actions,
  getPortalPreview,
}: Props) {
  const target = { propertyId, portalId: portal.id }
  const view: PortalLookView = experience.portalLook ?? FOLLOWS_THE_PROPERTY
  const media = experience.media ?? { hero: null, logo: null }
  return (
    <div>
      <PortalLayoutChoice
        target={target}
        property={profile}
        own={view}
        save={actions.savePresentation}
        name={portal.name}
        propertyName={profile.displayName}
        getPortalPreview={getPortalPreview}
      />
      <PortalLookPhotoBlock
        target={target}
        portalName={portal.name}
        propertyName={profile.displayName}
        locales={offeredLocalesOf(portal)}
        view={view.photo}
        propertyHero={media.hero}
        actions={actions}
      />
      <PortalLookColoursBlock
        target={target}
        view={view.colours}
        propertyColours={profile}
        save={actions.saveColours}
      />
      <PortalLookIdentityBlock
        target={target}
        portalName={portal.name}
        view={view.identity}
        property={{
          displayName: profile.displayName,
          wordmark: profile.wordmark,
          logo: media.logo,
        }}
        actions={actions}
      />
    </div>
  )
}
