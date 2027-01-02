import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { withDatabaseBeforeMigration } from '#/shared/testing/database-before-migration'
import { seedGoogleConnection } from '#/shared/testing/google-connection-seed'
import manifest from '../../../test-fixtures/populated-upgrade/manifest.json'
import { migrateJournal } from './migrate-journal.server'

const FILL = '0196_fill_property_inbox_start'
const ORGANIZATION = manifest.organizationIds[0]!
// Late in the evening UTC is already the next day in Sofia, two hours ahead.
const ADDED_AT = '2027-01-10T22:30:00.000Z'
const OWN_LINE = new Date('2026-10-01T21:00:00.000Z')

type Seed = Readonly<{
  binding: 'active' | 'disconnected' | 'unbound'
  timezone?: string
  startsAt?: Date
  history?: string
}>

it(
  'gives every Property that has or had a Google link its line and an answer, and keeps what is already there',
  () =>
    withDatabaseBeforeMigration(
      FILL,
      async ({ client, entries, migrationIndex, migrateThrough }) => {
        await migrateThrough(migrationIndex)
        const { connectionId } = await seedGoogleConnection(client, {
          organizationId: ORGANIZATION,
        })

        // Plain SQL: this database stays at one migration while the schema moves on.
        const seedProperty = async ({ binding, timezone, startsAt, history }: Seed) => {
          const id = randomUUID()
          const link =
            binding === 'unbound' ? [] : [connectionId, 'account-1', `location-${id}`]
          await client.query(
            `INSERT INTO properties (id, organization_id, name, slug, timezone, created_at,
               google_binding_state, google_connection_id, gbp_account_id, gbp_location_id,
               inbox_starts_at, inbox_history)
             VALUES ($1::uuid, $2, 'Lake House', 'lake-' || $1, $3, $4,
               $5, $6, $7, $8, $9, $10)`,
            [
              id,
              ORGANIZATION,
              timezone ?? 'Europe/Sofia',
              ADDED_AT,
              binding,
              ...[0, 1, 2].map((index) => link[index] ?? null),
              startsAt ?? null,
              history ?? null,
            ],
          )
          return id
        }
        const inboxStart = async (id: string) =>
          (
            await client.query(
              'SELECT inbox_starts_at AS "startsAt", inbox_history AS history FROM properties WHERE id = $1',
              [id],
            )
          ).rows[0]

        const unanswered = await seedProperty({ binding: 'active' })
        const disconnected = await seedProperty({ binding: 'disconnected' })
        const unknownZone = await seedProperty({
          binding: 'active',
          timezone: 'Nowhere/Unknown',
        })
        const withLine = await seedProperty({ binding: 'active', startsAt: OWN_LINE })
        const answered = await seedProperty({
          binding: 'active',
          startsAt: OWN_LINE,
          history: '12_months',
        })
        const neverLinked = await seedProperty({ binding: 'unbound' })

        await migrateThrough(migrationIndex + 1)

        for (const id of [unanswered, disconnected]) {
          expect(await inboxStart(id)).toEqual({
            startsAt: new Date('2026-12-11T22:00:00.000Z'),
            history: '30_days',
          })
        }
        expect(await inboxStart(unknownZone)).toEqual({
          startsAt: new Date('2026-12-11T00:00:00.000Z'),
          history: '30_days',
        })
        expect(await inboxStart(withLine)).toEqual({
          startsAt: OWN_LINE,
          history: '30_days',
        })
        expect(await inboxStart(answered)).toEqual({
          startsAt: OWN_LINE,
          history: '12_months',
        })
        expect(await inboxStart(neverLinked)).toEqual({ startsAt: null, history: null })

        // The deploy waits until web and worker both set the two columns themselves.
        const applied = await client.query(
          'SELECT is_contract FROM drizzle.__drizzle_migrations WHERE created_at = $1',
          [entries[migrationIndex]!.when],
        )
        expect(applied.rows).toEqual([{ is_contract: true }])
        await migrateJournal(client, 'drizzle')
      },
    ),
  150_000,
)
