import { catchUntagged } from '#/shared/auth/server-errors'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod/v4'
import { getContainer } from '#/composition'
import { headersFromContext } from '#/shared/auth/headers'
import { resolveTenantContext } from '#/shared/auth/middleware'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { reviewId } from '#/shared/domain/ids'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { DRAFT_REQUEST_EVENTS } from '#/shared/domain/draft-measurement'

/** Legacy v1/v2: addressed by the generation ID the browser was handed. */
const legacyEvent = z
  .object({
    reviewId: z.uuid(),
    generationId: z.uuid(),
    baseReplyRevision: z.number().int().nonnegative().safe(),
    event: z.enum([
      'shown',
      'dismissed',
      'superseded',
      'draft',
      'try_again',
      'shorter',
      'tone',
    ]),
  })
  .strict()

/** v3: only the version, review, original request key and an allowlisted event. */
const requestEvent = z
  .object({
    version: z.literal('v3'),
    reviewId: z.uuid(),
    requestKey: z.uuid(),
    event: z.enum(DRAFT_REQUEST_EVENTS),
  })
  .strict()

function parseDraftMeasurementEvent(input: unknown) {
  return input !== null && typeof input === 'object' && 'version' in input
    ? requestEvent.parse(input)
    : legacyEvent.parse(input)
}

export const recordDraftMeasurementFn = createServerFn({ method: 'POST' })
  .validator(parseDraftMeasurementEvent)
  .handler(
    tracedHandler(
      async ({ data }) => {
        try {
          const ctx = await resolveTenantContext(await headersFromContext())
          const container = getContainer()
          const current =
            await container.reviewPublicApi.aiReviewSource.readCurrentSource({
              organizationId: ctx.organizationId,
              reviewId: reviewId(data.reviewId),
            })
          if (current.status === 'not_found') return
          await requireExecutionAllowed({
            actor: ctx,
            action: 'reply.manage',
            propertyId: current.source.propertyId,
          })
          await container.aiPublicApi.recordDraftMeasurement(
            {
              organizationId: ctx.organizationId,
              propertyId: current.source.propertyId,
              reviewId: data.reviewId,
              actorUserId: ctx.userId,
            },
            'version' in data
              ? { version: data.version, requestKey: data.requestKey, event: data.event }
              : data,
          )
        } catch (error) {
          throw catchUntagged(error)
        }
      },
      'POST',
      'ai.recordDraftMeasurement',
    ),
  )
