// Both authenticated transports use the same reviewed draft commands.
import { getRequest } from '@tanstack/react-start/server'
import {
  draftCommandSchema,
  draftResultSchema,
  type DraftResult,
} from '#/shared/reply/draft-session'
import './reply-suggestion-stream'
import { createServerFn } from '@tanstack/react-start'
import { disableResponseCaching } from '#/shared/http/no-store.server'
import { z } from 'zod/v4'
import { legacySuggestionFields } from './reply-suggestion-schema'
import { getContainer } from '#/composition'
import { headersFromContext } from '#/shared/auth/headers'
import { resolveTenantContext } from '#/shared/auth/middleware'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { catchUntagged, throwContextError } from '#/shared/auth/server-errors'
import { propertyId, reviewId } from '#/shared/domain/ids'
import { tracedHandler } from '#/shared/observability/traced-server-fn'

const generateReplySuggestionDto = z
  .object({
    ...legacySuggestionFields,
    templateOnly: z.boolean().optional(),
  })
  .strict()

export const generateReplySuggestionFn = createServerFn({ method: 'POST' })
  .validator(z.discriminatedUnion('v', [generateReplySuggestionDto, draftCommandSchema]))
  .handler(
    tracedHandler(
      async ({ data }) => {
        const headers = await headersFromContext()
        const ctx = await resolveTenantContext(headers)
        const container = getContainer()
        try {
          disableResponseCaching()
          const usesReviewed = (propertyId: string) =>
            container.aiPublicApi.usesReviewedDrafts?.({
              organizationId: ctx.organizationId,
              propertyId,
            }) === true
          if (data.v === 3) {
            // The property is checked again against the locked review and current
            // membership. Explicit local actions require no AI permission.
            await requireExecutionAllowed({
              actor: ctx,
              action: 'reply.manage',
              propertyId: propertyId(data.propertyId),
            })
            const sessions = usesReviewed(data.propertyId)
              ? container.aiPublicApi.draftSessions
              : undefined
            const unavailable: DraftResult = {
              status: 'unavailable',
              reason: 'unavailable',
            }
            if (!sessions) return unavailable
            try {
              const value = await sessions.ordinary(data, ctx, getRequest().signal)
              const parsed = draftResultSchema.safeParse(value)
              return parsed.success ? parsed.data : unavailable
            } catch {
              return unavailable
            }
          }
          const id = reviewId(data.reviewId)
          const current =
            await container.reviewPublicApi.aiReviewSource.readCurrentSource({
              organizationId: ctx.organizationId,
              reviewId: id,
            })
          if (current.status === 'not_found') {
            throwContextError(
              'AiError',
              { code: 'not_found', message: 'Review not found' },
              404,
            )
          }
          // A local template needs no AI capability, so the AI permission is
          // not asked for it. It is still a reply for one Property's Review,
          // chosen from that review's rating: either path is decided at the
          // stored review's Property, never skipped.
          // Tenant, permission and Property access come first. Consent eligibility
          // stays in the use case so an out-of-force notice reaches the composer
          // as consent_renewal_required with its actionable notice fix target.
          await requireExecutionAllowed({
            actor: ctx,
            action: data.templateOnly ? 'reply.manage' : 'ai.reply.generate',
            propertyId: current.source.propertyId,
          })
          if (usesReviewed(current.source.propertyId))
            return {
              status: 'unavailable' as const,
              code: 'policy_unavailable' as const,
              retryAfterEpochMillis: null,
            }
          const baseReplyStateRevision =
            await container.reviewPublicApi.aiReviewSource.readReplyStateRevision({
              organizationId: ctx.organizationId,
              reviewId: id,
            })
          return await container.aiPublicApi.generateReplySuggestion({
            organizationId: ctx.organizationId,
            propertyId: current.source.propertyId,
            reviewId: id,
            actorUserId: ctx.userId,
            tone: data.tone,
            targetLanguage: data.targetLanguage,
            idempotencyKey: data.idempotencyKey,
            trigger: data.trigger,
            ...(data.templateOnly ? { templateOnly: true } : {}),
            expectedSourceEpoch: current.source.sourceEpoch,
            expectedSourceRevision: current.source.sourceRevision,
            expectedBaseReplyStateRevision: baseReplyStateRevision,
          })
        } catch (error) {
          throw catchUntagged(error)
        }
      },
      'POST',
      'ai.generateReplySuggestion',
    ),
  )
