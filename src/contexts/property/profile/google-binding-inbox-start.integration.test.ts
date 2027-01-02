// Where an imported Property's Inbox starts, against real PostgreSQL: the
// import stores the line, and linking the Property again keeps it.

import { afterEach, describe, expect, it } from 'vitest'
import { getDb } from '#/shared/db'
import { googleConnectionId, organizationId, propertyId } from '#/shared/domain/ids'
import { setupIntegrationDb } from '#/shared/testing/integration-helpers'
import { seedGoogleConnection } from '#/shared/testing/google-connection-seed'
import { replyScopeEffects } from '#/contexts/reputation/public-api'
import type { Property } from '../domain/types'
import { buildGoogleImportedProperty } from './build-google-imported-property.server'
import { createPropertyGoogleBindingStore } from './google-binding-store.server'
import { createPropertyRepository } from './property-repository.server'

const ORG_ID = organizationId('org-inbox-start-binding')
const OTHER_ORG_ID = organizationId('org-inbox-start-binding-other')
const CONNECTION_ID = googleConnectionId('00000000-0000-4000-8000-000000000311')
const PROPERTY_ID = propertyId('10000000-0000-4000-8000-000000000311')
const NOW = new Date('2026-08-12T12:00:00.000Z')
const GRANT = {
  organizationId: ORG_ID,
  lockInitiator: async () => true,
  lockPermissionVersion: async () => true,
  expectedLifecycleVersion: 1,
  expectedAccessVersion: 1,
}

const { getPool } = setupIntegrationDb({
  orgA: ORG_ID,
  orgB: OTHER_ORG_ID,
  tables: ['properties', 'outbox_events', 'google_connections'],
})

const db = getDb()
const store = createPropertyGoogleBindingStore(db, replyScopeEffects)
const propertyRepo = createPropertyRepository(db)

// A receipt outlives the truncated tables and would replay instead of writing.
afterEach(async () => {
  await getPool().query(
    `DELETE FROM idempotency_receipts WHERE payload->>'organizationId' = $1`,
    [ORG_ID],
  )
})

async function importProperty(
  key: string,
  answer: Partial<Property> = {},
): Promise<Property> {
  await seedGoogleConnection(getPool(), {
    id: CONNECTION_ID,
    organizationId: ORG_ID,
    googleSubject: 'inbox-start-subject',
    onExistingId: 'keep',
  })
  const property = {
    ...buildGoogleImportedProperty({
      organizationId: ORG_ID,
      propertyId: PROPERTY_ID,
      importItemId: key,
      connectionId: CONNECTION_ID,
      accountId: 'account-1',
      locationId: 'location-inbox-start',
      name: 'Harbour Hotel',
      address: '1 Main Street',
      countryCode: 'US',
      timezone: 'America/New_York',
      confirmedBy: 'user-1',
      now: NOW,
    }),
    ...answer,
  }
  await store.createBoundProperty({
    ...GRANT,
    idempotencyKey: key,
    property,
    now: NOW,
  })
  return property
}

describe.sequential('where an imported Property’s Inbox starts', () => {
  it('is stored with the Property an import creates, with no answer yet', async () => {
    await importProperty('20000000-0000-4000-8000-000000000311')

    await expect(propertyRepo.findById(ORG_ID, PROPERTY_ID)).resolves.toMatchObject({
      inboxStartsAt: new Date('2026-07-13T04:00:00.000Z'),
      inboxHistory: null,
    })
  })

  it('keeps the line and the answer through a disconnect and a relink', async () => {
    const answer = {
      inboxStartsAt: new Date('2025-08-12T04:00:00.000Z'),
      inboxHistory: '12_months' as const,
    }
    const property = await importProperty('20000000-0000-4000-8000-000000000312', answer)
    await store.disconnect({
      organizationId: ORG_ID,
      propertyId: PROPERTY_ID,
      expectedSourceEpoch: property.sourceEpoch,
      expectedProfileVersion: property.profileVersion,
      now: NOW,
    })
    const disconnected = await store.readSummary(ORG_ID, PROPERTY_ID)

    await store.relink({
      ...GRANT,
      propertyId: PROPERTY_ID,
      idempotencyKey: '20000000-0000-4000-8000-000000000313',
      connectionId: CONNECTION_ID,
      accountId: 'account-1',
      locationId: 'location-inbox-start',
      profile: {
        name: 'Harbour Hotel',
        address: '1 Main Street',
        timezone: 'America/Chicago',
        confirmedBy: 'user-2',
      },
      expectedSourceEpoch: disconnected!.sourceEpoch,
      expectedProfileVersion: disconnected!.profileVersion,
      now: new Date('2026-12-01T12:00:00.000Z'),
    })

    await expect(propertyRepo.findById(ORG_ID, PROPERTY_ID)).resolves.toMatchObject({
      ...answer,
      googleBindingState: 'active',
      timezone: 'America/Chicago',
    })
  })
})
