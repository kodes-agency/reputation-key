// Portal context — the Review & publish read (round 4, slice 31).
//
// Everything the review page needs before a manager publishes: what guests
// will see change (each change with the person and the time), what stops the
// publication or deserves a note, how each language stands, and the number the
// version will get. It writes nothing. The rules live in the domain
// (`portal-review-rules.ts`); this reads the facts they take, from the same
// sources the publish use case reads, so the page cannot show a button the
// server would refuse. Authorization is `portal.read` in the Portal's
// Property, like the other editor reads; publishing is `publishPortalChanges`.
//
// What counts as a change. The page-edit ledger names each part of the page a
// person changed since the live version was published (the live one, which a
// restore can make older than the newest), with the wording
// before and after; the pending-change fence says which published inputs moved.
// An open fence row with no ledger row of its kind is still listed, with the
// person it records. A live version of the earlier design, or one pinned to a
// Google address the Property has since left, is listed as such: publishing
// fixes both.
//
// A Portal's own look (ADR 0070). The Property's look rows are Property-wide, so
// the ledger holds one for every Portal; a Portal that owns every group such a
// row belongs to does not show that change, and Review leaves the row out of the
// list. That is done to the ledger only, after `changesMayBeIncomplete` is
// settled on the page as it was read: the open pending changes are never
// masked, so `nothingToPublish` is still exactly the question publish asks.

import type { AuthContext } from '#/shared/domain/auth-context'
import { portalId as toPortalId } from '#/shared/domain/ids'
import { canForContext } from '#/shared/domain/permissions'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type {
  PropertyGoogleReviewDestinationPublicApi,
  PropertyLifecyclePublicApi,
} from '#/contexts/property/public-api'
import type { PortalRepository } from './portal-repository.port.server'
import {
  MAX_HISTORY_SOURCE_ROWS,
  type PortalHistoryRepository,
} from '../workspace/portal-history-repository.port.server'
import type { PortalPublicationRepository } from './portal-publication-repository.port.server'
import type { PortalTokenRepository } from '../addresses/portal-token-repository.port.server'
import type { PortalActorDirectory } from '../workspace/portal-actor-directory.port.server'
import { loadPortalOrThrow } from './load-accessible-portal.server'
import {
  findVerifiedGoogleReviewDestination,
  portalHasPublicAddress,
  portalHasResponsibleManager,
  propertyAllowsPublication,
} from './portal-publication-readiness.server'
import { publicationDifferences } from './portal-working-copy-match.server'
import {
  namedVersionActor,
  resolveVersionActors,
  versionActor,
  type PortalVersionActor,
} from '../workspace/portal-version-actors.server'
import { portalError } from '../domain/errors'
import {
  personalPortalNameField,
  withoutInheritedBrand,
} from '../domain/personal-portal-public-text'
import {
  isImmersiveConfiguration,
  type ImmersiveBrandProfile,
  type PortalPresentation,
  type PortalPublicationConfiguration,
} from '../domain/portal-publication-snapshot'
import { reviewedPublicationDigest } from './portal-publication-snapshot.server'
import {
  buildReviewPortalPreview,
  type PortalPreviewOutcome,
} from '../preview/portal-preview.server'
import type { PortalLookSources } from '../domain/portal-look'
import {
  brandProfileOf,
  resolvePortalPublication,
  type PortalPublicationSource,
} from '../domain/portal-publication-source'
import type {
  PortalPageEditKind,
  PortalPageEditSubject,
} from '../domain/portal-page-edit'
import {
  buildReviewChanges,
  editReachesPortal,
  evaluateReviewChecks,
  publicationLanguageRows,
  type ReviewChange,
  type ReviewCheck,
  type ReviewLanguageRow,
} from '../domain/portal-review-rules'
import type { Portal } from '../domain/types'

/**
 * The ledger is read newest first, one repository page at most. Asking for
 * exactly the repository's cap keeps `changesMayBeIncomplete` honest: a page
 * that comes back this full may have left older rows behind.
 */
const PAGE_EDIT_READ_LIMIT = MAX_HISTORY_SOURCE_ROWS

export type PortalReviewChange =
  | Readonly<{
      type: 'edit'
      kind: PortalPageEditKind
      subject: PortalPageEditSubject
      /** The look and welcome text belong to every Portal of the Property. */
      propertyWide: boolean
      actor: PortalVersionActor | null
      occurredAt: string
      previousText: string | null
      newText: string | null
      /** Keep the edit for batch disclosure without promising a tile guests cannot see. */
      omitted?: true
      /** How many saves this change stands for. */
      editCount: number
    }>
  | Readonly<{
      type: 'unrecorded'
      kind: PortalPageEditKind
      actor: PortalVersionActor | null
      occurredAt: string
    }>
  | Readonly<{ type: 'earlier_design' }>
  | Readonly<{ type: 'google_destination_moved' }>
  | Readonly<{ type: 'unlisted' }>
  | Readonly<{ type: 'no_visible_change' }>

export type PortalReview = Readonly<{
  portalId: string
  publicationState: Portal['publicationState']
  /**
   * What the primary button does: `publish` takes a Portal that is not live
   * live, `publish_changes` replaces the live version, `none` is a Portal that
   * cannot be published (archived).
   */
  action: 'publish' | 'publish_changes' | 'none'
  /** The version guests see now; null while the Portal is not live. */
  live: Readonly<{
    version: number
    activatedAt: string
    activatedBy: PortalVersionActor
  }> | null
  /** The number the new version gets if published now. */
  publishesAsVersion: number
  /** The live version already says what the draft says and nothing is open. */
  nothingToPublish: boolean
  /** Identifies the content this review describes; publishing hands it back. Null while nothing can be published. */
  reviewDigest: string | null
  /** The single-portal review includes its own phones. Batch rows omit them. */
  draftPreview?: PortalPreviewOutcome
  /** Catches a new publication or a restore even if the draft digest is identical. */
  reviewedActivation?: number
  /** Resolved values for a side-by-side comparison. A null side uses the original page. */
  presentation?: Readonly<{
    live: PortalPresentation | null
    draft: PortalPresentation | null
  }>
  /** Only the parts that differ between the live page and the draft. */
  look?: Readonly<{
    accentColour?: Readonly<{ live: string; draft: string }>
    fieldColour?: Readonly<{ live: string; draft: string }>
    wordmark?: Readonly<{ live: string | null; draft: string | null }>
    logo?: 'added' | 'replaced' | 'removed'
    photo?: 'added' | 'replaced' | 'removed' | 'moved'
  }>
  /**
   * No check is blocked, there is something to publish, and the viewer may
   * publish it (the button the page shows is one the server will accept).
   */
  canPublish: boolean
  /** Oldest first; empty for a Portal that is not live. */
  changes: readonly PortalReviewChange[]
  /** The ledger page was full of newer edits, so older ones may be missing from `changes`. */
  changesMayBeIncomplete: boolean
  /** Blocked first, then warnings, then the checks that passed. */
  checks: readonly ReviewCheck[]
  checkCounts: Readonly<{ blocked: number; warning: number; passed: number }>
  languages: readonly ReviewLanguageRow[]
}>

export type GetPortalReviewDeps = Readonly<{
  portalRepo: PortalRepository
  publicationRepo: Pick<
    PortalPublicationRepository,
    | 'loadWorkingCopyWithLook'
    | 'getCursor'
    | 'findLiveRecord'
    | 'listOpenPendingContentChanges'
  >
  historyRepo: Pick<PortalHistoryRepository, 'listPageEdits'>
  actorDirectory: PortalActorDirectory
  portalTokenRepo: Pick<PortalTokenRepository, 'findResolvableSummaryForPortal'>
  propertyGoogleReviewDestinationApi: PropertyGoogleReviewDestinationPublicApi
  propertyLifecycleApi: PropertyLifecyclePublicApi
  staffPublicApi: StaffPublicApi
  clock: () => Date
}>

function actionFor(state: Portal['publicationState']): PortalReview['action'] {
  if (state === 'published') return 'publish_changes'
  return state === 'archived' ? 'none' : 'publish'
}

const actorIdsOf = (change: ReviewChange): readonly (string | null)[] =>
  change.type === 'edit' || change.type === 'unrecorded' ? [change.actorUserId] : []

function viewOf(
  change: ReviewChange,
  names: ReadonlyMap<string, string>,
  omittedIds: ReadonlySet<string>,
  safeText: (text: string | null) => string | null,
): PortalReviewChange {
  const actor = (id: string | null) => versionActor(id, names)
  switch (change.type) {
    case 'edit': {
      const { subject } = change
      const omitted =
        (subject.area === 'link' || subject.area === 'link_text') &&
        omittedIds.has(subject.linkId)
      return {
        type: 'edit',
        kind: change.kind,
        subject: change.subject,
        propertyWide: change.propertyWide,
        actor: actor(change.actorUserId),
        occurredAt: change.occurredAt.toISOString(),
        previousText: safeText(change.previousText),
        newText: safeText(change.newText),
        ...(omitted ? { omitted: true } : {}),
        editCount: change.editCount,
      }
    }
    case 'unrecorded':
      return {
        type: 'unrecorded',
        kind: change.kind,
        actor: actor(change.actorUserId),
        occurredAt: change.occurredAt.toISOString(),
      }
    default:
      return change
  }
}

type ReviewAgainstLiveInput = Readonly<{
  liveSnapshot: Parameters<typeof publicationDifferences>[1]
  workingCopy: Parameters<typeof publicationDifferences>[0]
  /** Where the Portal's look groups come from; the Property's look rows that cannot reach it are left out. */
  lookSources: PortalLookSources
  destination: Parameters<typeof publicationDifferences>[2]
  openChanges: Parameters<typeof buildReviewChanges>[0]['pending']
  ledger: Parameters<typeof buildReviewChanges>[0]['edits']
}>

/** How the draft stands against what is live: the change list and whether there is anything to publish. */
function reviewAgainstLive(input: ReviewAgainstLiveInput) {
  const { liveSnapshot, workingCopy, lookSources, destination, openChanges, ledger } =
    input
  // A Portal that is not live has no live version to differ from, so it has no change list.
  const { destinationMoved, workingCopyDiffers, hasPendingChanges } =
    publicationDifferences(workingCopy, liveSnapshot, destination, openChanges.length)
  const nothingToPublish = liveSnapshot !== null && !hasPendingChanges

  // Edits the live version already took are not changes: a publication takes
  // every edit made up to the instant it is committed. The baseline is the
  // live version's own time, not the newest version's: a restore can put an
  // older version live, and everything the draft holds since then reaches
  // guests when it is published. The ledger never spans an activation
  // (rollbacks included), so rows after this instant start from the live wording.
  const baseline = liveSnapshot?.createdAt ?? null
  const unpublished =
    baseline === null ? [] : ledger.filter((row) => row.occurredAt > baseline)
  const changes: readonly ReviewChange[] =
    liveSnapshot === null
      ? []
      : buildReviewChanges({
          edits: unpublished.filter((edit) => editReachesPortal(edit, lookSources)),
          pending: openChanges,
          liveIsEarlierDesign: !isImmersiveConfiguration(liveSnapshot.configuration),
          destinationMoved,
          workingCopyDiffers,
        })
  const changesMayBeIncomplete =
    ledger.length >= PAGE_EDIT_READ_LIMIT && unpublished.length === ledger.length
  return { changes, changesMayBeIncomplete, nothingToPublish }
}

function presentationComparison(
  configuration: PortalPublicationConfiguration | undefined,
  draft: PortalPresentation | null = null,
): Pick<PortalReview, 'presentation'> {
  const live =
    configuration && 'presentation' in configuration ? configuration.presentation : null
  return live || draft ? { presentation: { live, draft } } : {}
}

type LookChange = NonNullable<PortalReview['look']>

/** Stored colors can differ in case alone, which changes nothing for a guest. */
function colourChange(live: string, draft: string): LookChange['accentColour'] {
  const pair = { live: live.toUpperCase(), draft: draft.toUpperCase() }
  return pair.live === pair.draft ? undefined : pair
}

/** A private staff name on either side leaves the whole pair out. */
function wordmarkChange(
  live: string | null,
  draft: string | null,
  safeText: (text: string | null) => string | null,
): LookChange['wordmark'] {
  if (live === draft) return undefined
  const isPrivate = [live, draft].some((text) => text !== null && safeText(text) === null)
  return isPrivate ? undefined : { live, draft }
}

function imageChange(
  live: ImmersiveBrandProfile['logo'],
  draft: ImmersiveBrandProfile['logo'],
): LookChange['logo'] {
  if (live === null) return draft === null ? undefined : 'added'
  if (draft === null) return 'removed'
  return live.assetId === draft.assetId ? undefined : 'replaced'
}

function photoChange(
  live: ImmersiveBrandProfile['hero'],
  draft: ImmersiveBrandProfile['hero'],
): LookChange['photo'] {
  const isMoved = live?.focalX !== draft?.focalX || live?.focalY !== draft?.focalY
  return imageChange(live, draft) ?? (isMoved ? 'moved' : undefined)
}

/** The live page's look beside the draft's; a page of the earlier design has none to compare. */
function lookComparison(
  configuration: PortalPublicationConfiguration | undefined,
  workingCopy: PortalPublicationSource,
  safeText: (text: string | null) => string | null,
): Pick<PortalReview, 'look'> {
  if (!configuration || !isImmersiveConfiguration(configuration)) return {}
  const live = configuration.brandProfile
  const draft = brandProfileOf(workingCopy)
  const accentColour = colourChange(live.accentColour, draft.accentColour)
  const fieldColour = colourChange(live.fieldColour, draft.fieldColour)
  const wordmark = wordmarkChange(live.wordmark, draft.wordmark, safeText)
  const logo = imageChange(live.logo, draft.logo)
  const photo = photoChange(live.hero, draft.hero)
  const look: LookChange = {
    ...(accentColour ? { accentColour } : {}),
    ...(fieldColour ? { fieldColour } : {}),
    ...(wordmark ? { wordmark } : {}),
    ...(logo ? { logo } : {}),
    ...(photo ? { photo } : {}),
  }
  return Object.keys(look).length > 0 ? { look } : {}
}

export const getPortalReview =
  (deps: GetPortalReviewDeps) =>
  async (
    input: Readonly<{
      portalId: string
      includePreview?: boolean
      /**
       * Whether the publish capability is open for this Portal, as the server
       * function found it; the use case cannot see the capability gate. Defaults
       * to open: the role's own `portal.update` is always checked here.
       */
      mayPublish?: boolean
    }>,
    ctx: AuthContext,
  ): Promise<PortalReview> => {
    const pid = toPortalId(input.portalId)
    const portal = await loadPortalOrThrow(deps, ctx, pid, {
      permission: 'portal.read',
      forbiddenMessage: 'Insufficient permissions to review Portal changes',
    })
    const { organizationId } = ctx
    const { propertyId } = portal
    const isLive = portal.publicationState === 'published'
    const at = deps.clock()

    const [
      workingCopyWithLook,
      cursor,
      openChanges,
      liveRecord,
      destination,
      propertyActive,
      hasPublicAddress,
      ledger,
    ] = await Promise.all([
      deps.publicationRepo.loadWorkingCopyWithLook(organizationId, pid),
      deps.publicationRepo.getCursor(organizationId, pid),
      deps.publicationRepo.listOpenPendingContentChanges(organizationId, propertyId, pid),
      deps.publicationRepo.findLiveRecord(organizationId, pid),
      findVerifiedGoogleReviewDestination(deps, organizationId, portal),
      propertyAllowsPublication(deps, organizationId, portal),
      portalHasPublicAddress(deps, ctx, portal, at),
      isLive
        ? deps.historyRepo.listPageEdits(
            organizationId,
            propertyId,
            pid,
            { bound: null, limit: PAGE_EDIT_READ_LIMIT },
            portal.createdAt,
          )
        : Promise.resolve([]),
    ])
    if (!workingCopyWithLook) {
      throw portalError(
        'publication_snapshot_unavailable',
        'Portal publication content is unavailable',
      )
    }
    const { source: workingCopy, lookSources, omittedLinks } = workingCopyWithLook
    if (isLive && !liveRecord) {
      throw portalError(
        'publication_snapshot_unavailable',
        'This Portal has no live version to replace',
      )
    }

    const resolution = resolvePortalPublication(workingCopy)
    const privateField = personalPortalNameField(
      portal,
      withoutInheritedBrand(workingCopy, lookSources.identity),
    )
    const safeText = (text: string | null) =>
      personalPortalNameField(portal, text) ? null : text
    const omittedIds = new Set(omittedLinks.map((link) => link.id))
    const checks = evaluateReviewChecks({
      propertyActive,
      googleDestinationVerified: destination !== null,
      hasResponsibleManager: portalHasResponsibleManager(portal),
      hasPublicAddress,
      privateField,
      omittedLabels: workingCopy.linktreeEnabled
        ? omittedLinks.map((link) => safeText(link.label))
        : [],
      blockers: resolution.blockers,
      warnings: resolution.warnings,
    })

    const { changes, changesMayBeIncomplete, nothingToPublish } = reviewAgainstLive({
      liveSnapshot: isLive && liveRecord ? liveRecord.snapshot : null,
      workingCopy,
      lookSources,
      destination,
      openChanges,
      ledger,
    })

    const names = await resolveVersionActors(deps.actorDirectory, organizationId, [
      liveRecord?.activation.activatedBy ?? null,
      ...changes.flatMap(actorIdsOf),
    ])
    const action = actionFor(portal.publicationState)

    return {
      portalId: portal.id,
      publicationState: portal.publicationState,
      action,
      live:
        liveRecord === null
          ? null
          : {
              version: liveRecord.snapshot.version,
              activatedAt: liveRecord.activation.activatedAt.toISOString(),
              activatedBy: namedVersionActor(liveRecord.activation.activatedBy, names),
            },
      publishesAsVersion: cursor.nextSnapshotVersion,
      nothingToPublish,
      reviewDigest: reviewedPublicationDigest(workingCopy, destination),
      ...(input.includePreview
        ? {
            draftPreview: privateField
              ? { status: 'unavailable', source: 'draft', reason: 'private_wording' }
              : buildReviewPortalPreview(
                  workingCopy,
                  resolution.content,
                  destination !== null,
                ),
          }
        : {}),
      ...(liveRecord
        ? { reviewedActivation: liveRecord.activation.activationSequence }
        : {}),
      ...presentationComparison(
        liveRecord?.snapshot.configuration,
        workingCopy.presentation,
      ),
      ...lookComparison(liveRecord?.snapshot.configuration, workingCopy, safeText),
      canPublish:
        checks.canPublish &&
        action !== 'none' &&
        !nothingToPublish &&
        (input.mayPublish ?? true) &&
        canForContext(ctx, 'portal.update'),
      changes: changes.map((change) => viewOf(change, names, omittedIds, safeText)),
      changesMayBeIncomplete,
      checks: checks.checks,
      checkCounts: {
        blocked: checks.blockedCount,
        warning: checks.warningCount,
        passed: checks.passedCount,
      },
      languages: publicationLanguageRows(workingCopy).map((row) => ({
        ...row,
        missing: row.missing.map((gap) => ({
          ...gap,
          linkLabel: safeText(gap.linkLabel),
        })),
      })),
    }
  }

export type GetPortalReview = ReturnType<typeof getPortalReview>
