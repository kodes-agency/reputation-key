import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { oldTimezone, VALID_TIMEZONES } from '#/shared/domain/timezones'
import { withDatabaseBeforeMigration } from '#/shared/testing/database-before-migration'
import {
  insertGoogleImport,
  insertGoogleItem,
} from '#/shared/testing/google-import-rights-seed'
import manifest from '../../../test-fixtures/populated-upgrade/manifest.json'

const RENAME = '0195_modern_timezone_names'
const ORGANIZATION = manifest.organizationIds[0]!
const AT = new Date('2026-12-01T00:00:00.000Z')

const MODERN = [
  ...VALID_TIMEZONES.filter((timezone) => oldTimezone(timezone)),
  'Europe/Sofia',
]
const STORED = MODERN.map((timezone) => oldTimezone(timezone) ?? timezone)
const SLUG = 'timezone-names-'

it(
  'renames every stored zone that has an old name, and no other',
  () =>
    withDatabaseBeforeMigration(
      RENAME,
      async ({ client, entries, migrationIndex, migrateThrough }) => {
        await migrateThrough(migrationIndex)
        const importId = randomUUID()
        await insertGoogleImport(client, {
          importId,
          organizationId: ORGANIZATION,
          userId: `${SLUG}user`,
          totalCount: STORED.length,
          replayDigest: 'a'.repeat(43),
          at: AT,
        })
        // Plain SQL: the columns convert every name that goes through the schema.
        const propertyIds: string[] = []
        for (const timezone of STORED) {
          const propertyId = randomUUID()
          propertyIds.push(propertyId)
          await client.query(
            `INSERT INTO properties (id, organization_id, name, slug, timezone, country_code)
             VALUES ($1::uuid, $2, 'Lake House', '${SLUG}' || $1, $3, 'US')`,
            [propertyId, ORGANIZATION, timezone],
          )
          await client.query(
            `INSERT INTO ai_property_processing_profiles
               (property_id, organization_id, country_code, timezone, processing_region,
                routing_policy_version, provider_deployment_profile_version, source_epoch,
                profile_version, lifecycle_state, updated_at)
             VALUES ($1, $2, 'US', $3, 'global', 1, 'v1', 0, 1, 'active', $4)`,
            [propertyId, ORGANIZATION, timezone, AT],
          )
          await insertGoogleItem(client, {
            organizationId: ORGANIZATION,
            importId,
            propertyId,
            at: AT,
          })
          await client.query(
            'UPDATE google_import_items SET timezone = $1 WHERE destination_property_id = $2',
            [timezone, propertyId],
          )
          await client.query(
            `INSERT INTO notification_user_settings (user_id, organization_id, timezone)
             VALUES ('${SLUG}' || $1::text, $2, $3)`,
            [propertyId, ORGANIZATION, timezone],
          )
        }

        await migrateThrough(migrationIndex + 1)

        for (const [table, property] of [
          ['properties', 'id::text'],
          ['ai_property_processing_profiles', 'property_id::text'],
          ['google_import_items', 'destination_property_id::text'],
          ['notification_user_settings', `replace(user_id, '${SLUG}', '')`],
        ]) {
          const { rows } = await client.query<{ timezone: string }>(
            `SELECT timezone FROM ${table} WHERE ${property} = ANY($1)
             ORDER BY array_position($1::text[], ${property})`,
            [propertyIds],
          )
          expect(
            rows.map((row) => row.timezone),
            table,
          ).toEqual(MODERN)
        }

        // The deploy waits until web and worker both write only the modern names.
        const applied = await client.query(
          'SELECT is_contract FROM drizzle.__drizzle_migrations WHERE created_at = $1',
          [entries[migrationIndex]!.when],
        )
        expect(applied.rows).toEqual([{ is_contract: true }])
      },
    ),
  150_000,
)
