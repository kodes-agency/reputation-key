// Portal context — what the editor's live preview shows: the guest page of one
// Portal, as an immersive description, from either the working
// copy (the draft) or the verified version guests can open now (live).
//
// Pure. Two rules shape it:
//
//  - It carries no address. The guest page never sees a destination (a tap goes
//    through the tracked click endpoint by link id), and a preview that listed
//    one would leak an address nobody has approved. A tile whose address is not
//    approved is therefore a placeholder (`awaiting_approval` or
//    `not_approved`): it keeps its words so the manager can tell which tile it
//    is, and nothing else.
//  - It is lenient where publishing is strict. A draft with a gap still shows,
//    filled the way publishing will fill it, so a manager sees what a guest in
//    that language would read. Whether the gap blocks publishing is Review's
//    job. The rule is per field. Wording a Property wrote (title, short
//    description, photo description) and a tile's words copy the primary
//    language in, tagged with `fallbackFrom`. The Linktree title does not: it
//    is one title per language with a "Use default" reset, so a language with
//    none reads its language pack's default, never another language's title.

import {
  resolvedPresentation,
  type PresentationDraft,
} from '../domain/portal-publication-snapshot'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import {
  isImmersiveConfiguration,
  type PortalPublicationSnapshot,
} from '../domain/portal-publication-snapshot'
import { linktreeDefaultTitle } from '../domain/portal-linktree'
import { hasPropertyWording } from '../domain/property-wording'
import {
  DEFAULT_PORTAL_ACCENT,
  fieldColourOf,
  type ImmersivePublicationContent,
  type PortalPublicationSource,
} from '../domain/portal-publication-source'
import type {
  PortalLinktreeDestinationState,
  PortalLinktreeView,
} from '../domain/portal-linktree-view'
import type { Portal } from '../domain/types'
import { portalMediaPublicPath } from '#/shared/domain/portal-media'
import type { PropertyLookMedia } from '../look/property-look-media.server'
import {
  immersiveAssetIds,
  presentImmersivePortal,
  type ImmersivePage,
  type ServableMediaUrls,
} from '../publication/public-portal-immersive.server'
import type { PublicImmersiveExperience, PublicPortalText } from '../public-api'

export const PORTAL_PREVIEW_SOURCES = Object.freeze(['draft', 'live'] as const)
export type PortalPreviewSource = (typeof PORTAL_PREVIEW_SOURCES)[number]

/**
 * `ready` is a tile guests would open. The other two are draft tiles whose
 * address is not approved. Only the editor draws placeholders. Review warns
 * separately and draws the same links publication keeps. `awaiting_approval`
 * is a request an account admin has yet to answer. `not_approved` covers
 * disabled, quarantined and unreviewed legacy addresses.
 */
export type PortalPreviewLinkState = 'ready' | 'awaiting_approval' | 'not_approved'

function linkStateOf(approval: PortalLinktreeDestinationState): PortalPreviewLinkState {
  if (approval === 'approved') return 'ready'
  return approval === 'pending' ? 'awaiting_approval' : 'not_approved'
}

export type PortalPreviewLink = Readonly<{
  id: string
  state: PortalPreviewLinkState
  iconKey: string | null
  imageUrl: string | null
  label: string
  line: string | null
  fallbackFrom: GuestLocale | null
}>

/** One language of the page: `PublicImmersiveExperience`, with preview tiles. */
export type PortalPreviewExperience = Readonly<
  Omit<PublicImmersiveExperience, 'links'> & { links: readonly PortalPreviewLink[] }
>

/**
 * What a preview was drawn from: the draft, the version guests are served
 * (`live`), or any published version chosen from the History (`version`).
 */
export type PortalPreviewOrigin = PortalPreviewSource | 'version'

export type PortalPreview = Readonly<{
  portalId: string
  source: PortalPreviewOrigin
  /** The published version being shown; null for the draft. */
  version: number | null
  primaryLocale: GuestLocale
  /** Every language the page offers, the primary first. */
  locales: readonly GuestLocale[]
  /** Ratings at or below this inclusive value are offered a private note. */
  privateFeedbackThreshold: number
  skipPrivateRating: boolean
  /** The draft's verified destination, or a match to this version's pinned destination. */
  googleReviewAvailable: boolean
  experiences: Readonly<Partial<Record<GuestLocale, PortalPreviewExperience>>>
}>

export type PortalPreviewUnavailableReason =
  /** No version is live (never published, or switched off). */
  | 'not_published'
  /** The live version was published with the earlier page design, which this preview does not draw. */
  | 'earlier_design'
  /** The live version cannot be shown in every language it offers. */
  | 'incomplete'
  /** A personal Portal's review must not repeat a staff name in the draft. */
  | 'private_wording'

export type PortalPreviewOutcome =
  | Readonly<{ status: 'ready'; preview: PortalPreview }>
  | Readonly<{
      status: 'unavailable'
      source: PortalPreviewOrigin
      reason: PortalPreviewUnavailableReason
    }>

// ── The draft ────────────────────────────────────────────────────────────────

type PreviewProfile = PresentationDraft &
  Readonly<{
    displayName: string
    wordmark: string | null
    primaryColor: string
    backgroundColor: string
    backgroundMode: 'auto' | 'manual'
  }>

type PreviewContent = Readonly<{
  locale: GuestLocale
  title: string
  shortDescription: string
  heroAltText: string | null
}>

type PreviewOverride = Readonly<{
  locale: GuestLocale
  title: string | null
  shortDescription: string | null
}>

export type DraftPortalPreviewInput = Readonly<{
  googleReviewAvailable: boolean
  portal: Pick<
    Portal,
    | 'id'
    | 'name'
    | 'publicName'
    | 'description'
    | 'primaryGuestLocale'
    | 'additionalGuestLocales'
    | 'linktreeEnabled'
    | 'privateFeedbackThreshold'
    | 'skipPrivateRating'
  >
  linktree: PortalLinktreeView
  /**
   * The Property's look with the Portal's own groups laid over it
   * (`applyPortalLook`); null while the Property has no Brand Profile.
   */
  profile: PreviewProfile | null
  /**
   * The photograph and logo of that look, from uploaded assets that may still be
   * served. A page only ever draws these: an address left on the profile (or
   * typed into an override) is not published, so it is not previewed either.
   */
  media: PropertyLookMedia
  /** The Property's wording, with the photo descriptions the Portal shows (`withPortalHeroAlt`). */
  content: readonly PreviewContent[]
  overrides: readonly PreviewOverride[]
  /** The Property's IANA time zone. */
  timeZone: string
}>

const isWritten = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value.trim().length > 0

const firstWritten = (...candidates: ReadonlyArray<string | null | undefined>) =>
  candidates.find(isWritten)

function localeSetOf(portal: DraftPortalPreviewInput['portal']): GuestLocale[] {
  return [portal.primaryGuestLocale, ...portal.additionalGuestLocales].filter(
    (locale, index, all) => all.indexOf(locale) === index,
  )
}

const own = (value: string): PublicPortalText => ({ value, fallbackFrom: null })

/**
 * A text in `locale`: its own wording when written, else the primary language's
 * copied in and tagged, else `last`. Publishing fills a gap the same way, which
 * keeps the page's `lang` honest for the copied text.
 */
function textIn(
  locale: GuestLocale,
  primary: GuestLocale,
  writtenIn: (locale: GuestLocale) => string | undefined,
  last: string,
): PublicPortalText {
  const written = writtenIn(locale)
  if (written !== undefined) return own(written)
  const copied = locale === primary ? undefined : writtenIn(primary)
  if (copied !== undefined) return { value: copied, fallbackFrom: primary }
  return own(last)
}

/**
 * The look as the page draws it. The field follows the accent unless the look
 * chose it by hand (the same rule publishing applies, `fieldColourOf`); the
 * page's own resolver still guards legibility.
 */
function brandOf(input: DraftPortalPreviewInput): PublicImmersiveExperience['brand'] {
  const { profile, portal, media } = input
  const accentColour = profile?.primaryColor ?? DEFAULT_PORTAL_ACCENT
  const fieldColour = fieldColourOf(
    profile?.backgroundMode ?? 'auto',
    profile?.backgroundColor ?? '',
    accentColour,
  )
  const { hero, logo } = media
  return {
    displayName: firstWritten(profile?.displayName) ?? portal.publicName ?? portal.name,
    wordmark: firstWritten(profile?.wordmark) ?? null,
    logo: logo ? { url: logo.url, width: logo.width, height: logo.height } : null,
    hero: hero
      ? {
          url: hero.url,
          width: hero.width,
          height: hero.height,
          focalX: hero.focalX,
          focalY: hero.focalY,
        }
      : null,
    accentColour,
    fieldColour,
  }
}

function contentOf(
  input: DraftPortalPreviewInput,
  locale: GuestLocale,
): PortalPreviewExperience['content'] {
  const { portal, content, overrides } = input
  const primary = portal.primaryGuestLocale
  const contentIn = (code: GuestLocale) => content.find((row) => row.locale === code)
  const overrideIn = (code: GuestLocale) => overrides.find((row) => row.locale === code)
  // A language has wording only when the Property wrote some for it; a Portal
  // override then replaces it (the same rule the coverage read applies).
  const wordingIn = (key: 'title' | 'shortDescription') => (code: GuestLocale) => {
    const row = contentIn(code)
    if (!hasPropertyWording(row)) return undefined
    return firstWritten(overrideIn(code)?.[key], row[key])
  }
  const heroAltIn = (code: GuestLocale) => firstWritten(contentIn(code)?.heroAltText)
  // A description belongs to a photo: with none shown (the Property has none, a
  // Portal chose none, or an image was taken down) the page is described by
  // nothing, as publishing leaves it.
  const hasHeroAlt = input.media.hero !== null && heroAltIn(primary) !== undefined
  // The Linktree view already carries the titles a manager wrote.
  const customTitle = firstWritten(input.linktree.titles[locale])
  return {
    title: textIn(locale, primary, wordingIn('title'), portal.publicName ?? portal.name),
    shortDescription: textIn(
      locale,
      primary,
      wordingIn('shortDescription'),
      portal.description ?? '',
    ),
    // An empty alt text marks the photo decorative; it is never "missing".
    heroAlt: hasHeroAlt ? textIn(locale, primary, heroAltIn, '') : own(''),
    linktreeTitle: own(customTitle ?? linktreeDefaultTitle(locale)),
  }
}

function linksOf(
  input: DraftPortalPreviewInput,
  locale: GuestLocale,
): readonly PortalPreviewLink[] {
  const primary = input.portal.primaryGuestLocale
  return input.linktree.links.map((link): PortalPreviewLink => {
    const textFor = (code: GuestLocale) =>
      link.texts.find((text) => text.locale === code && isWritten(text.label))
    const written = textFor(locale)
    const copied =
      written === undefined && locale !== primary ? textFor(primary) : undefined
    const used = written ?? copied
    return {
      id: link.id,
      state: linkStateOf(link.destination.state),
      iconKey: link.iconKey,
      // The view already leaves out a photo that may no longer be served.
      imageUrl: link.imageAssetId ? portalMediaPublicPath(link.imageAssetId) : null,
      label: used?.label ?? '',
      line: used?.line ?? null,
      fallbackFrom: copied ? primary : null,
    }
  })
}

/** The page as the working copy would publish it, in every language the Portal offers. */
export function buildDraftPortalPreview(input: DraftPortalPreviewInput): PortalPreview {
  const { portal } = input
  const primary = portal.primaryGuestLocale
  const locales = localeSetOf(portal)
  const brand = brandOf(input)
  const presentation = resolvedPresentation(input.profile)
  const experiences = Object.fromEntries(
    locales.map((locale): [GuestLocale, PortalPreviewExperience] => [
      locale,
      {
        ...(presentation ? { presentation } : {}),
        timeZone: input.timeZone,
        brand,
        content: contentOf(input, locale),
        linktree: { enabled: portal.linktreeEnabled },
        links: linksOf(input, locale),
      },
    ]),
  )
  return {
    portalId: String(portal.id),
    source: 'draft',
    version: null,
    primaryLocale: primary,
    locales,
    privateFeedbackThreshold: portal.privateFeedbackThreshold,
    skipPrivateRating: portal.skipPrivateRating,
    googleReviewAvailable: input.googleReviewAvailable,
    experiences,
  }
}

/** The working-copy reader already limits draft links and media to approved,
 * servable items. Use those exact rows, including the resolved look, for the
 * review phones. A second read could show an edit outside the reviewed digest. */
export function buildReviewPortalPreview(
  draft: PortalPublicationSource,
  content: ImmersivePublicationContent,
  googleReviewAvailable: boolean,
): PortalPreviewOutcome {
  const mediaUrls = Object.fromEntries(
    immersiveAssetIds(content).map((id) => [id, portalMediaPublicPath(id)]),
  )
  return resolvedPreview({
    configuration: {
      ...content,
      ...(draft.presentation ? { presentation: draft.presentation } : {}),
    },
    source: 'draft',
    version: null,
    privateFeedbackThreshold: draft.privateFeedbackThreshold,
    skipPrivateRating: draft.skipPrivateRating,
    googleReviewAvailable,
    mediaUrls,
  })
}

// ── The live version ─────────────────────────────────────────────────────────

export type LivePortalPreviewInput = Readonly<{
  googleReviewAvailable: boolean
  /** A snapshot that already passed `verifyPortalPublicationSnapshot`. */
  snapshot: PortalPublicationSnapshot
  /** The addresses an account admin currently stands behind, as the guest edge reads them. */
  approvedUris: ReadonlySet<string>
  /** The address of each image the version names that may still be served; one not listed is not drawn. */
  mediaUrls?: ServableMediaUrls
}>

/**
 * The version guests can open now, drawn from the verified snapshot the way the
 * public edge serves it: only addresses still approved, none when the Linktree
 * is off, and media only from what may be served.
 */
export function buildLivePortalPreview(
  input: LivePortalPreviewInput,
): PortalPreviewOutcome {
  return buildPublishedPortalPreview(input, 'live')
}

/**
 * Any published version, chosen from the History, drawn by the same rules as
 * the live one: what guests would be served if that version were live now.
 * The snapshot has already passed `verifyPortalPublicationSnapshot`.
 */
export function buildVersionPortalPreview(
  input: LivePortalPreviewInput,
): PortalPreviewOutcome {
  return buildPublishedPortalPreview(input, 'version')
}

function buildPublishedPortalPreview(
  {
    snapshot,
    approvedUris,
    mediaUrls = {},
    googleReviewAvailable,
  }: LivePortalPreviewInput,
  source: Exclude<PortalPreviewOrigin, 'draft'>,
): PortalPreviewOutcome {
  const configuration = snapshot.configuration
  if (!isImmersiveConfiguration(configuration)) {
    return { status: 'unavailable', source, reason: 'earlier_design' }
  }
  return resolvedPreview({
    configuration: {
      ...configuration,
      links: configuration.links.filter((link) => approvedUris.has(link.url)),
    },
    source,
    version: snapshot.version,
    privateFeedbackThreshold: configuration.reviewGateway.privateFeedbackThreshold,
    skipPrivateRating: configuration.reviewGateway.skipPrivateRating === true,
    googleReviewAvailable,
    mediaUrls,
  })
}

function resolvedPreview({
  configuration,
  source,
  version,
  privateFeedbackThreshold,
  skipPrivateRating,
  googleReviewAvailable,
  mediaUrls,
}: Pick<
  PortalPreview,
  | 'source'
  | 'version'
  | 'privateFeedbackThreshold'
  | 'skipPrivateRating'
  | 'googleReviewAvailable'
> &
  Readonly<{
    configuration: ImmersivePage
    mediaUrls: ServableMediaUrls
  }>): PortalPreviewOutcome {
  const published = configuration.linktree.enabled ? configuration.links : []
  const entries = configuration.localeSet.map((locale) => {
    const presented = presentImmersivePortal(configuration, locale, published, mediaUrls)
    return [locale, presented?.immersive] as const
  })
  const experiences: Partial<Record<GuestLocale, PortalPreviewExperience>> = {}
  for (const [locale, immersive] of entries) {
    if (!immersive) {
      return { status: 'unavailable', source, reason: 'incomplete' }
    }
    experiences[locale] = {
      ...immersive,
      links: immersive.links.map((link) => ({ ...link, state: 'ready' as const })),
    }
  }
  return {
    status: 'ready',
    preview: {
      portalId: configuration.portal.id,
      source,
      version,
      primaryLocale: configuration.guestLocale,
      locales: configuration.localeSet,
      privateFeedbackThreshold,
      skipPrivateRating,
      googleReviewAvailable,
      experiences,
    },
  }
}
