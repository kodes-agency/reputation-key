// Every named field must survive parsing unchanged. Verification recomputes
// the stored digest from the parsed configuration (ADR 0061).

import { z } from 'zod/v4'
import { GUEST_LOCALES } from '#/shared/domain/guest-locale'
import { guestLocaleSchema } from '#/shared/domain-schemas/guest-locale-schemas'
import {
  IMMERSIVE_HUB_SCHEMA_VERSION,
  PORTAL_LAYOUTS,
  PORTAL_RATING_QUESTIONS,
} from '../domain/portal-publication-snapshot'

export const portalPresentationSchema = z
  .strictObject({
    layout: z.enum(PORTAL_LAYOUTS),
    ratingQuestion: z.enum(PORTAL_RATING_QUESTIONS),
  })
  .readonly()

const snapshotTextSchema = z
  .object({ value: z.string(), fallbackFrom: guestLocaleSchema.nullable() })
  .readonly()

const localizedContentSchema = z
  .object({
    title: snapshotTextSchema,
    shortDescription: snapshotTextSchema,
    heroAlt: snapshotTextSchema,
    linktreeTitle: snapshotTextSchema,
  })
  .readonly()

const linkTextSchema = z
  .object({
    label: z.string(),
    line: z.string().nullable(),
    fallbackFrom: guestLocaleSchema.nullable(),
  })
  .readonly()

const linkSchema = z
  .object({
    id: z.string().min(1),
    // A website, a phone number or an email address; the verifier holds a
    // `tel:` or `mailto:` address to its stored form.
    url: z.url({ protocol: /^(?:https|tel|mailto)$/u }),
    iconKey: z.string().nullable(),
    imageAssetId: z.string().nullable(),
    texts: z.partialRecord(guestLocaleSchema, linkTextSchema).readonly(),
  })
  .readonly()

const mediaSchema = z
  .object({ assetId: z.string(), width: z.number(), height: z.number() })
  .readonly()

const heroSchema = z
  .object({
    assetId: z.string(),
    width: z.number(),
    height: z.number(),
    focalX: z.number(),
    focalY: z.number(),
  })
  .readonly()

const brandProfileSchema = z
  .object({
    displayName: z.string(),
    wordmark: z.string().nullable(),
    logo: mediaSchema.nullable(),
    hero: heroSchema.nullable(),
    accentColour: z.string(),
    fieldColour: z.string(),
    lookVersion: z.number().int(),
  })
  .readonly()

/** Everything a v3 configuration has beyond the review gateway facts every version shares. */
export const immersiveConfigurationFields = {
  schemaVersion: z.literal(IMMERSIVE_HUB_SCHEMA_VERSION),
  portal: z.object({ id: z.string().min(1), slug: z.string().min(1) }).readonly(),
  guestLocale: guestLocaleSchema,
  languagePackVersion: z.string(),
  localeSet: z.array(guestLocaleSchema).min(1).max(GUEST_LOCALES.length).readonly(),
  languagePackVersions: z.partialRecord(guestLocaleSchema, z.string()).readonly(),
  localizedContent: z.partialRecord(guestLocaleSchema, localizedContentSchema).readonly(),
  linktree: z.object({ enabled: z.boolean() }).readonly(),
  links: z.array(linkSchema).readonly(),
  brandProfile: brandProfileSchema,
  timeZone: z.string(),
  provenance: z
    .object({ aiDraftTextKeys: z.array(z.string()).readonly() })
    .readonly()
    .optional(),
}
