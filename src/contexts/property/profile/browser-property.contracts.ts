// Property context — the Property as a browser may receive it.

import {
  businessFamilyOfCategory,
  type BusinessFamily,
} from '#/shared/google-contracts/google-business-family'
import type { Property } from '../domain/types'

/**
 * What a browser is told about the Google review destination: its state and
 * when it was read. The URI stays on the server in every state. A guest is
 * given it by the Portal publication, and only while it is `verified`.
 */
export type BrowserGoogleReviewDestination = Readonly<
  Pick<NonNullable<Property['googleReviewDestination']>, 'state' | 'retrievedAt'>
>

/**
 * Browser-safe Property. Contains no provider or connection identifiers: the
 * Google account and location suffixes, the Organization connection reference
 * and the review URI are server-only (ADR 0050). The manager app reads the
 * binding and destination states, never the identifiers behind them. The Google
 * primary category is server-only too: it is a vocabulary hint for review
 * analysis and never shown as a venue type (docs/BETA.md §3), so no browser is
 * sent it to show. What a browser does get is `businessFamily`: lodging, food
 * and drink, beauty and wellness, or null. It only picks the plain word lists
 * the Google page groups search words with, in the browser, and is never shown.
 */
export type BrowserProperty = Readonly<
  Omit<
    Property,
    | 'gbpAccountId'
    | 'gbpLocationId'
    | 'googleConnectionId'
    | 'googleReviewDestination'
    | 'googlePrimaryCategory'
    | 'googlePrimaryCategoryUpdatedAt'
  > & {
    googleReviewDestination?: BrowserGoogleReviewDestination
    businessFamily: BusinessFamily | null
  }
>

/** The one mapping every Property server function answers through. */
export function toBrowserProperty(property: Property): BrowserProperty {
  const {
    gbpAccountId: _account,
    gbpLocationId: _location,
    googleConnectionId: _connection,
    googleReviewDestination: destination,
    googlePrimaryCategory: category,
    googlePrimaryCategoryUpdatedAt: _categoryReadAt,
    ...browserSafe
  } = property
  const businessFamily = businessFamilyOfCategory(category)
  if (!destination) return { ...browserSafe, businessFamily }
  return {
    ...browserSafe,
    businessFamily,
    googleReviewDestination: {
      state: destination.state,
      retrievedAt: destination.retrievedAt,
    },
  }
}
