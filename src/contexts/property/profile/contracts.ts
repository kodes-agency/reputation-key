// Property context — update property DTO

import { z } from 'zod/v4'
import { parseCanonicalReplyLanguageTag } from '#/shared/reply-language-catalogue'
import { INBOX_HISTORY_CHOICES } from './inbox-history.contracts'

const canonicalReplyLanguageSchema = z
  .string()
  .min(7)
  .max(35)
  .refine((value) => parseCanonicalReplyLanguageTag(value) !== null, {
    message: 'Choose a supported canonical reply language',
  })

export const updatePropertyInputSchema = z
  .object({
    propertyId: z.string().min(1, 'Property ID is required'),
    /** Profile editor snapshot. Other commands, such as a reply-language change, don't edit this group. */
    expectedProfile: z
      .object({
        profileVersion: z.number().int().positive(),
        sourceEpoch: z.number().int().nonnegative(),
        countryCode: z.string().length(2).nullable(),
      })
      .strict()
      .optional(),
    name: z.string().min(1, 'This field is required').max(100).optional(),
    slug: z.string().min(2, 'Must be at least 2 characters').max(64).optional(),
    timezone: z.string().min(1, 'This field is required').optional(),
    /** Null explicitly clears the tenant-confirmed reply-language preference. */
    defaultReplyLanguage: canonicalReplyLanguageSchema.nullable().optional(),
    /** Setup only fills a missing preference. A normal edit may replace one. */
    requireUnsetReplyLanguage: z.literal(true).optional(),
    /** ISO 3166-1 alpha-2 business location. */
    countryCode: z.string().length(2).optional(),
    /** How far back the Inbox goes. No null: an answer cannot be taken back. */
    inboxHistory: z.enum(INBOX_HISTORY_CHOICES).optional(),
  })
  .strict()

export type UpdatePropertyInput = z.infer<typeof updatePropertyInputSchema>
