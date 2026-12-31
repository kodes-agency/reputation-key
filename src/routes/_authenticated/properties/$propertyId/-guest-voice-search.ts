import { z } from 'zod/v4'
// Route config is first-paint code; complete target validation lives in the lazy page.
export const guestVoiceDetailSearch = {
  dates: z
    .strictObject({ startLocalDate: z.iso.date(), endLocalDate: z.iso.date() })
    .optional(),
  detail: z.string().max(64).optional().catch(undefined),
}
export type GuestVoiceDetailSearch = z.infer<z.ZodObject<typeof guestVoiceDetailSearch>>
