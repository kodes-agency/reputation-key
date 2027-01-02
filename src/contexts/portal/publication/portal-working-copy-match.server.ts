// Compare the same resolved guest content for review, publication, history
// and staff copies. A v3 page has no presentation. Explicitly choosing the
// suggested values still changes what the guest will see.

import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { modernTimezone } from '#/shared/domain/timezones'
import {
  isImmersiveConfiguration,
  type PortalPublicationSnapshot,
  type VerifiedPublicationDestination,
} from '../domain/portal-publication-snapshot'
import {
  resolvePortalPublication,
  type ImmersivePublicationContent,
  type PortalPublicationSource,
} from '../domain/portal-publication-source'

type ComparableContent = Readonly<{
  organizationId: string
  propertyId: string
  privateFeedbackThreshold: number
  skipPrivateRating: boolean
  presentation?: PortalPublicationSource['presentation']
  content: ImmersivePublicationContent
}>

/** What an immersive snapshot published, in the shape of a working copy's resolved content. */
export function publishedContent(
  snapshot: PortalPublicationSnapshot,
): ComparableContent | null {
  const configuration = snapshot.configuration
  if (!isImmersiveConfiguration(configuration)) return null
  return {
    organizationId: snapshot.organizationId,
    propertyId: snapshot.propertyId,
    privateFeedbackThreshold: configuration.reviewGateway.privateFeedbackThreshold,
    skipPrivateRating: configuration.reviewGateway.skipPrivateRating === true,
    ...('presentation' in configuration
      ? { presentation: configuration.presentation }
      : {}),
    content: {
      portal: configuration.portal,
      guestLocale: configuration.guestLocale,
      languagePackVersion: configuration.languagePackVersion,
      localeSet: configuration.localeSet,
      languagePackVersions: configuration.languagePackVersions,
      localizedContent: configuration.localizedContent,
      linktree: configuration.linktree,
      links: configuration.links,
      brandProfile: configuration.brandProfile,
      // A snapshot is immutable and may hold the zone's old name, which the
      // Property no longer reads as: the same zone is not a pending change.
      timeZone: modernTimezone(configuration.timeZone),
      ...(configuration.provenance ? { provenance: configuration.provenance } : {}),
    },
  }
}

/**
 * The working copy, resolved exactly as publishing would resolve it. Every
 * field of an immersive snapshot is in here, so no change a guest could see goes
 * unnoticed.
 */
function comparableWorkingContent(
  workingCopy: PortalPublicationSource,
): ComparableContent {
  return {
    organizationId: workingCopy.organizationId,
    propertyId: workingCopy.propertyId,
    privateFeedbackThreshold: workingCopy.privateFeedbackThreshold,
    skipPrivateRating: workingCopy.skipPrivateRating,
    ...(workingCopy.presentation ? { presentation: workingCopy.presentation } : {}),
    content: resolvePortalPublication(workingCopy).content,
  }
}

export function workingCopyMatchesSnapshot(
  workingCopy: PortalPublicationSource,
  snapshot: PortalPublicationSnapshot,
): boolean {
  const published = publishedContent(snapshot)
  return (
    published !== null &&
    canonicalizeRfc8785(comparableWorkingContent(workingCopy)) ===
      canonicalizeRfc8785(published)
  )
}

/** A new staff page gets its own address, ordered link IDs and look version.
 * Everything guests will see, including the rating settings, must still match. */
export function staffCopyMatchesSource(
  source: PortalPublicationSource,
  copy: PortalPublicationSnapshot,
): boolean {
  const target = publishedContent(copy)?.content
  if (!target) return false
  return workingCopyMatchesSnapshot(
    {
      ...source,
      portal: { ...source.portal, ...target.portal },
      look: source.look && {
        ...source.look,
        lookVersion: target.brandProfile.lookVersion,
      },
      links: source.links.map((link, index) => ({
        ...link,
        id: target.links[index]?.id ?? link.id,
      })),
    },
    copy,
  )
}

/**
 * Is the snapshot still pinned to the Property's verified destination? The
 * guest edge opens the Google gateway only while all four facts agree, so a
 * disconnect and relink leaves every live Portal of the Property with a draft
 * that matches its content and a gateway that no longer opens.
 */
export function destinationMatchesSnapshot(
  destination: VerifiedPublicationDestination,
  snapshot: Pick<
    PortalPublicationSnapshot,
    | 'destinationUri'
    | 'destinationRetrievedAt'
    | 'destinationSourceEpoch'
    | 'destinationProfileVersion'
  >,
): boolean {
  return (
    destination.uri === snapshot.destinationUri &&
    destination.retrievedAt.getTime() === snapshot.destinationRetrievedAt.getTime() &&
    destination.sourceEpoch === snapshot.destinationSourceEpoch &&
    destination.profileVersion === snapshot.destinationProfileVersion
  )
}

/** What the workspace, review and publish command can put into a new version.
 * A temporarily unavailable destination cannot be pinned. A verified relink can.
 */
export function publicationDifferences(
  workingCopy: PortalPublicationSource,
  snapshot: PortalPublicationSnapshot | null,
  destination: VerifiedPublicationDestination | null,
  pendingCount: number,
) {
  const workingCopyDiffers =
    snapshot !== null && !workingCopyMatchesSnapshot(workingCopy, snapshot)
  const destinationMoved =
    snapshot !== null &&
    destination !== null &&
    !destinationMatchesSnapshot(destination, snapshot)
  return {
    workingCopyDiffers,
    destinationMoved,
    hasPendingChanges: pendingCount > 0 || workingCopyDiffers || destinationMoved,
  }
}
