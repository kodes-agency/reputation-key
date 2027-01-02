import { createHash } from 'node:crypto'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { GUEST_LOCALE_METADATA } from '#/shared/domain/guest-locale'
import { portalError } from '../domain/errors'
import {
  IMMERSIVE_HUB_SCHEMA_VERSION,
  PRESENTATION_SCHEMA_VERSION,
  LEGACY_PORTAL_PUBLICATION_SCHEMA_VERSION,
  PORTAL_PUBLICATION_SCHEMA_VERSION,
  LEGACY_V1_GUEST_LOCALE,
  LEGACY_V1_LANGUAGE_PACK,
  type ImmersiveSnapshotConfiguration,
  type LocalizedPortalPublicationConfiguration,
  type PortalPublicationActivation,
  type PortalPublicationConfiguration,
  type PortalPublicationSnapshot,
  type VerifiedPublicationDestination,
} from '../domain/portal-publication-snapshot'
import {
  resolvePortalPublication,
  type PortalPublicationSource,
  type PublicationBlocker,
  type PublicationTextKey,
} from '../domain/portal-publication-source'
import { assertCompletePortalPublicationExperience } from '../domain/portal-experience'
import { portalPresentationSchema } from './portal-immersive-configuration-schema.server'
import { isCompleteImmersiveConfiguration } from '../domain/portal-immersive-snapshot'

/** SHA-256 over the RFC 8785 canonical form: the digest every snapshot row stores. */
export function digestPortalPublicationConfiguration(
  configuration: PortalPublicationConfiguration,
): string {
  return createHash('sha256')
    .update(canonicalizeRfc8785(configuration), 'utf8')
    .digest('hex')
}

/**
 * The facts every publication input states about itself, whatever schema
 * version it will write: who it is for, which version it is, and the verified
 * Google destination pinned to it. The test builder for earlier versions shares
 * it, so they cannot disagree about what an acceptable envelope is.
 */
export type PublicationEnvelope = Readonly<{
  id: string
  portalId: string
  organizationId: string
  propertyId: string
  version: number
  source: Readonly<{
    portal: Readonly<{ id: string }>
    organizationId: string
    propertyId: string
    privateFeedbackThreshold: number
  }>
  destination: VerifiedPublicationDestination
  createdBy: string
  createdAt: Date
}>

type PublicationInput = PublicationEnvelope &
  Readonly<{ source: PortalPublicationSource }>

/** Every identifier is present and the source agrees with the declared scope. */
function hasConsistentPublicationScope(input: PublicationEnvelope): boolean {
  return (
    input.id.length > 0 &&
    input.portalId.length > 0 &&
    input.organizationId.length > 0 &&
    input.propertyId.length > 0 &&
    input.createdBy.length > 0 &&
    input.source.portal.id === input.portalId &&
    input.source.organizationId === input.organizationId &&
    input.source.propertyId === input.propertyId
  )
}

/** Every field of the verified Google destination binding is present and in range. */
function isCompleteVerifiedDestination(
  destination: VerifiedPublicationDestination,
): boolean {
  return (
    destination.state === 'verified' &&
    destination.uri.length > 0 &&
    !Number.isNaN(destination.retrievedAt.getTime()) &&
    Number.isSafeInteger(destination.sourceEpoch) &&
    destination.sourceEpoch >= 0 &&
    Number.isSafeInteger(destination.profileVersion) &&
    destination.profileVersion >= 1
  )
}

export function assertPublicationEnvelope(input: PublicationEnvelope): void {
  if (!hasConsistentPublicationScope(input)) {
    throw portalError(
      'publication_snapshot_unavailable',
      'Portal publication scope is incomplete or inconsistent',
    )
  }
  if (!Number.isSafeInteger(input.version) || input.version < 1) {
    throw portalError(
      'publication_snapshot_unavailable',
      'Portal publication version must be a positive integer',
    )
  }
  if (
    !Number.isInteger(input.source.privateFeedbackThreshold) ||
    input.source.privateFeedbackThreshold < 1 ||
    input.source.privateFeedbackThreshold > 5
  ) {
    throw portalError(
      'publication_snapshot_unavailable',
      'Portal publication requires a private-feedback threshold from 1 to 5',
    )
  }
  if (
    !isCompleteVerifiedDestination(input.destination) ||
    Number.isNaN(input.createdAt.getTime())
  ) {
    throw portalError(
      'google_review_destination_unavailable',
      'Portal publication requires a complete verified Google destination binding',
    )
  }
}

const TEXT_KEY_WORDING = {
  title: 'title',
  shortDescription: 'short description',
  heroAlt: 'photo description',
} as const

const wordingNameOf = (key: PublicationTextKey): string =>
  key.startsWith('link:')
    ? 'link wording'
    : TEXT_KEY_WORDING[key as keyof typeof TEXT_KEY_WORDING]

/** What a manager is told about each thing that stops a publication. */
function describeBlocker(blocker: PublicationBlocker): string {
  switch (blocker.code) {
    case 'primary_text_missing':
      return `Write the ${wordingNameOf(blocker.key)} in the main language (${GUEST_LOCALE_METADATA[blocker.locale].englishName}) before publishing`
    case 'language_pack_missing':
      return `The customer wording for ${GUEST_LOCALE_METADATA[blocker.locale].englishName} isn’t ready yet, so that language can’t be published`
    case 'time_zone_invalid':
      return 'Set a valid time zone for this Property before publishing'
  }
}

/** The configuration publishing `source` against `destination` would store; refused with the first blocker. */
function buildPublicationConfiguration(
  source: PortalPublicationSource,
  destination: VerifiedPublicationDestination,
): ImmersiveSnapshotConfiguration {
  if (
    source.presentation &&
    !portalPresentationSchema.safeParse(source.presentation).success
  ) {
    throw portalError(
      'publication_snapshot_unavailable',
      'Choose a supported layout and question',
    )
  }
  const { blockers, content } = resolvePortalPublication(source)
  const [first] = blockers
  if (first) {
    throw portalError('publication_snapshot_unavailable', describeBlocker(first))
  }
  return {
    ...(source.presentation
      ? { schemaVersion: PRESENTATION_SCHEMA_VERSION, presentation: source.presentation }
      : { schemaVersion: IMMERSIVE_HUB_SCHEMA_VERSION }),
    ...content,
    reviewGateway: {
      privateFeedbackThreshold: source.privateFeedbackThreshold,
      ...(source.skipPrivateRating === true ? { skipPrivateRating: true } : {}),
      googleReview: { status: 'available', uri: destination.uri },
    },
    googleReviewBinding: {
      retrievedAt: destination.retrievedAt.toISOString(),
      sourceEpoch: destination.sourceEpoch,
      profileVersion: destination.profileVersion,
    },
  }
}

/**
 * The digest of what publishing `source` now would put live, or null when
 * nothing can be published yet (a blocker, or no verified destination). The
 * review hands it out and publication compares it with its own.
 */
export function reviewedPublicationDigest(
  source: PortalPublicationSource,
  destination: VerifiedPublicationDestination | null,
): string | null {
  if (
    destination === null ||
    (source.presentation &&
      !portalPresentationSchema.safeParse(source.presentation).success) ||
    resolvePortalPublication(source).blockers.length > 0
  ) {
    return null
  }
  return digestPortalPublicationConfiguration(
    buildPublicationConfiguration(source, destination),
  )
}

/** A live activation of `snapshotId`, as every go-live, republish and rollback writes it. */
export function newActivation<Kind extends PortalPublicationActivation['kind']>(
  input: Pick<
    PortalPublicationActivation,
    | 'id'
    | 'organizationId'
    | 'propertyId'
    | 'portalId'
    | 'snapshotId'
    | 'activationSequence'
    | 'activatedBy'
    | 'activatedAt'
  > & { kind: Kind },
): PortalPublicationActivation & { kind: Kind } {
  return { ...input, deactivatedAt: null, deactivationReason: null }
}

/**
 * A draft with a resolved presentation publishes v4. Untouched drafts
 * retain v3 and its digest. Both use the same publication checks: a source with a gap in its primary language, a
 * language without a pack or a Property without a usable time zone is refused
 * with the first thing to fix, never published as an earlier design.
 */
export function buildPortalPublicationSnapshot(
  input: PublicationInput,
): PortalPublicationSnapshot {
  assertPublicationEnvelope(input)
  const configuration = buildPublicationConfiguration(input.source, input.destination)
  const snapshot: PortalPublicationSnapshot = {
    // fallow-ignore-next-line code-duplication
    id: input.id,
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    portalId: input.portalId,
    version: input.version,
    configurationDigest: digestPortalPublicationConfiguration(configuration),
    configuration,
    destinationUri: input.destination.uri,
    destinationRetrievedAt: input.destination.retrievedAt,
    destinationSourceEpoch: input.destination.sourceEpoch,
    destinationProfileVersion: input.destination.profileVersion,
    createdBy: input.createdBy,
    createdAt: input.createdAt,
  }
  // A backstop for what no blocker names (a blank display name, a text past the
  // reader's limit): a snapshot the reader would refuse is never written, and
  // the manager hears it from here rather than from the commit's own guard.
  if (!verifyPortalPublicationSnapshot(snapshot)) {
    throw portalError(
      'publication_snapshot_unavailable',
      'The Portal’s content is incomplete or out of range, so it cannot be published',
    )
  }
  return snapshot
}

/** Scope, review-gateway range and destination binding all agree with the snapshot row. */
function hasConsistentSnapshotBinding(snapshot: PortalPublicationSnapshot): boolean {
  const configuration = snapshot.configuration
  return (
    snapshot.id.length > 0 &&
    snapshot.portalId.length > 0 &&
    snapshot.organizationId.length > 0 &&
    snapshot.propertyId.length > 0 &&
    snapshot.createdBy.length > 0 &&
    Number.isSafeInteger(snapshot.version) &&
    snapshot.version >= 1 &&
    configuration.portal.id === snapshot.portalId &&
    Number.isInteger(configuration.reviewGateway.privateFeedbackThreshold) &&
    configuration.reviewGateway.privateFeedbackThreshold >= 1 &&
    configuration.reviewGateway.privateFeedbackThreshold <= 5 &&
    configuration.reviewGateway.googleReview.status === 'available' &&
    configuration.reviewGateway.googleReview.uri === snapshot.destinationUri &&
    configuration.googleReviewBinding.retrievedAt ===
      snapshot.destinationRetrievedAt.toISOString() &&
    configuration.googleReviewBinding.sourceEpoch === snapshot.destinationSourceEpoch &&
    configuration.googleReviewBinding.profileVersion ===
      snapshot.destinationProfileVersion &&
    !Number.isNaN(snapshot.createdAt.getTime())
  )
}

/** The content required by the configuration's own schema version is present and complete. */
function hasCompleteSchemaVersionedContent(
  configuration: PortalPublicationConfiguration,
): boolean {
  // Exhaustive on purpose: adding a version to the union makes `unhandled`
  // stop being `never`, so this switch stops compiling. At runtime a version
  // this build cannot check still fails closed.
  switch (configuration.schemaVersion) {
    case LEGACY_PORTAL_PUBLICATION_SCHEMA_VERSION:
      return (
        configuration.guestLocale === LEGACY_V1_GUEST_LOCALE &&
        configuration.languagePackVersion === LEGACY_V1_LANGUAGE_PACK
      )
    case PORTAL_PUBLICATION_SCHEMA_VERSION:
      return hasCompleteLocalizedExperience(configuration)
    case PRESENTATION_SCHEMA_VERSION:
      return (
        portalPresentationSchema.safeParse(configuration.presentation).success &&
        isCompleteImmersiveConfiguration(configuration)
      )
    case IMMERSIVE_HUB_SCHEMA_VERSION:
      return isCompleteImmersiveConfiguration(configuration)
    default: {
      const unhandled: never = configuration
      void unhandled
      return false
    }
  }
}

function hasCompleteLocalizedExperience(
  configuration: LocalizedPortalPublicationConfiguration,
): boolean {
  try {
    assertCompletePortalPublicationExperience({
      primaryGuestLocale: configuration.guestLocale,
      localeSet: configuration.localeSet,
      languagePackVersions: configuration.languagePackVersions,
      localizedContent: configuration.localizedContent,
      brandProfile: configuration.brandProfile,
    })
    return true
  } catch {
    return false
  }
}

/** Fail-closed integrity check for content read back from durable storage. */
export function verifyPortalPublicationSnapshot(
  snapshot: PortalPublicationSnapshot,
): boolean {
  if (!hasConsistentSnapshotBinding(snapshot)) return false
  const configuration = snapshot.configuration
  if (!hasCompleteSchemaVersionedContent(configuration)) return false
  return (
    digestPortalPublicationConfiguration(configuration) === snapshot.configurationDigest
  )
}
