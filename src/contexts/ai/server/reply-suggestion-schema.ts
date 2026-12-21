import { z } from 'zod/v4'

/** The transport-specific options are added by each strict legacy validator. */
export const legacySuggestionFields = {
  v: z.undefined().optional(),
  reviewId: z.uuid(),
  tone: z.enum(['professional', 'friendly', 'casual']),
  targetLanguage: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('property_default') }).strict(),
    z.object({ kind: z.literal('review_language') }).strict(),
  ]),
  idempotencyKey: z.uuid(),
  trigger: z.enum(['draft', 'try_again', 'shorter', 'tone']).optional(),
}
