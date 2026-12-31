// Portal context — what a preview of a published snapshot needs besides the
// snapshot: which of its addresses are still approved, and which of its images
// may still be served. Shared by the live preview and the preview of a chosen
// version, so both draw what guests would be served by the same rules.

import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { PropertyGoogleReviewDestinationPublicApi } from '#/contexts/property/public-api'
import { findVerifiedGoogleReviewDestination } from '../publication/portal-publication-readiness.server'
import { destinationMatchesSnapshot } from '../publication/portal-working-copy-match.server'
import {
  isImmersiveConfiguration,
  type PortalPublicationSnapshot,
} from '../domain/portal-publication-snapshot'
import { APPROVED_DESTINATION_MAX_VALIDATION_AGE_MS } from '../destinations/approved-destination-age.server'
import {
  immersiveAssetIds,
  type ServableMediaUrls,
} from '../publication/public-portal-immersive.server'
import { resolvePortalMediaUrls } from '../media/resolve-portal-media-urls.server'
import type { PortalApprovedDestinationRepository } from '../destinations/portal-approved-destination-repository.port.server'
import type { PortalMediaAssetRepository } from '../media/portal-media-asset-repository.port.server'

export type PublishedPreviewInputsDeps = Readonly<{
  propertyGoogleReviewDestinationApi: PropertyGoogleReviewDestinationPublicApi
  destinationRepo: Pick<PortalApprovedDestinationRepository, 'listApprovedUris'>
  mediaRepo: Pick<PortalMediaAssetRepository, 'listServableIds'>
  clock: () => Date
}>

export type PublishedPreviewInputs = Readonly<{
  googleReviewAvailable: boolean
  approvedUris: ReadonlySet<string>
  mediaUrls: ServableMediaUrls
}>

export async function readPublishedPreviewInputs(
  deps: PublishedPreviewInputsDeps,
  scope: Readonly<{ organizationId: OrganizationId; propertyId: PropertyId }>,
  snapshot: PortalPublicationSnapshot,
): Promise<PublishedPreviewInputs> {
  const { configuration } = snapshot
  if (!isImmersiveConfiguration(configuration)) {
    return { approvedUris: new Set(), mediaUrls: {}, googleReviewAvailable: false }
  }
  const urls = configuration.linktree.enabled
    ? configuration.links.map((link) => link.url)
    : []
  const [destination, approved, mediaUrls] = await Promise.all([
    findVerifiedGoogleReviewDestination(deps, scope.organizationId, scope),
    urls.length === 0
      ? Promise.resolve([])
      : deps.destinationRepo.listApprovedUris(
          scope.organizationId,
          scope.propertyId,
          urls,
          new Date(deps.clock().getTime() - APPROVED_DESTINATION_MAX_VALIDATION_AGE_MS),
        ),
    resolvePortalMediaUrls(deps)(
      scope.organizationId,
      scope.propertyId,
      immersiveAssetIds(configuration),
    ),
  ])
  return {
    approvedUris: new Set(approved),
    mediaUrls,
    googleReviewAvailable:
      destination !== null && destinationMatchesSnapshot(destination, snapshot),
  }
}
