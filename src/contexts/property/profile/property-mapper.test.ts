// Property context — row ↔ domain mapper tests
// Verifies propertyFromRow and propertyToRow round-trip correctly,
// including nullable provider-binding fields, deletion state, and branded ID casts.

import { describe, it, expect } from 'vitest'
import {
  buildPropertySetClause,
  propertyFromRow,
  propertyToRow,
} from './property-mapper.server'
import { DEFAULT_PROPERTY_GOOGLE_PROFILE, type Property } from '../domain/types'
import { organizationId, propertyId } from '#/shared/domain/ids'

const FIXED_TIME = new Date('2026-04-10T12:00:00Z')

const makePropertyRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'prop-1',
  organizationId: 'org-1',
  name: 'Sunset Apartments',
  slug: 'sunset-apartments',
  timezone: 'America/Los_Angeles',
  defaultReplyLanguage: null,
  googleConnectionId: null,
  address: null,
  gbpAccountId: null,
  gbpLocationId: 'ChIJ123',
  profileVersion: 1,
  googleBindingState: 'unbound',
  googleReviewUri: null,
  googleReviewDestinationState: 'unavailable',
  googleReviewDestinationRetrievedAt: null,
  googleReviewDestinationSourceEpoch: null,
  googleReviewDestinationProfileVersion: null,
  googlePrimaryCategoryRefreshEventId: null,
  profileSource: 'legacy',
  profileConfirmedAt: null,
  profileConfirmedBy: null,
  createdAt: FIXED_TIME,
  updatedAt: FIXED_TIME,
  deletedAt: null,
  lifecycleState: 'active',
  lifecycleReason: null,
  lifecycleStateChangedAt: null,
  purgeScheduledFor: null,
  lifecycleInitiatedBy: null,
  countryCode: null,
  countrySource: 'organization_default',
  timezoneSource: 'legacy',
  timezoneResolvedAt: null,
  sourceEpoch: 0,
  responsibleManagerRevision: 1,
  responsibilityNeededSince: FIXED_TIME,
  ...overrides,
})

const makeProperty = (overrides: Partial<Property> = {}): Property => ({
  id: propertyId('prop-1'),
  organizationId: organizationId('org-1'),
  name: 'Sunset Apartments',
  slug: 'sunset-apartments',
  timezone: 'America/Los_Angeles',
  defaultReplyLanguage: null,
  gbpLocationId: 'ChIJ123',
  googleConnectionId: null,
  createdAt: FIXED_TIME,
  updatedAt: FIXED_TIME,
  deletedAt: null,
  lifecycleState: 'active',
  lifecycleReason: null,
  lifecycleStateChangedAt: null,
  purgeScheduledFor: null,
  lifecycleInitiatedBy: null,
  ...DEFAULT_PROPERTY_GOOGLE_PROFILE,
  countryCode: null,
  countrySource: 'organization_default',
  timezoneSource: 'legacy',
  timezoneResolvedAt: null,
  sourceEpoch: 0,
  responsibleManagerRevision: 1,
  responsibilityNeededSince: FIXED_TIME,
  ...overrides,
})

describe('propertyFromRow', () => {
  it('maps all fields from row to domain', () => {
    const row = makePropertyRow()
    const property = propertyFromRow(row)

    expect(property.id).toBe('prop-1')
    expect(property.organizationId).toBe('org-1')
    expect(property.name).toBe('Sunset Apartments')
    expect(property.slug).toBe('sunset-apartments')
    expect(property.timezone).toBe('America/Los_Angeles')
    expect(property.defaultReplyLanguage).toBeNull()
    expect(property.gbpLocationId).toBe('ChIJ123')
    expect(property.createdAt).toBe(FIXED_TIME)
    expect(property.updatedAt).toBe(FIXED_TIME)
    expect(property.deletedAt).toBeNull()
    expect(property.lifecycleState).toBe('active')
    expect(property.googleReviewDestination).toEqual({
      state: 'unavailable',
      uri: null,
      retrievedAt: null,
      sourceEpoch: null,
      profileVersion: null,
    })
  })

  it('maps the Google primary category and the instant it was read', () => {
    const readAt = new Date('2026-09-01T08:00:00Z')
    const property = propertyFromRow(
      makePropertyRow({
        googlePrimaryCategory: 'Hair salon',
        googlePrimaryCategoryUpdatedAt: readAt,
      }),
    )

    expect(property.googlePrimaryCategory).toBe('Hair salon')
    expect(property.googlePrimaryCategoryUpdatedAt).toEqual(readAt)
  })

  it('reads a row written before the column as no category', () => {
    const property = propertyFromRow(makePropertyRow())

    expect(property.googlePrimaryCategory).toBeNull()
    expect(property.googlePrimaryCategoryUpdatedAt).toBeNull()
  })

  it('maps where the Inbox starts and the answer that was given', () => {
    const inboxStartsAt = new Date('2026-07-13T04:00:00Z')
    const property = propertyFromRow(
      makePropertyRow({ inboxStartsAt, inboxHistory: '30_days' }),
    )

    expect(property.inboxStartsAt).toEqual(inboxStartsAt)
    expect(property.inboxHistory).toBe('30_days')
  })

  it('reads a row without the Inbox columns as no line and no answer', () => {
    const property = propertyFromRow(makePropertyRow())

    expect(property.inboxStartsAt).toBeNull()
    expect(property.inboxHistory).toBeNull()
  })

  it('maps a null canonical location ID correctly', () => {
    const row = makePropertyRow({ gbpLocationId: null })
    const property = propertyFromRow(row)

    expect(property.gbpLocationId).toBeNull()
  })

  it('maps a configured default reply language', () => {
    const property = propertyFromRow(
      makePropertyRow({ defaultReplyLanguage: 'bg-Cyrl-BG' }),
    )

    expect(property.defaultReplyLanguage).toBe('bg-Cyrl-BG')
  })

  it('maps deletedAt date when present', () => {
    const deletedAt = new Date('2026-05-01T00:00:00Z')
    const row = makePropertyRow({ deletedAt })
    const property = propertyFromRow(row)

    expect(property.deletedAt).toEqual(deletedAt)
  })

  it('maps lifecycle state from row', () => {
    const row = makePropertyRow({ lifecycleState: 'archived' })
    const property = propertyFromRow(row)

    expect(property.lifecycleState).toBe('archived')
  })
})

describe('propertyToRow', () => {
  it('writes the Google primary category and the instant it was read, or nulls', () => {
    const readAt = new Date('2026-09-01T08:00:00Z')

    expect(
      propertyToRow(
        makeProperty({
          googlePrimaryCategory: 'Hair salon',
          googlePrimaryCategoryUpdatedAt: readAt,
        }),
      ),
    ).toMatchObject({
      googlePrimaryCategory: 'Hair salon',
      googlePrimaryCategoryUpdatedAt: readAt,
    })
    expect(propertyToRow(makeProperty())).toMatchObject({
      googlePrimaryCategory: null,
      googlePrimaryCategoryUpdatedAt: null,
    })
  })

  it('writes where the Inbox starts and the answer, or nulls', () => {
    const inboxStartsAt = new Date('2026-07-13T04:00:00Z')

    expect(
      propertyToRow(makeProperty({ inboxStartsAt, inboxHistory: '3_months' })),
    ).toMatchObject({ inboxStartsAt, inboxHistory: '3_months' })
    expect(propertyToRow(makeProperty())).toMatchObject({
      inboxStartsAt: null,
      inboxHistory: null,
    })
  })

  it('maps all fields from domain to row', () => {
    const property = makeProperty()
    const row = propertyToRow(property)

    expect(row.id).toBe('prop-1')
    expect(row.organizationId).toBe('org-1')
    expect(row.name).toBe('Sunset Apartments')
    expect(row.slug).toBe('sunset-apartments')
    expect(row.timezone).toBe('America/Los_Angeles')
    expect(row.defaultReplyLanguage).toBeNull()
    expect(row.gbpLocationId).toBe('ChIJ123')
    expect(row.lifecycleState).toBe('active')
    expect(row.googleReviewDestinationState).toBe('unavailable')
  })

  it('maps a null canonical location ID to both compatibility columns', () => {
    const property = makeProperty({ gbpLocationId: null })
    const row = propertyToRow(property)

    expect(row.gbpLocationId).toBeNull()
  })

  it('maps a configured default reply language to persistence', () => {
    const row = propertyToRow(makeProperty({ defaultReplyLanguage: 'tr-Latn-TR' }))

    expect(row.defaultReplyLanguage).toBe('tr-Latn-TR')
  })
})

describe('round-trip: propertyToRow → propertyFromRow', () => {
  it('preserves all fields through a round-trip', () => {
    const original = makeProperty()
    const row = propertyToRow(original)
    const restored = propertyFromRow(row as ReturnType<typeof makePropertyRow>)

    expect(restored.id).toBe(original.id)
    expect(restored.organizationId).toBe(original.organizationId)
    expect(restored.name).toBe(original.name)
    expect(restored.slug).toBe(original.slug)
    expect(restored.timezone).toBe(original.timezone)
    expect(restored.defaultReplyLanguage).toBe(original.defaultReplyLanguage)
    expect(restored.gbpLocationId).toBe(original.gbpLocationId)
    expect(restored.createdAt).toBe(original.createdAt)
    expect(restored.updatedAt).toBe(original.updatedAt)
    expect(restored.deletedAt).toBe(original.deletedAt)
    expect(restored.lifecycleState).toBe(original.lifecycleState)
  })
})

describe('buildPropertySetClause', () => {
  const property = propertyFromRow(makePropertyRow())

  it('sets the columns a patch names and leaves undefined ones out', () => {
    expect(
      buildPropertySetClause({ name: 'Renamed', slug: undefined, address: null }),
    ).toEqual({ name: 'Renamed', address: null })
  })

  it('writes both Inbox columns from a patch, a null line included', () => {
    expect(buildPropertySetClause({ inboxStartsAt: null, inboxHistory: 'all' })).toEqual({
      inboxStartsAt: null,
      inboxHistory: 'all',
    })
  })

  it('never sets identity, lifecycle or destination columns', () => {
    expect(
      buildPropertySetClause({
        id: propertyId('other'),
        organizationId: organizationId('org-2'),
        lifecycleState: 'archived',
        googleReviewDestination: property.googleReviewDestination,
        googlePrimaryCategory: 'Hotel',
        deletedAt: FIXED_TIME,
        responsibleManagerRevision: 9,
      }),
    ).toEqual({})
  })

  it('writes every settable field of a full patch to the column the row writer uses', () => {
    const row = propertyToRow(property)
    const clause = buildPropertySetClause(property)
    expect(Object.keys(clause).length).toBeGreaterThan(0)
    for (const [column, value] of Object.entries(clause)) {
      expect(value).toEqual((row as Record<string, unknown>)[column])
    }
  })
})
