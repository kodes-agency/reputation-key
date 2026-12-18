import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod/v4'
import { getContainer } from '#/composition'
import { REVIEW_URGENT_REASONS_V3 } from '#/shared/analysis/review-analysis-v3'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { headersFromContext } from '#/shared/auth/headers'
import { resolveTenantContext } from '#/shared/auth/middleware'
import { catchUntagged, throwContextError } from '#/shared/auth/server-errors'
import { GUEST_VOICE_RANGES } from '#/shared/dashboard/dashboard-range'
import { propertyId } from '#/shared/domain/ids'
import { HTTP_STATUS } from '#/shared/http/status'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { staleClientRefusal } from '#/shared/stale-tab/stale-client-refusal'
import { isAiError } from '../domain/errors'
import {
  GUEST_VOICE_CONTRACT,
  guestVoiceReadRange,
  type GuestVoiceDetailResult,
} from '../guest-voice/contracts'
import { assertGuestVoiceDetail } from '../guest-voice/guest-voice-interactive.contracts'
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
