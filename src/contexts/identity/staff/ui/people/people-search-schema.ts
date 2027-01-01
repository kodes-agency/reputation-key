import { z } from 'zod/v4'

/**
 * Setup can open the role chooser. Links from when it had a Staff and a
 * Directory tab still carry `?tab=`, so the schema accepts and drops it rather
 * than failing the route.
 */
export const peopleSearchSchema = z.object({
  setup: z.literal('invite').optional().catch(undefined),
})
