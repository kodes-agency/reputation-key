import type { GuestLocale } from '#/shared/domain/guest-locale'

export const LEGACY_PORTAL_PUBLICATION_SCHEMA_VERSION = 1 as const
export const PORTAL_PUBLICATION_SCHEMA_VERSION = 2 as const
/** First snapshot schema rendered by the Immersive Hub guest page. */
export const IMMERSIVE_HUB_SCHEMA_VERSION = 3 as const
export const PRESENTATION_SCHEMA_VERSION = 4 as const
export const PORTAL_LAYOUTS = ['heritage', 'poster', 'studio'] as const
export const PORTAL_RATING_QUESTIONS = [
  'stay',
  'visit',
  'appointment',
  'experience',
] as const

/** The manager's resolved choices. Suggestions and inheritance belong to the draft. */
export type PortalPresentation = Readonly<{
  layout: (typeof PORTAL_LAYOUTS)[number]
  ratingQuestion: (typeof PORTAL_RATING_QUESTIONS)[number]
}>

/** Null at Property level keeps an untouched draft on v3. Each null on an
 * override independently follows its Property. No category goes into the page.
 */
export type PresentationDraft = Readonly<{
  guestLayout?: PortalPresentation['layout'] | null
  ratingQuestion?: PortalPresentation['ratingQuestion'] | null
}>

export function resolvedPresentation(
  draft?: PresentationDraft | null,
): PortalPresentation | undefined {
  if (!draft?.guestLayout && !draft?.ratingQuestion) return undefined
  return {
    layout: draft.guestLayout ?? 'heritage',
    ratingQuestion: draft.ratingQuestion ?? 'experience',
  }
}

export const PRIMARY_GUEST_LOCALE = 'en' as const

// Historical pins. Snapshots are immutable and must verify forever, so these
// stay literal: they are never derived from a "current" pack, and adding a
// pack elsewhere must not change what a v1 or v2 digest covers.
export const LEGACY_V1_GUEST_LOCALE = 'en' as const
export const LEGACY_V1_LANGUAGE_PACK = 'guest-ui-en-v1' as const

export type PortalGuestLocale = GuestLocale

export type PortalBrandProfileSnapshot = Readonly<{
  displayName: string
  logoUrl: string | null
  defaultHeroImageUrl: string | null
  primaryColor: string
  backgroundColor: string
  textColor: string
  version: number
}>

export type PortalLocalizedContentSnapshot = Readonly<{
  title: string
  shortDescription: string
  heroImageUrl: string | null
}>

/**
 * The working copy as schema versions 1 and 2 were built from it. Publishing no
 * longer writes either (see `portal-publication-source.ts`), so these two types
 * remain only to describe what those configurations were made of, for the test
 * builder that proves historical rows still verify.
 */
export type LegacyPortalPublicationExperienceSource = Readonly<{
  primaryGuestLocale: PortalGuestLocale
  localeSet: readonly PortalGuestLocale[]
  languagePackVersions: Readonly<Partial<Record<PortalGuestLocale, string>>>
  localizedContent: Readonly<
    Partial<Record<PortalGuestLocale, PortalLocalizedContentSnapshot>>
  >
  brandProfile: PortalBrandProfileSnapshot
}>

export type LegacyPortalPublicationSource = Readonly<{
  portal: Readonly<{
    id: string
    name: string
    slug: string
    description: string | null
    heroImageUrl: string | null
    theme: Readonly<Record<string, string | number | boolean | null>> | null
    organizationName: string
  }>
  categories: ReadonlyArray<Readonly<{ id: string; title: string; sortKey: string }>>
  links: ReadonlyArray<
    Readonly<{
      id: string
      label: string
      url: string
      categoryId: string | null
      sortKey: string
    }>
  >
  privateFeedbackThreshold: number
  organizationId: string
  propertyId: string
  /** Missing only for immutable pre-localization snapshots and legacy classification. */
  experience?: LegacyPortalPublicationExperienceSource
}>

export type VerifiedPublicationDestination = Readonly<{
  state: 'verified'
  uri: string
  retrievedAt: Date
  sourceEpoch: number
  profileVersion: number
}>

/** The review gateway and the Google destination binding every schema version carries. */
type PortalPublicationGatewayFacts = Readonly<{
  reviewGateway: Readonly<{
    privateFeedbackThreshold: number
    googleReview: Readonly<{ status: 'available'; uri: string }>
  }>
  googleReviewBinding: Readonly<{
    retrievedAt: string
    sourceEpoch: number
    profileVersion: number
  }>
}>

type PortalPublicationConfigurationBase = PortalPublicationGatewayFacts &
  Readonly<{
    portal: LegacyPortalPublicationSource['portal']
    categories: LegacyPortalPublicationSource['categories']
    links: LegacyPortalPublicationSource['links']
  }>

export type LegacyPortalPublicationConfiguration = PortalPublicationConfigurationBase &
  Readonly<{
    schemaVersion: typeof LEGACY_PORTAL_PUBLICATION_SCHEMA_VERSION
    guestLocale: typeof LEGACY_V1_GUEST_LOCALE
    languagePackVersion: typeof LEGACY_V1_LANGUAGE_PACK
  }>

export type LocalizedPortalPublicationConfiguration = PortalPublicationConfigurationBase &
  Readonly<{
    schemaVersion: typeof PORTAL_PUBLICATION_SCHEMA_VERSION
    guestLocale: PortalGuestLocale
    languagePackVersion: string
    localeSet: readonly PortalGuestLocale[]
    languagePackVersions: Readonly<Partial<Record<PortalGuestLocale, string>>>
    localizedContent: Readonly<
      Partial<Record<PortalGuestLocale, PortalLocalizedContentSnapshot>>
    >
    brandProfile: PortalBrandProfileSnapshot
  }>

// ── schema version 3: the Immersive Hub shape ────────────────────────────────
//
// A reader must preserve every named field because its parsed JSON is digested.
// reviewGateway.skipPrivateRating is an optional v3 key, written only when true.
// Absence reads as false, so switched-off publications keep their earlier bytes.
// Reader and writer ship together under forward-only recovery and the older-image
// startup fence (ADR 0061, 2026-11-02 note; ADR 0038, 2026-10-12 amendment).

/**
 * A piece of guest-facing text. `fallbackFrom` is null when the text was
 * written in its own locale, and names the locale it was copied from when the
 * publication filled a gap from the fallback language.
 */
export type PortalSnapshotText = Readonly<{
  value: string
  fallbackFrom: PortalGuestLocale | null
}>

export type ImmersiveLocalizedContent = Readonly<{
  title: PortalSnapshotText
  /** For `og:description` only; the Immersive Hub never renders it. */
  shortDescription: PortalSnapshotText
  /** Empty when the portal has no hero photo. */
  heroAlt: PortalSnapshotText
  linktreeTitle: PortalSnapshotText
}>

/** One locale's wording of a link, written or copied as a unit. */
export type ImmersiveLinkText = Readonly<{
  label: string
  line: string | null
  fallbackFrom: PortalGuestLocale | null
}>

/** A link tile, in display order: the array position is the order. */
export type ImmersiveLink = Readonly<{
  id: string
  url: string
  /** Names an icon in the guest page's icon map; null shows the default tile. */
  iconKey: string | null
  /** A Portal media asset, turned into a URL when the page is read. */
  imageAssetId: string | null
  texts: Readonly<Partial<Record<PortalGuestLocale, ImmersiveLinkText>>>
}>

export type ImmersiveMediaReference = Readonly<{
  assetId: string
  width: number
  height: number
}>

export type ImmersiveHeroReference = ImmersiveMediaReference &
  Readonly<{ focalX: number; focalY: number }>

export type ImmersiveBrandProfile = Readonly<{
  displayName: string
  wordmark: string | null
  logo: ImmersiveMediaReference | null
  hero: ImmersiveHeroReference | null
  accentColour: string
  fieldColour: string
  lookVersion: number
}>

export type ImmersivePortalPublicationConfiguration = Omit<
  PortalPublicationGatewayFacts,
  'reviewGateway'
> &
  Readonly<{
    reviewGateway: PortalPublicationGatewayFacts['reviewGateway'] &
      Readonly<{
        /** Absent in snapshots published before this setting existed; reads as false. */
        skipPrivateRating?: boolean
      }>
  }> &
  Readonly<{
    schemaVersion: typeof IMMERSIVE_HUB_SCHEMA_VERSION
    portal: Readonly<{ id: string; slug: string }>
    /** The primary locale; it is also `localeSet[0]`. */
    guestLocale: PortalGuestLocale
    /** The generation 2 pack of the primary locale. */
    languagePackVersion: string
    localeSet: readonly PortalGuestLocale[]
    languagePackVersions: Readonly<Partial<Record<PortalGuestLocale, string>>>
    localizedContent: Readonly<
      Partial<Record<PortalGuestLocale, ImmersiveLocalizedContent>>
    >
    linktree: Readonly<{ enabled: boolean }>
    links: readonly ImmersiveLink[]
    brandProfile: ImmersiveBrandProfile
    /** An IANA time zone: deadlines on the page read in it. */
    timeZone: string
    /** Which texts began as AI drafts, for history only. Never reaches a guest. */
    provenance?: Readonly<{ aiDraftTextKeys: readonly string[] }>
  }>

// Only schema 4 has presentation fields. A schema 3 snapshot keeps its exact shape.
export type ImmersiveSnapshotConfiguration =
  | ImmersivePortalPublicationConfiguration
  | (Omit<ImmersivePortalPublicationConfiguration, 'schemaVersion'> &
      Readonly<{
        schemaVersion: typeof PRESENTATION_SCHEMA_VERSION
        presentation: PortalPresentation
      }>)

export type PortalPublicationConfiguration =
  | LegacyPortalPublicationConfiguration
  | LocalizedPortalPublicationConfiguration
  | ImmersiveSnapshotConfiguration

/** All live readers and restore checks use the same explicit version allowlist. */
export function isImmersiveConfiguration(
  configuration: PortalPublicationConfiguration,
): configuration is ImmersiveSnapshotConfiguration {
  return (
    configuration.schemaVersion === IMMERSIVE_HUB_SCHEMA_VERSION ||
    configuration.schemaVersion === PRESENTATION_SCHEMA_VERSION
  )
}

/**
 * Whether a configuration carries a locale set and a language-pack map: schema
 * version 2 and every later version. The one place that answers the question,
 * so a new schema version changes a single line instead of eleven branches.
 * What else the configuration carries (the v2 brand profile and content, or
 * the immersive ones) still depends on the exact version.
 */
export function isLocalizedConfiguration<C extends { readonly schemaVersion: number }>(
  configuration: C,
): configuration is Extract<C, { readonly schemaVersion: 2 | 3 | 4 }> {
  return configuration.schemaVersion >= PORTAL_PUBLICATION_SCHEMA_VERSION
}

/** The language-pack generation a snapshot schema version may carry (ADR 0061). */
export function languagePackGenerationOf(schemaVersion: number): 1 | 2 {
  return schemaVersion >= IMMERSIVE_HUB_SCHEMA_VERSION ? 2 : 1
}

export type PortalPublicationSnapshot = Readonly<{
  id: string
  organizationId: string
  propertyId: string
  portalId: string
  version: number
  configurationDigest: string
  configuration: PortalPublicationConfiguration
  destinationUri: string
  destinationRetrievedAt: Date
  destinationSourceEpoch: number
  destinationProfileVersion: number
  createdBy: string
  createdAt: Date
}>

export type PortalPublicationActivation = Readonly<{
  id: string
  organizationId: string
  propertyId: string
  portalId: string
  snapshotId: string
  activationSequence: number
  kind: 'publish' | 'rollback'
  activatedBy: string
  activatedAt: Date
  deactivatedAt: Date | null
  deactivationReason: 'disabled' | 'archived' | 'replaced' | null
}>
