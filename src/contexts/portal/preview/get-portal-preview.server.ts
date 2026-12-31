// Portal context — read the live preview of a Portal's guest page.
//
// Two sources: the draft (what the saved working copy would publish) and live
// (the active, verified version). Read-only, gated by `portal.read` in the
// Portal's Property like the other editor reads, and it writes nothing: no
// session, no rating, no click is recorded for a preview.
//
// The draft lays the Portal's own look (ADR 0070) over the Property's, with the
// same two functions the working-copy reader applies, so the preview shows what
// publishing would write: `applyPortalLook` over the Brand Profile before its
// images are resolved, and `withPortalHeroAlt` over the Property's wording.
//
// Live applies the guest edge's approval cut-off to the addresses, but not its
// other admission facts (Portal Health, the Property's status, the public-read
// decision): the page shown is the version guests are served when the Portal
// is open to them, and says nothing about whether it is open. A snapshot that
// fails verification when it is read is treated as absent (`not_published`),
// as the repository returns it.

import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type {
  PropertyFactsPublicApi,
  PropertyGoogleReviewDestinationPublicApi,
} from '#/contexts/property/public-api'
import type { AuthContext } from '#/shared/domain/auth-context'
import { portalId } from '#/shared/domain/ids'
import { buildPortalLinktreeView } from '../domain/portal-linktree-view'
import { applyPortalLook, withPortalHeroAlt } from '../domain/portal-look'
import { loadPortalOrThrow } from '../publication/load-accessible-portal.server'
import { findVerifiedGoogleReviewDestination } from '../publication/portal-publication-readiness.server'
import {
  buildDraftPortalPreview,
  buildLivePortalPreview,
  type PortalPreviewOutcome,
  type PortalPreviewSource,
} from './portal-preview.server'
import { readPublishedPreviewInputs } from './published-preview-inputs.server'
import { resolvePropertyLookMedia } from '../look/property-look-media.server'
import { listServableTileImageIds } from '../media/servable-tile-images.server'
import type { PortalApprovedDestinationRepository } from '../destinations/portal-approved-destination-repository.port.server'
import type { PortalExperienceRepository } from '../editor/portal-experience-repository.port.server'
import type { PortalLookRepository } from '../look/portal-look-repository.port.server'
import type { PortalMediaAssetRepository } from '../media/portal-media-asset-repository.port.server'
import type { PortalLinkRepository } from '../links/portal-link-repository.port.server'
import type { PortalPublicationRepository } from '../publication/portal-publication-repository.port.server'
import type { PortalRepository } from '../publication/portal-repository.port.server'
import type { Portal } from '../domain/types'

export type GetPortalPreviewInput = Readonly<{
  portalId: string
  source: PortalPreviewSource
}>

export type GetPortalPreviewDeps = Readonly<{
  portalRepo: PortalRepository
  portalLinkRepo: PortalLinkRepository
  experienceRepo: Pick<
    PortalExperienceRepository,
    'getPropertyExperience' | 'listPortalOverrides'
  >
  /** The Portal's own look, laid over the Property's in the draft. */
  portalLookRepo: Pick<PortalLookRepository, 'findForPortal'>
  destinationRepo: Pick<PortalApprovedDestinationRepository, 'list' | 'listApprovedUris'>
  publicationRepo: Pick<PortalPublicationRepository, 'findActiveForPortal'>
  /**
   * Which images may still be served: a taken-down one is not shown, as the
   * tile's photo, the Property's photograph or its logo.
   */
  mediaRepo: Pick<PortalMediaAssetRepository, 'listServableIds' | 'findById'>
  propertyFacts: Pick<PropertyFactsPublicApi, 'getPropertyTimezone'>
  propertyGoogleReviewDestinationApi: PropertyGoogleReviewDestinationPublicApi
  staffPublicApi: StaffPublicApi
  clock: () => Date
}>

/** The draft: the saved working copy as publishing would resolve it, the Portal's own look included. */
async function buildDraft(
  deps: GetPortalPreviewDeps,
  ctx: AuthContext,
  portal: Portal,
): Promise<PortalPreviewOutcome> {
  const { organizationId } = ctx
  // fallow-ignore-next-line code-duplication
  const [
    categories,
    links,
    texts,
    experience,
    overrides,
    destinations,
    timeZone,
    lookOverride,
    destination,
  ] = await Promise.all([
    deps.portalLinkRepo.listCategories(organizationId, portal.id),
    deps.portalLinkRepo.listAllLinks(organizationId, portal.id),
    deps.portalLinkRepo.listLinkTexts(
      organizationId,
      portal.id,
      portal.primaryGuestLocale,
    ),
    deps.experienceRepo.getPropertyExperience(organizationId, portal.propertyId),
    deps.experienceRepo.listPortalOverrides(organizationId, portal.propertyId, portal.id),
    deps.destinationRepo.list(organizationId, portal.propertyId),
    deps.propertyFacts.getPropertyTimezone(organizationId, portal.propertyId),
    deps.portalLookRepo.findForPortal(organizationId, portal.propertyId, portal.id),
    findVerifiedGoogleReviewDestination(deps, organizationId, portal),
  ])
  // The Portal's own groups go over the Brand Profile before its images are
  // resolved, so an own photo is checked as the Property's is. A Property with
  // no Brand Profile has no look for a Portal's to go over.
  const profile =
    experience.profile === null ? null : applyPortalLook(experience.profile, lookOverride)
  const [servable, media] = await Promise.all([
    listServableTileImageIds(deps.mediaRepo, organizationId, portal.propertyId, links),
    resolvePropertyLookMedia(deps, organizationId, portal.propertyId, profile),
  ])
  const linktree = buildPortalLinktreeView({
    portal,
    categories,
    links,
    texts,
    titles: overrides,
    destinations,
    servableImageIds: servable,
  })
  return {
    status: 'ready',
    preview: buildDraftPortalPreview({
      portal,
      googleReviewAvailable: destination !== null,
      linktree,
      profile,
      media,
      content: withPortalHeroAlt(experience.content, lookOverride),
      overrides,
      timeZone: timeZone ?? 'UTC',
    }),
  }
}

export const getPortalPreview =
  (deps: GetPortalPreviewDeps) =>
  async (
    input: GetPortalPreviewInput,
    ctx: AuthContext,
  ): Promise<PortalPreviewOutcome> => {
    const portal = await loadPortalOrThrow(deps, ctx, portalId(input.portalId), {
      permission: 'portal.read',
      forbiddenMessage: 'Insufficient permissions to preview this Portal',
    })
    if (input.source === 'draft') return buildDraft(deps, ctx, portal)
    const snapshot = await deps.publicationRepo.findActiveForPortal(
      ctx.organizationId,
      portal.id,
    )
    if (!snapshot) {
      return { status: 'unavailable', source: 'live', reason: 'not_published' }
    }
    const inputs = await readPublishedPreviewInputs(
      deps,
      { organizationId: ctx.organizationId, propertyId: portal.propertyId },
      snapshot,
    )
    return buildLivePortalPreview({ snapshot, ...inputs })
  }

export type GetPortalPreview = ReturnType<typeof getPortalPreview>
