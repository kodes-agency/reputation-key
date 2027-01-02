import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { PortalPrivateNoteForm } from '../portal-private-note-form'
import { PortalQuestionChoice } from '../../../look/ui/portal-presentation'
import { portalLookSurfaceOf } from '../../../look/ui/portal-look-surface'
import { PROPERTY_LOOK_SOURCES } from '../../../application/portal-management-contracts'
import { PortalEditorSectionFrame } from '../portal-editor-section-frame'
import { ContentReviewCard } from '#/contexts/portal/editor/ui/portal-settings/content-review-card'
import { GoogleReviewDestinationCard } from '#/contexts/portal/editor/ui/portal-settings/google-review-destination-card'
import type { PortalEditorSectionProps } from '../portal-editor-types'

export function RatingSection({ resources, canEdit }: PortalEditorSectionProps) {
  const { portal, propertyId, portalExperience, portalLookActions } = resources
  const { portalLook, profile } = portalExperience ?? {}
  const canChoose =
    portalLookSurfaceOf({
      hasActions: portalLookActions !== undefined,
      canChange: canEdit && portalExperience?.canManagePropertyBrand === true,
      siblingPortalCount: portalExperience?.siblingPortalCount ?? 0,
      sources: portalLook?.sources ?? PROPERTY_LOOK_SOURCES,
    }) === 'editor'
  return (
    <PortalEditorSectionFrame
      section="rating"
      description="Every customer gets the same option to leave a public review, whatever rating they choose."
    >
      <PortalPrivateNoteForm
        section="rating"
        portal={portal}
        mutation={resources.autosaveUpdateMutation}
        disabled={!canEdit}
        afterRating={(skip) => (
          <>
            {!skip && canChoose && profile && portalLookActions ? (
              <PortalQuestionChoice
                own={portalLook ?? {}}
                property={profile}
                target={{ propertyId, portalId: portal.id }}
                save={portalLookActions.savePresentation}
              />
            ) : null}
            <GoogleReviewDestinationCard
              destination={resources.googleReviewDestination}
            />
            {skip ? (
              <Alert variant="warning">
                <AlertTitle>Private feedback will be unavailable.</AlertTitle>
                <AlertDescription>
                  If Google is unavailable, the page falls back to private ratings.
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        )}
      />
      <ContentReviewCard
        portal={resources.portal}
        mutation={resources.completeReviewMutation}
        disabled={!canEdit}
        liveVersion={resources.publicationHistory?.liveVersion ?? null}
        hasPendingChanges={resources.publicationHistory?.hasPendingChanges ?? false}
      />
    </PortalEditorSectionFrame>
  )
}
