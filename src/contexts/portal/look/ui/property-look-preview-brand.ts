// The preview's brand with the draft laid over it: the page follows the person's
// edits as they make them, without waiting for the autosave and a re-read. The
// guest page still resolves the colours itself (and falls back where it must),
// so what is drawn is what a guest would get once the draft is published.
//
// A portal can have its own photo, colours, or name and logo (ADR 0070). The
// page the server read already has them, and the Property's draft reaches only
// the parts the portal follows, so the draft is laid over those alone.
import type {
  PortalLookSources,
  PortalPreviewExperience,
} from '#/contexts/portal/application/portal-management-contracts'
import { lookFieldOf } from '#/shared/domain/portal-look-readout'
import { followsPart, type LookPart } from './property-look-reach'
import {
  resolvedPresentation,
  type PresentationDraft,
} from '#/contexts/portal/application/portal-management-contracts'
import type { LookDraft } from './property-look-rules'

type Brand = PortalPreviewExperience['brand']

/**
 * The page's own photograph and logo, as the person has them now (a photograph
 * just chosen in the dialog, a focal point still being dragged), which the
 * preview draws in place of what it last read from the server.
 */
export type PreviewMedia = Readonly<{
  hero: NonNullable<Brand['hero']> | null
  logo: NonNullable<Brand['logo']> | null
}>

const heroOf = (hero: NonNullable<Brand['hero']>) => ({
  url: hero.url,
  width: hero.width,
  height: hero.height,
  focalX: hero.focalX,
  focalY: hero.focalY,
})

export function previewBrandOf(
  brand: Brand,
  draft: LookDraft,
  showPhoto: boolean,
  media?: PreviewMedia,
  sources?: PortalLookSources,
): Brand {
  const reaches = (part: LookPart) => sources === undefined || followsPart(sources, part)
  const hero = media ? media.hero : brand.hero
  const logo = media ? media.logo : brand.logo
  const field = lookFieldOf({
    accent: draft.accent,
    backgroundMode: draft.backgroundMode,
    backgroundColour: draft.field,
  })
  const wordmark = draft.wordmark.trim()
  return {
    ...brand,
    ...(field === null || !reaches('colours')
      ? {}
      : { accentColour: draft.accent, fieldColour: field }),
    ...(reaches('identity')
      ? {
          wordmark: wordmark === '' ? null : wordmark,
          logo: logo ? { url: logo.url, width: logo.width, height: logo.height } : null,
        }
      : {}),
    ...(reaches('photo') ? { hero: showPhoto && hero ? heroOf(hero) : null } : {}),
  }
}

/** The server already resolved a portal's own fields. Only replace those it follows. */
export function previewPresentationOf(
  experience: PortalPreviewExperience,
  draft: PresentationDraft,
  sources?: PortalLookSources,
) {
  return resolvedPresentation({
    guestLayout:
      sources?.layout === 'portal' ? experience.presentation?.layout : draft.guestLayout,
    ratingQuestion:
      sources?.question === 'portal'
        ? experience.presentation?.ratingQuestion
        : draft.ratingQuestion,
  })
}
