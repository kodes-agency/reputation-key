// The two facts about a Property the Ratings check-in needs beyond its id: the
// time zone its days are cut in, and the country that decides which day a week
// starts on.
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'

export type RatingsPropertyFacts = Readonly<{
  timezone: string
  countryCode: string | null
}>

/** Null when the Property does not exist in the Organization. */
export type ReadRatingsPropertyFacts = (
  organizationId: OrganizationId,
  propertyId: PropertyId,
) => Promise<RatingsPropertyFacts | null>

export const createRatingsPropertyFactsReader =
  (db: Database): ReadRatingsPropertyFacts =>
  async (organizationId, propertyId) => {
    const result = await db.execute<{
      timezone: string
      country_code: string | null
    }>(sql`
      SELECT timezone, country_code FROM properties
      WHERE organization_id = ${organizationId} AND id = ${propertyId} AND deleted_at IS NULL
      LIMIT 1
    `)
    const row = result.rows[0]
    return row ? { timezone: row.timezone, countryCode: row.country_code } : null
  }
