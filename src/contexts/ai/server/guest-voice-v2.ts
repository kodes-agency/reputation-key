import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod/v4'
import { getContainer } from '#/composition'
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
  type GuestVoicePageRead,
} from '../guest-voice/contracts'
import { assertGuestVoicePage } from '../guest-voice/guest-voice-interactive.contracts'
import {
  guestVoiceLinkAccess,
  releasableGuestVoicePage,
} from './guest-voice-evidence.server'
import { requireSameGuestVoiceReader } from './guest-voice-reader.server'

// The page's own vocabulary (`?range=`). Guest voice has no "All time": a bookmark that
// still says it reads the automatic window. The marker names the answer the caller can
// draw; a tab from before it is told to reload, before anything is read.
const getGuestVoiceV2Dto = z.strictObject({
  propertyId: z.uuid(),
  range: z.enum(GUEST_VOICE_RANGES),
  dates: z
    .strictObject({ startLocalDate: z.iso.date(), endLocalDate: z.iso.date() })
    .optional(),
  contract: z.literal(GUEST_VOICE_CONTRACT).optional(),
})

/**
 * Guest Voice's page, which Overview shares. A dashboard read (`dashboard.read`); the AI
 * gate, the epoch fences and the final gate stay inside the use case, after its link
 * lookups, and its links follow the reader's Inbox search decision. After the read the
 * search is decided a last time, a refusal at any point of the request withdrawing every
 * link while the counts stay; then, after every lookup, the signed-in reader is checked
 * once more, a refused or changed reader getting an error and nothing of the read,
 * `disabled` included. Only an answer that passes the contract check leaves.
 */
export const getGuestVoiceV2Fn = createServerFn({ method: 'GET' })
  .validator(getGuestVoiceV2Dto)
  .handler(
    tracedHandler(
      async ({ data }): Promise<GuestVoicePageRead> => {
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
          const page = await getContainer().aiPublicApi.readGuestVoiceV2({
            organizationId: context.organizationId,
            propertyId: id,
            actor: context,
            range: guestVoiceReadRange(data.range),
            dates: data.dates,
            links,
          })
          const releasable = await releasableGuestVoicePage(page, links)
          // Last, after every lookup: the reader may have changed meanwhile, and nothing
          // leaves for another.
          await requireSameGuestVoiceReader(headers, context, id)
          return assertGuestVoicePage(releasable, {
            propertyId: data.propertyId,
            range: data.range,
            dates: data.dates,
          })
        } catch (error) {
          // The use case authorizes the reader for the Property itself.
          if (isAiError(error) && error.code === 'forbidden')
            throwContextError('AiError', error, HTTP_STATUS.FORBIDDEN)
          throw catchUntagged(error)
        }
      },
      'GET',
      'ai.getGuestVoiceV2',
    ),
  )
