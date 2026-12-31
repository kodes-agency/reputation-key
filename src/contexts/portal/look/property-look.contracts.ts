import { z } from 'zod/v4'
import { MAX_ADDITIONAL_GUEST_LOCALES } from '#/shared/domain/guest-locale'
import { offeredGuestLocaleSchema } from '#/shared/domain-schemas/guest-locale-schemas'
import {
  PORTAL_LAYOUTS,
  PORTAL_RATING_QUESTIONS,
} from '../domain/portal-publication-snapshot'
import { BACKGROUND_MODES } from '../domain/property-look'

const propertyIdSchema = z.string().min(1, 'Property ID is required')

export const colourSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/iu, 'Choose a valid six-digit colour')

const layout = z.enum(PORTAL_LAYOUTS)
const question = z.enum(PORTAL_RATING_QUESTIONS)

/** Null returns just this group to the Property default. */
export const portalPresentationInputSchema = z.strictObject({
  propertyId: propertyIdSchema,
  portalId: z.uuid('Choose a portal'),
  change: z.discriminatedUnion('group', [
    z.strictObject({ group: z.literal('layout'), value: layout.nullable() }),
    z.strictObject({ group: z.literal('question'), value: question.nullable() }),
  ]),
})

export type PortalPresentationInput = z.infer<typeof portalPresentationInputSchema>

/** A missing layout or question preserves the saved choice, including an untouched v3 page. */
const fullPropertyLookInput = z.object({
  propertyId: propertyIdSchema,
  guestLayout: layout.optional(),
  ratingQuestion: question.optional(),
  accentColour: colourSchema,
  backgroundMode: z.enum(BACKGROUND_MODES),
  /** Read only when the background is manual. */
  backgroundColour: colourSchema.optional(),
  /** The use case trims it and holds it to 24 characters; null clears it. */
  wordmark: z.string().max(200).nullable().optional(),
})

// A presentation-only edit must not send a stale copy of the wordmark or
// colours. Reject incomplete colour writes instead of silently ignoring them.
export const propertyLookInputSchema = z.union([
  fullPropertyLookInput,
  fullPropertyLookInput
    .pick({ propertyId: true, guestLayout: true, ratingQuestion: true })
    .strict()
    .refine(
      (value) => value.guestLayout !== undefined || value.ratingQuestion !== undefined,
    ),
])
export type SavePropertyLookInput = z.infer<typeof propertyLookInputSchema>

/** The languages a new Portal starts with: ordered, the first is its primary. */
export const propertyDefaultLocalesInputSchema = z.object({
  propertyId: propertyIdSchema,
  locales: z
    .array(offeredGuestLocaleSchema)
    .min(1, 'Choose at least one language')
    .max(MAX_ADDITIONAL_GUEST_LOCALES + 1),
})

const assetIdSchema = z.uuid('Choose an uploaded image')
export const focalSchema = z.number().min(0).max(1)

/**
 * Put an uploaded photograph on the look, move where it is anchored, or take it
 * off (`assetId: null`). A description is kept per language; null clears one. The
 * use case holds a description to 160 characters, so the bound here only keeps an
 * absurd body out.
 */
export const propertyHeroInputSchema = z.object({
  propertyId: propertyIdSchema,
  assetId: assetIdSchema.nullable(),
  focalX: focalSchema.optional(),
  focalY: focalSchema.optional(),
  altTexts: z
    .array(
      z.object({
        locale: offeredGuestLocaleSchema,
        text: z.string().max(2000).nullable(),
      }),
    )
    .max(MAX_ADDITIONAL_GUEST_LOCALES + 1)
    .optional(),
})

/** Put an uploaded logo on the look, or take it off (`assetId: null`). */
export const propertyLogoInputSchema = z.object({
  propertyId: propertyIdSchema,
  assetId: assetIdSchema.nullable(),
})
