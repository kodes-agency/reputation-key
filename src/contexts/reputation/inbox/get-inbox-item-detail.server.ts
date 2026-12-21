// Inbox context — get inbox item detail use case
// Returns full detail view (item + source data) for a single inbox item.
// Enforces role-scoped property access.

import type {
  ReadReplyEditor,
  ReplyEditorDetails,
  ReplyEditorRequest,
} from '../replies/reply-editor-inputs.contracts'
import type { InboxRepository } from './inbox-repository.port.server'
import type { PropertyLookupPort } from './property-lookup.port.server'
import type { ReplyLookupPort, ReplyView } from './reply-lookup.port.server'
import type {
  AiReviewInsightsPort,
  InboxReviewAnalysis,
} from './ai-review-insights.port.server'
import type { InboxItemId, ReviewId } from '#/shared/domain/ids'
import type { InboxItemDetail } from '../domain/inbox-types'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type {
  FeedbackHandlingState,
  FeedbackHandlingStore,
} from './feedback-handling-store.port.server'
import type {
  ResponseTargetStore,
  ResponseTargetView,
} from '../response-targets/store.port.server'
import type {
  ReadReplyDetailInputs,
  ReplyDetailInputs,
  ReplyDetailInputsRequest,
} from '../reviews/reply-detail-inputs.port.server'
import { canForContext } from '#/shared/domain/permissions'
import { isPropertyAccessibleForPermission } from '#/shared/domain/property-access'
import { inboxError } from '../domain/inbox-errors'
import { isReviewError } from '../domain/review-errors'
import {
  assertInboxSourcePropertyAccessible,
  canHandleInboxSource,
  canReadInboxSource,
  isInboxSourcePropertyWithinScopes,
  loadInboxItemOrThrow,
  resolveInboxSourceScopes,
} from './inbox-access.server'
import {
  mapReplyLanguageMetadata,
  parseCanonicalReplyLanguageTag,
} from '#/shared/reply-language-catalogue'
import { decideReplyInputFence } from './get-inbox-item-detail-fence.server'

export type GetInboxItemDetailInput = Readonly<{
  inboxItemId: InboxItemId
}>

export type GetInboxItemDetailDeps = Readonly<{
  repo: InboxRepository
  staffPublicApi: StaffPublicApi
  replyLookup: ReplyLookupPort
  propertyLookup: PropertyLookupPort
  aiInsights?: AiReviewInsightsPort
  feedbackHandlingStore: FeedbackHandlingStore
  responseTargetStore: ResponseTargetStore
  /**
   * Review's primary version and eligibility metadata read. Read twice around
   * the snippet read for an enrolled property's manager.
   */
  readReplyDetailInputs: ReadReplyDetailInputs
  readReplyEditor?: ReadReplyEditor
  clock: () => Date
}>

/** Detail result with the review's reply attached (review items only).
 *  The reply is filled in the use case — not the repo — because only the use
 *  case has the AuthContext to permission-gate it (reply.manage). Intentional
 *  asymmetry with the review/feedback/property lookups, which enrich inside
 *  the repo (no auth needed for snippets).
 *
 *  `reviewRating` is one of those repo-enriched fields and is inherited from
 *  `InboxItemDetail` rather than re-declared here, so the eligibility rule it
 *  obeys is documented in exactly one place (`reputation/domain/inbox-types.ts`). What this use
 *  case adds is a wire guarantee: the returned payload always carries the key
 *  with a `number | null` value, never `undefined`, whatever the repository
 *  implementation handed it. The pane reads `detail.reviewRating` as its only
 *  rating source — never `item.rating`, which the detail read nulls for every
 *  row (`inbox-mapper.server.ts:37`). */
export type InboxItemDetailResult = Readonly<
  InboxItemDetail & {
    /** Server policy and current Property drafting consent; background eligibility only. */
    replyDraftingAvailable?: boolean
    replyBodyFrame?: Readonly<{ prefix: string; suffix: string }> | null
    reply: ReplyView | null
    analysis: InboxReviewAnalysis | null
    propertyDefaultReplyLanguage?: string | null
    reviewReplyLanguage?: string | null
    /**
     * The Property's public reviews page on Google, for a review item only: the
     * place a manager is sent when `googleReviewUrl` is null. Property-level and
     * public (it opens signed out), so it needs no content eligibility; only a
     * verified destination yields one (`property-lookup.adapter.server.ts`).
     */
    googlePropertyReviewsUrl: string | null
    /** Manager-only private-feedback outcome history, including internal notes. */
    feedbackHandling: FeedbackHandlingState | null
    /** Current Handling Cycle target; elapsed/overdue state uses one server instant. */
    responseTarget: ResponseTargetView | null
    /**
     * Opaque version of the exact review words and rating in this response,
     * present only for a `reply.manage` reader of an available review whose
     * two metadata reads agreed (`get-inbox-item-detail-fence.server.ts`).
     * Absent before the protected activation, for an expired or missing
     * review, for feedback and for every other reader.
     */
    replyInputVersion?: string
    replyEditor?: import('../replies/reply-editor-inputs.contracts').ReplyEditorState
  }
>

/** Reply visibility depends on the manager's property access, independent of the pilot. */
const canReadReply = async (
  deps: GetInboxItemDetailDeps,
  ctx: AuthContext,
  propertyId: InboxItemDetail['item']['propertyId'],
): Promise<boolean> =>
  canForContext(ctx, 'reply.manage') &&
  isPropertyAccessibleForPermission(
    (orgId, userId, orgWide) =>
      deps.staffPublicApi.getAccessiblePropertyIds(orgId, userId, orgWide),
    ctx,
    'reply.manage',
    propertyId,
  )

type ReplyFence = Readonly<{
  request: ReplyDetailInputsRequest
  first: ReplyDetailInputs
}>

async function beginReplyFence(
  deps: GetInboxItemDetailDeps,
  request: ReplyDetailInputsRequest,
): Promise<ReplyFence | null> {
  const { organizationId, propertyId } = request
  const scope = { organizationId, propertyId }
  if (
    deps.readReplyDetailInputs.appliesTo?.(scope) === false ||
    deps.readReplyEditor?.appliesTo?.(scope) === false
  )
    return null
  return { request, first: await deps.readReplyDetailInputs(request) }
}

/** A Google observation cannot be the predecessor of an internal reply. */
function editorRequest(
  { request, first }: ReplyFence,
  reply: ReplyView | null,
): ReplyEditorRequest | null {
  if (first.status !== 'eligible' || !first.replyInputVersion) return null
  if (reply && !('stateRevision' in reply)) return null
  return {
    propertyId: request.propertyId,
    reviewId: request.reviewId,
    replyInputVersion: first.replyInputVersion,
    observedCycle: reply?.publicationCycle ?? null,
    expectedReply: reply ? { id: reply.id, stateRevision: reply.stateRevision } : null,
  }
}

async function readEditor(
  read: ReadReplyEditor,
  request: ReplyEditorRequest,
  ctx: AuthContext,
) {
  try {
    return await read(request, ctx)
  } catch (error) {
    if (!isReviewError(error)) throw error
    switch (error.code) {
      case 'forbidden':
      case 'unauthorized':
        throw inboxError('forbidden', 'No access to this review')
      case 'property_not_found':
      case 'review_not_found':
        throw inboxError('not_found', 'Review unavailable')
      case 'invalid_transition':
        return 'changed' as const
      default:
        throw error
    }
  }
}

function matchesEditor(editor: ReplyEditorDetails, request: ReplyEditorRequest | null) {
  return (
    request !== null &&
    editor.replyInputVersion === request.replyInputVersion &&
    editor.reviewId === request.reviewId &&
    editor.propertyId === request.propertyId &&
    editor.observedCycle === request.observedCycle &&
    editor.expectedReply?.id === request.expectedReply?.id &&
    editor.expectedReply?.stateRevision === request.expectedReply?.stateRevision
  )
}

/** The second metadata read follows all the other reads, including an editor
 * conflict. Never return words from one input alongside another's version. */
async function finishReplyFence(
  deps: GetInboxItemDetailDeps,
  ctx: AuthContext,
  fence: ReplyFence,
  detail: InboxItemDetail,
  reply: ReplyView | null,
) {
  const snippetAvailable = detail.reviewContentStatus === 'available'
  const requested = snippetAvailable ? editorRequest(fence, reply) : null
  const editor =
    requested && deps.readReplyEditor
      ? await readEditor(deps.readReplyEditor, requested, ctx)
      : null
  const result = decideReplyInputFence({
    ...fence,
    second: await deps.readReplyDetailInputs(fence.request),
    snippetAvailable,
    now: deps.clock(),
  })
  if (
    result.kind === 'discard' ||
    editor === 'changed' ||
    (editor && (result.kind !== 'verified' || !matchesEditor(editor, requested)))
  ) {
    throw inboxError('revision_conflict', 'The review changed while it was read', {
      inboxItemId: detail.item.id,
      reason: 'reply_input_changed',
    })
  }
  return {
    editor,
    replyInputVersion: result.kind === 'verified' ? result.replyInputVersion : null,
  }
}

async function readFeedbackHandling(
  deps: GetInboxItemDetailDeps,
  ctx: AuthContext,
  { item }: InboxItemDetail,
): Promise<FeedbackHandlingState | null> {
  if (item.sourceType !== 'feedback' || !canHandleInboxSource(ctx, 'feedback')) {
    return null
  }
  const handlingScopes = await resolveInboxSourceScopes(
    deps.staffPublicApi,
    ctx,
    'handle',
  )
  if (!isInboxSourcePropertyWithinScopes(handlingScopes, 'feedback', item.propertyId)) {
    return null
  }
  return deps.feedbackHandlingStore.getState(item.id, ctx.organizationId)
}

// A current editor resolved both languages against the same settings it shows.
// Otherwise keep the ordinary Inbox language mapping.
function replyLanguages(
  editor: ReplyEditorDetails | null,
  configuredPropertyLanguage: string | null,
  detail: InboxItemDetail,
) {
  if (editor)
    return {
      propertyDefaultReplyLanguage: editor.propertyDefault,
      reviewReplyLanguage: editor.guestLanguage,
    }
  const propertyDefaultReplyLanguage =
    configuredPropertyLanguage !== null &&
    parseCanonicalReplyLanguageTag(configuredPropertyLanguage) !== null
      ? configuredPropertyLanguage
      : null
  const mappedReviewLanguage = mapReplyLanguageMetadata(detail.item.reviewLanguageCode)
  const reviewReplyLanguage =
    mappedReviewLanguage.status === 'supported' && mappedReviewLanguage.language !== null
      ? mappedReviewLanguage.language.tag
      : null
  return { propertyDefaultReplyLanguage, reviewReplyLanguage }
}

export const getInboxItemDetail =
  (deps: GetInboxItemDetailDeps) =>
  async (
    input: GetInboxItemDetailInput,
    ctx: AuthContext,
  ): Promise<InboxItemDetailResult> => {
    if (!canForContext(ctx, 'inbox.read')) {
      throw inboxError('forbidden', 'No inbox read permission')
    }
    // Load projection-owned metadata before any owning-context content lookup.
    // This lets source permission and Property scope be checked without reading
    // private feedback text first.
    const item = await loadInboxItemOrThrow(
      deps.repo,
      input.inboxItemId,
      ctx.organizationId,
    )
    if (!canReadInboxSource(ctx, item.sourceType)) {
      throw inboxError('forbidden', 'No access to this inbox source')
    }

    await assertInboxSourcePropertyAccessible(
      deps.staffPublicApi,
      ctx,
      'read',
      item.sourceType,
      item.propertyId,
    )

    const replyRequest =
      item.sourceType === 'review' && (await canReadReply(deps, ctx, item.propertyId))
        ? {
            organizationId: ctx.organizationId,
            propertyId: item.propertyId,
            reviewId: item.sourceId as ReviewId,
          }
        : null
    // Only an enrolled editor needs a version. Legacy reply reads must not
    // conflict with provider changes that happen during the detail read.
    const fence = replyRequest ? await beginReplyFence(deps, replyRequest) : null

    const detail = await deps.repo.findDetailById(
      input.inboxItemId,
      ctx.organizationId,
      item,
    )
    if (!detail) {
      throw inboxError('not_found', 'Inbox item not found', {
        inboxItemId: input.inboxItemId,
      })
    }

    // These reads are independent. In addition to inbox.read (ADR 0009),
    // each sensitive field requires its own access check before its read.
    const isReview = detail.item.sourceType === 'review'
    const [
      analysis,
      reply,
      feedbackHandling,
      responseTarget,
      configuredPropertyLanguage,
      googlePropertyReviewsUrl,
    ]: [
      InboxReviewAnalysis | null,
      ReplyView | null,
      FeedbackHandlingState | null,
      ResponseTargetView | null,
      string | null,
      string | null,
    ] = await Promise.all([
      isReview && deps.aiInsights
        ? deps.aiInsights.readCurrentReviewAnalysis({
            organizationId: ctx.organizationId,
            propertyId: detail.item.propertyId,
            reviewId: detail.item.sourceId as ReviewId,
            actor: ctx,
          })
        : null,
      replyRequest
        ? deps.replyLookup.getEffectiveReplyByReviewId(
            replyRequest.reviewId,
            ctx.organizationId,
          )
        : null,
      readFeedbackHandling(deps, ctx, detail),
      deps.responseTargetStore.getCycleTarget(
        detail.item.id,
        ctx.organizationId,
        deps.clock(),
      ),
      deps.propertyLookup.getPropertyReplyLanguageById(
        detail.item.propertyId,
        ctx.organizationId,
      ),
      isReview
        ? deps.propertyLookup.getPropertyGoogleReviewsPageById(
            detail.item.propertyId,
            ctx.organizationId,
          )
        : null,
    ])
    const { editor, replyInputVersion } = fence
      ? await finishReplyFence(deps, ctx, fence, detail, reply)
      : { editor: null, replyInputVersion: null }
    return {
      ...detail,
      // Normalise, do not source: the repo already applied the eligibility rule
      // (null for `expired` / `not_found`, null for feedback) when it read the
      // snippet. Re-reading the review here would mean a second authorized
      // fetch of the same source, and under ADR 0031 a successful fetch is what
      // advances the staleness clock — one detail open must not count twice.
      // All this line does is collapse a `reviewRating`-less detail (the
      // in-memory repo's peers, hand-built fixtures) to an explicit `null`.
      reviewRating: detail.reviewRating ?? null,
      reply,
      analysis,
      ...replyLanguages(editor, configuredPropertyLanguage, detail),
      ...(fence && deps.readReplyEditor
        ? { replyEditor: editor ?? { status: 'unavailable' as const } }
        : {}),
      googlePropertyReviewsUrl,
      feedbackHandling,
      responseTarget,
      ...(replyInputVersion ? { replyInputVersion } : {}),
    }
  }

export type GetInboxItemDetail = ReturnType<typeof getInboxItemDetail>
