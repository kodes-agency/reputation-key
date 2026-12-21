import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod/v4'
import { legacySuggestionFields } from './reply-suggestion-schema'
import { getContainer } from '#/composition'
import { headersFromContext } from '#/shared/auth/headers'
import { resolveTenantContext } from '#/shared/auth/middleware'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { catchUntagged, throwContextError } from '#/shared/auth/server-errors'
import { propertyId, reviewId } from '#/shared/domain/ids'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { draftCommandSchema } from '#/shared/reply/draft-session'
import { draftChannelResponse } from './draft-channel.server'
import { replyProgressResponse } from './reply-progress-stream.server'

const requestSchema = z
  .object({
    ...legacySuggestionFields,
    intent: z.enum(['explicit', 'background']).default('explicit'),
    variation: z.number().int().nonnegative().safe().optional(),
    length: z.enum(['standard', 'short']).optional(),
    maxWords: z.number().int().min(8).max(80).optional(),
  })
  .strict()
  .refine((input) => input.maxWords === undefined || input.length === 'short')

/** Separate raw Response transport; v1's DTO, RPC result and provider bytes are unchanged. */
export const generateReplySuggestionStreamFn = createServerFn({ method: 'POST' })
  .validator(z.discriminatedUnion('v', [requestSchema, draftCommandSchema]))
  .handler(
    tracedHandler(
      async ({ data }) => {
        try {
          const ctx = await resolveTenantContext(await headersFromContext())
          const container = getContainer()
          const usesReviewed = (propertyId: string) =>
            container.aiPublicApi.usesReviewedDrafts?.({
              organizationId: ctx.organizationId,
              propertyId,
            }) === true
          if (data.v === 3) {
            await requireExecutionAllowed({
              actor: ctx,
              action: 'reply.manage',
              propertyId: propertyId(data.propertyId),
            })
            const sessions = usesReviewed(data.propertyId)
              ? container.aiPublicApi.draftSessions
              : undefined
            const signal = getRequest().signal
            return draftChannelResponse(
              data,
              async (sink) =>
                sessions && !signal.aborted
                  ? sessions.dispatch(data, ctx, sink)
                  : {
                      state: 'unavailable',
                      nonce: data.nonce,
                      generation: data.generation,
                    },
              async () => sessions?.disconnect(data, ctx),
              signal,
            )
          }
          const id = reviewId(data.reviewId)
          const current =
            await container.reviewPublicApi.aiReviewSource.readCurrentSource({
              organizationId: ctx.organizationId,
              reviewId: id,
            })
          if (current.status === 'not_found')
            throwContextError(
              'AiError',
              { code: 'not_found', message: 'Review not found' },
              404,
            )
          await requireExecutionAllowed({
            actor: ctx,
            action: 'ai.reply.generate',
            propertyId: current.source.propertyId,
          })
          if (usesReviewed(current.source.propertyId))
            return replyProgressResponse(
              async () => ({
                status: 'unavailable',
                code: 'policy_unavailable',
                retryAfterEpochMillis: null,
              }),
              data.intent,
              getRequest().signal,
            )
          const baseReplyStateRevision =
            await container.reviewPublicApi.aiReviewSource.readReplyStateRevision({
              organizationId: ctx.organizationId,
              reviewId: id,
            })
          const browserSignal = getRequest().signal
          return replyProgressResponse(
            (onProgress) =>
              container.aiPublicApi.generateReplySuggestion({
                ...data,
                reviewId: id,
                organizationId: ctx.organizationId,
                propertyId: current.source.propertyId,
                actorUserId: ctx.userId,
                expectedSourceEpoch: current.source.sourceEpoch,
                expectedSourceRevision: current.source.sourceRevision,
                expectedBaseReplyStateRevision: baseReplyStateRevision,
                onProgress,
              }),
            data.intent,
            browserSignal,
          )
        } catch (error) {
          throw catchUntagged(error)
        }
      },
      'POST',
      'ai.generateReplySuggestionStream',
    ),
  )
