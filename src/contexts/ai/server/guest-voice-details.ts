import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod/v4'
import { getContainer } from '#/composition'
import { isInboxError } from '#/contexts/reputation/public-api'
import { REVIEW_URGENT_REASONS_V3 } from '#/shared/analysis/review-analysis-v3'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { headersFromContext } from '#/shared/auth/headers'
import { resolveTenantContext } from '#/shared/auth/middleware'
import { catchUntagged, throwContextError } from '#/shared/auth/server-errors'
import { GUEST_VOICE_RANGES } from '#/shared/dashboard/dashboard-range'
import { propertyId, reviewId, inboxItemId } from '#/shared/domain/ids'
import { HTTP_STATUS } from '#/shared/http/status'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { staleClientRefusal } from '#/shared/stale-tab/stale-client-refusal'
import { isAiError } from '../domain/errors'
import {
  GUEST_VOICE_CONTRACT,
  guestVoiceReadRange,
  type GuestVoiceDetailResult,
} from '../guest-voice/contracts'
import { requireInboxSearch } from '../guest-voice/get-detail.server'
import { assertGuestVoiceDetail } from '../guest-voice/guest-voice-interactive.contracts'
import { reviewSetRevision } from '../guest-voice/guest-voice-interactive-schema.contracts'
import {
  guestVoiceLinkAccess,
  releasableGuestVoiceDetail,
} from './guest-voice-evidence.server'
import { requireSameGuestVoiceReader } from './guest-voice-reader.server'

// The exact target the page drew, on the exact dates it drew it: a concern by its reason
// and its issue or none. A tab from before the marker is told to reload first.
const detailDto = z.strictObject({
  propertyId: z.uuid(),
  range: z.enum(GUEST_VOICE_RANGES),
  pinned: z.literal(true).optional(),
  startLocalDate: z.iso.date(),
  endLocalDate: z.iso.date(),
  target: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('issue'),
      issueId: z.uuid(),
      sense: z.enum(['complaint', 'praise']),
    }),
    z.strictObject({
      kind: z.literal('concern'),
      openOnly: z.literal(true).optional(),
      issueId: z.uuid().nullable(),
      reason: z.enum(REVIEW_URGENT_REASONS_V3),
    }),
    z.strictObject({ kind: z.literal('topic'), topic: z.enum(REVIEW_TOPICS_V3) }),
  ]),
  contract: z.literal(GUEST_VOICE_CONTRACT).optional(),
})

/**
 * One detail of the page's read. Its links are looked up after the facts lock, the
 * reader's search decision is asked again after them and the use case's final gate runs
 * after both; then the search is decided a last time, and, after every lookup, the
 * signed-in reader is checked once more (a refused or changed reader gets an error and
 * nothing). A refusal at any point of the request is said at the top of every answer but
 * `disabled`, its links and search withdrawn and its counts kept. Only an answer that
 * passes the contract check against the request leaves.
 */
export const getGuestVoiceDetailFn = createServerFn({ method: 'GET' })
  .validator(detailDto)
  .handler(
    tracedHandler(
      async ({ data }): Promise<GuestVoiceDetailResult> => {
        if (data.contract === undefined) throw staleClientRefusal()
        const headers = await headersFromContext()
        const context = await resolveTenantContext(headers)
        const id = propertyId(data.propertyId)
        await requireExecutionAllowed({
          actor: context,
          action: 'dashboard.read',
          propertyId: id,
        })
        try {
          const links = guestVoiceLinkAccess(context, id)
          const detail = await getContainer().aiPublicApi.readGuestVoiceDetail({
            organizationId: context.organizationId,
            propertyId: id,
            actor: context,
            range: guestVoiceReadRange(data.range),
            dates: data.pinned
              ? { startLocalDate: data.startLocalDate, endLocalDate: data.endLocalDate }
              : undefined,
            startLocalDate: data.startLocalDate,
            endLocalDate: data.endLocalDate,
            target: data.target,
            links,
          })
          const releasable = await releasableGuestVoiceDetail(detail, links)
          // Last, after every lookup: the reader may have changed meanwhile, and nothing
          // leaves for another.
          await requireSameGuestVoiceReader(headers, context, id)
          return assertGuestVoiceDetail(releasable, {
            propertyId: data.propertyId,
            startLocalDate: data.startLocalDate,
            endLocalDate: data.endLocalDate,
            target: data.target,
          })
        } catch (error) {
          if (isAiError(error) && error.code === 'forbidden')
            throwContextError('AiError', error, HTTP_STATUS.FORBIDDEN)
          throw catchUntagged(error)
        }
      },
      'GET',
      'ai.getGuestVoiceDetail',
    ),
  )

/**
 * Freshly reconstruct this finding for every page. The URL carries a target and
 * a change detector, never a set of client-selected review or Inbox item IDs.
 */
export const getGuestVoiceInboxFn = createServerFn({ method: 'GET' })
  .validator(
    detailDto.extend({
      revision: reviewSetRevision,
      cursor: z.strictObject({ id: z.uuid(), sourceDate: z.iso.datetime() }).optional(),
      limit: z.number().int().min(1).max(100),
    }),
  )
  .handler(
    tracedHandler(
      async ({ data }) => {
        if (data.contract === undefined) throw staleClientRefusal()
        const headers = await headersFromContext()
        const actor = await resolveTenantContext(headers)
        const id = propertyId(data.propertyId)
        await requireExecutionAllowed({ actor, action: 'dashboard.read', propertyId: id })
        await requireExecutionAllowed({ actor, action: 'inbox.read', propertyId: id })
        try {
          const { aiPublicApi, inboxPublicApi } = getContainer()
          const links = guestVoiceLinkAccess(actor, id, 'matching-reviews')
          const result = await aiPublicApi.readGuestVoiceMatches(
            {
              organizationId: actor.organizationId,
              propertyId: id,
              actor,
              links,
              range: guestVoiceReadRange(data.range),
              dates: data.pinned
                ? { startLocalDate: data.startLocalDate, endLocalDate: data.endLocalDate }
                : undefined,
              startLocalDate: data.startLocalDate,
              endLocalDate: data.endLocalDate,
              target: data.target,
              revision: data.revision,
            },
            async (ids, revisions, openReportCount) => {
              const page = await inboxPublicApi.getInboxItems(
                {
                  filters: {
                    propertyId: id,
                    sourceType: 'review',
                    matchingReviewIds: ids.map(reviewId),
                  },
                  limit: data.limit,
                  cursor: data.cursor && {
                    id: inboxItemId(data.cursor.id),
                    sourceDate: new Date(data.cursor.sourceDate),
                  },
                },
                actor,
              )
              if (page.totalCount !== null && page.totalCount !== ids.length) return null
              if (
                page.items.some(
                  (item) =>
                    item.reviewSourceRevision == null ||
                    item.reviewSourceRevision !== revisions.get(item.sourceId),
                )
              )
                return null
              return openReportCount === undefined ? page : { ...page, openReportCount }
            },
          )
          if (!result) return null
          await requireInboxSearch(links)
          await requireSameGuestVoiceReader(headers, actor, id)
          return result
        } catch (error) {
          if (isAiError(error) && error.code === 'forbidden')
            throwContextError('AiError', error, HTTP_STATUS.FORBIDDEN)
          // Inbox resolves the reader's visible properties again inside the
          // page read. A refusal there skips the final access check.
          if (isInboxError(error) && error.code === 'forbidden')
            throwContextError('InboxError', error, HTTP_STATUS.FORBIDDEN)
          if (isAiError(error) && error.code === 'source_unavailable')
            throwContextError('AiError', error, 503)
          throw catchUntagged(error)
        }
      },
      'GET',
      'ai.getGuestVoiceInbox',
    ),
  )
