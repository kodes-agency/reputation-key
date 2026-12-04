// Bulk seeding for the capacity load test (`capacity.load.test.ts`). Every
// statement is one INSERT ... SELECT over generate_series, so 500,000 queued
// entries take seconds, not minutes. Nothing here goes through the import path
// or an enrollment: the rows are what those paths would have left.
//
// Everything lives under organizations named `ai-load-*`, and the load test owns
// ai_review_analysis_backlog for its whole run (the hand-out is cross-tenant), so
// `clearLoadData` empties that table too.

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { getPool } from '#/shared/db/pool'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { openAiExecutionControls } from '#/shared/db/testing/ai-execution-control-fixture'
import { seedEnabledReviewAnalysis } from '#/shared/db/testing/enabled-review-analysis-fixture'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { computeAiReviewSourceProvenance } from '#/contexts/reputation/reviews/ai-review-source.server'
import { createReviewAnalysisEnrollmentAdapter } from './enrollment-store.server'
import { REVIEW_ANALYSIS_STAGE_AGE_DAYS } from '../domain/review-analysis-stages'

export const LOAD_ORGANIZATION_PREFIX = 'ai-load-'
const DAY_MILLIS = 24 * 60 * 60 * 1_000

/** The text every analysable review carries: one sentence the fake provider's answer cites. */
export const LOAD_REVIEW_TEXT = 'The kitchen made several guests sick.'
const LOAD_REVIEW_RATING = 4
const LOAD_REVIEW_LANGUAGE = 'en'

export type LoadScope = Readonly<{ organizationId: string; propertyId: string }>

export function loadOrganizationId(label: string | number): string {
  return `${LOAD_ORGANIZATION_PREFIX}${label}`
}

/**
 * Every row the load test may have left: the whole backlog, then the
 * organizations by the only legal teardown, after the rows that hold them.
 *
 * The backlog is truncated, not deleted from: its key to `reviews` has no index
 * on the review, so deleting a review scans the table, and a table that held
 * 500,000 rows a moment ago is 500,000 dead rows to scan for each of them.
 */
export async function clearLoadData(db: Database): Promise<void> {
  await db.execute(sql`TRUNCATE ai_review_analysis_backlog`)
  const found = await db.execute<{ id: string }>(
    sql`SELECT id FROM organization WHERE id LIKE ${LOAD_ORGANIZATION_PREFIX + '%'}`,
  )
  const ids = found.rows.map(({ id }) => id)
  const pattern = `${LOAD_ORGANIZATION_PREFIX}%`
  await db.execute(sql`
    DELETE FROM event_consumer_receipts
    WHERE event_id IN (SELECT id FROM outbox_events WHERE organization_id LIKE ${pattern})
  `)
  await db.execute(sql`DELETE FROM outbox_events WHERE organization_id LIKE ${pattern}`)
  // A property is not tied to its organization by a key, and its reviews, source
  // contents and consent go with it.
  await db.execute(sql`DELETE FROM properties WHERE organization_id LIKE ${pattern}`)
  // Analyses hold their operation, so the operations go after the properties' reviews.
  await db.execute(sql`DELETE FROM ai_operations WHERE organization_id LIKE ${pattern}`)
  await deleteTestOrganizations(db, ids)
}

export async function createOrganizations(
  db: Database,
  ids: readonly string[],
): Promise<void> {
  for (const id of ids) {
    await db.execute(sql`
      INSERT INTO organization (id, name, slug, "createdAt")
      VALUES (${id}, ${`Load ${id}`}, ${`t-${id.replace(/-/g, '')}`}, now())
    `)
  }
}

/** `count` active properties in one organization; their ids in creation order. */
export async function createProperties(
  db: Database,
  input: Readonly<{ organizationId: string; count: number }>,
): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    INSERT INTO properties (
      id, organization_id, name, slug, timezone, country_code, profile_version, source_epoch
    )
    SELECT gen_random_uuid(), ${input.organizationId}, 'Load property ' || n,
           'load-property-' || n, 'America/New_York', 'US', 1, 0
    FROM generate_series(1, ${input.count}::int) AS n
    RETURNING id
  `)
  return result.rows.map(({ id }) => id)
}

/**
 * The share of reviews published inside the last twelve months, and the age
 * stages the load test samples: SQL for the day offset of the n-th review of a
 * property, so a property of any size has the same mix. The offset is 0-359 for
 * a recent review (stage 1, inside 372 days) and 372-1,824 for an older one
 * (stages 2 and 3), roughly five years in all.
 */
function ageDaysSql(position: ReturnType<typeof sql>, recentShare: number) {
  const recentPerThousand = Math.round(recentShare * 1_000)
  return sql`CASE WHEN (${position} * 37) % 1000 < ${recentPerThousand}
    THEN (${position} * 53) % 360
    ELSE ${REVIEW_ANALYSIS_STAGE_AGE_DAYS.recent} +
         (${position} * 7919) % ${1_825 - REVIEW_ANALYSIS_STAGE_AGE_DAYS.recent}
  END`
}

/**
 * The provenance (digest and byte length) a review stored with the load text
 * must carry to be readable for analysis, per day offset. It depends on the
 * publication time to the millisecond, which is why the seed publishes every
 * review on a whole second and the digests are looked up by day.
 */
function provenanceByDay(anchorEpochMillis: number) {
  const days: number[] = []
  const digests: string[] = []
  const lengths: number[] = []
  for (let day = 0; day < 1_825; day += 1) {
    const provenance = computeAiReviewSourceProvenance({
      text: LOAD_REVIEW_TEXT,
      rating: LOAD_REVIEW_RATING,
      languageCode: LOAD_REVIEW_LANGUAGE,
      reviewedAtEpochMillis: anchorEpochMillis - day * DAY_MILLIS,
      reviewerDisplayName: null,
    })
    days.push(day)
    digests.push(provenance.digest)
    lengths.push(provenance.byteLength)
  }
  return { days, digests, lengths }
}

export type SeedReviewsInput = Readonly<{
  organizationId: string
  /** The properties to give `reviewsPerProperty` reviews each. */
  propertyIds: readonly string[]
  reviewsPerProperty: number
  /** Share (0-1) published inside the last twelve months. */
  recentShare: number
  /** The instant "now" is for publication times; a whole second. */
  anchorEpochMillis: number
  /**
   * `readable`: the stored digest matches the text, so the review can be
   * analysed. `placeholder`: a well-formed digest that matches nothing, enough
   * for a queue that is only handed out.
   */
  provenance: 'readable' | 'placeholder'
  /** Also queue one entry per review (state queued, ready now). */
  queue?: Readonly<{ origin: 'historical_onboarding' | 'backfill' }>
  /**
   * Number the reviews in their property's sequence (and move its head) without
   * queueing them: reviews a scenario will enqueue itself, one at a time.
   * Queued reviews are always numbered.
   */
  sequenced?: boolean
}>

/**
 * Reviews with their source content, one INSERT ... SELECT, and optionally the
 * backlog entry each would have (with its sequence number and the property's
 * head moved to match). Publication times follow `ageDaysSql`.
 * Returns the number of reviews written.
 */
export async function seedReviews(
  db: Database,
  input: SeedReviewsInput,
): Promise<number> {
  if (input.propertyIds.length === 0 || input.reviewsPerProperty < 1) return 0
  const lookup = provenanceByDay(input.anchorEpochMillis)
  const days = `{${lookup.days.join(',')}}`
  const digests = `{${lookup.digests.join(',')}}`
  const lengths = `{${lookup.lengths.join(',')}}`
  const properties = `{${input.propertyIds.join(',')}}`
  const placeholder = input.provenance === 'placeholder'
  const queued = input.queue
  const sequenced = queued !== undefined || input.sequenced === true
  const result = await db.execute<{ count: string }>(sql`
    WITH series AS (
      SELECT property_id, n
      FROM unnest(${properties}::uuid[]) AS property_id
      CROSS JOIN generate_series(1, ${input.reviewsPerProperty}::int) AS n
    ),
    aged AS (
      SELECT series.property_id, series.n, gen_random_uuid() AS review_id,
             gen_random_uuid() AS event_id,
             ${ageDaysSql(sql`series.n`, input.recentShare)} AS age_days
      FROM series
    ),
    inserted_reviews AS (
      INSERT INTO reviews (
        id, organization_id, property_id, platform, external_id, external_location_id,
        first_fetched_at, source_epoch, source_revision, analysis_sequence
      )
      SELECT review_id, ${input.organizationId}, property_id, 'google', review_id::text,
             'locations/ai-load', to_timestamp(${input.anchorEpochMillis}::bigint / 1000.0),
             0, 1, ${sequenced ? sql`n` : sql`0`}
      FROM aged
    ),
    inserted_contents AS (
      INSERT INTO review_source_contents (
        review_id, organization_id, property_id, platform, external_id, external_location_id,
        rating, text, language_code, reviewed_at, first_fetched_at, last_fetched_at,
        content_expires_at, source_epoch, source_revision, ai_source_byte_length,
        ai_source_digest
      )
      SELECT aged.review_id, ${input.organizationId}, aged.property_id, 'google',
             aged.review_id::text, 'locations/ai-load', ${LOAD_REVIEW_RATING},
             ${LOAD_REVIEW_TEXT}, ${LOAD_REVIEW_LANGUAGE},
             to_timestamp((${input.anchorEpochMillis}::bigint - aged.age_days * ${DAY_MILLIS}::bigint) / 1000.0),
             to_timestamp(${input.anchorEpochMillis}::bigint / 1000.0),
             to_timestamp(${input.anchorEpochMillis}::bigint / 1000.0),
             to_timestamp(${input.anchorEpochMillis}::bigint / 1000.0) + interval '60 days',
             0, 1,
             ${placeholder ? sql`24` : sql`provenance.byte_length`},
             ${placeholder ? sql`repeat('a', 64)` : sql`provenance.digest`}
      FROM aged
      ${
        placeholder
          ? sql``
          : sql`JOIN unnest(${days}::int[], ${digests}::text[], ${lengths}::int[])
              AS provenance(day, digest, byte_length) ON provenance.day = aged.age_days`
      }
    ),
    inserted_revisions AS (
      INSERT INTO material_review_revisions (
        review_id, revision, organization_id, property_id, source_epoch,
        normalization_version, rating, normalized_text
      )
      SELECT review_id, 1, ${input.organizationId}, property_id, 0,
             'legacy-unverified-v0', ${LOAD_REVIEW_RATING}, ${LOAD_REVIEW_TEXT}
      FROM aged
      WHERE ${!placeholder}
    ),
    inserted_backlog AS (
      INSERT INTO ai_review_analysis_backlog (
        event_envelope_id, organization_id, property_id, review_id, source_epoch,
        source_revision, analysis_sequence, origin, state, next_attempt_at, reviewed_at
      )
      SELECT event_id, ${input.organizationId}, property_id, review_id, 0, 1, n,
             ${queued?.origin ?? 'backfill'}, 'queued',
             to_timestamp(${input.anchorEpochMillis}::bigint / 1000.0) - interval '1 minute',
             to_timestamp((${input.anchorEpochMillis}::bigint - age_days * ${DAY_MILLIS}::bigint) / 1000.0)
      FROM aged
      WHERE ${queued !== undefined}
    )
    SELECT count(*)::text AS count FROM aged
  `)
  // Reviews that are queued or sequenced carry their place in the property's sequence,
  // and its head sits at the newest, as the writer of the reviews would have
  // left it. Reviews left for an enrollment to pin have no sequence yet: the
  // feed assigns it as it pins them.
  if (!sequenced) return Number(result.rows[0]?.count ?? 0)
  await db.execute(sql`
    INSERT INTO review_ai_analysis_heads (organization_id, property_id, source_epoch, head_sequence)
    SELECT ${input.organizationId}, property_id, 0, ${input.reviewsPerProperty}::bigint
    FROM unnest(${properties}::uuid[]) AS property_id
    ON CONFLICT ON CONSTRAINT review_ai_analysis_heads_pk
    DO UPDATE SET head_sequence = GREATEST(
      review_ai_analysis_heads.head_sequence, EXCLUDED.head_sequence
    )
  `)
  return Number(result.rows[0]?.count ?? 0)
}

/** Enable Review Analysis for each property: its replay head, then the consent that points at it. */
export async function enableReviewAnalysis(
  db: Database,
  scopes: readonly LoadScope[],
  options: Readonly<{ concurrency?: number }> = {},
): Promise<ReadonlyMap<string, string>> {
  const lineages = new Map<string, string>()
  const concurrency = options.concurrency ?? 10
  // The consent evidence points at its property's head, so the head comes first.
  await db.execute(sql`
    INSERT INTO review_ai_analysis_heads (organization_id, property_id, source_epoch, head_sequence)
    SELECT organization_id, id, 0, 0
    FROM properties
    WHERE id = ANY(${`{${scopes.map((scope) => scope.propertyId).join(',')}}`}::uuid[])
    ON CONFLICT DO NOTHING
  `)
  for (let offset = 0; offset < scopes.length; offset += concurrency) {
    await Promise.all(
      scopes.slice(offset, offset + concurrency).map(async (scope) => {
        const lineage = randomUUID()
        lineages.set(scope.propertyId, lineage)
        await seedEnabledReviewAnalysis(db, {
          organizationId: scope.organizationId,
          propertyId: scope.propertyId,
          authorizationLineageId: lineage,
          analysisStartSequence: 0,
        })
      }),
    )
  }
  return lineages
}

/**
 * The queued first-enablement enrollment each property gets when its owner
 * switches AI on: the intent the replay feed then pins page after page.
 */
export async function queueEnrollments(
  db: Database,
  scopes: readonly LoadScope[],
  lineages: ReadonlyMap<string, string>,
  options: Readonly<{ concurrency?: number }> = {},
): Promise<void> {
  const concurrency = options.concurrency ?? 10
  for (let offset = 0; offset < scopes.length; offset += concurrency) {
    await Promise.all(
      scopes.slice(offset, offset + concurrency).map(async (scope) => {
        const lineage = lineages.get(scope.propertyId)
        if (lineage === undefined)
          throw new Error('queueEnrollments: property not enabled')
        const triggerId = randomUUID()
        await db.execute(sql`
          INSERT INTO outbox_events (
            id, event_type, event_version, payload, organization_id, property_id,
            source_context, source_aggregate_id, created_at
          ) VALUES (
            ${triggerId}, 'identity.merchant_ai.changed', 1, '{"state":"enabled"}'::jsonb,
            ${scope.organizationId}, ${scope.propertyId}, 'identity', ${scope.propertyId}, now()
          )
        `)
        await createReviewAnalysisEnrollmentAdapter(
          db,
          randomUUID,
        ).applyAuthorizationLifecycle({
          eventEnvelopeId: triggerId,
          organizationId: organizationId(scope.organizationId),
          propertyId: propertyId(scope.propertyId),
          authorizationState: 'enabled',
          fence: {
            authorizationLineageId: lineage,
            authorizationStateVersion: 1,
            sourceEpoch: 0,
            reviewAnalysisEpoch: 1,
            analysisStartSequence: 0,
            replyDraftingEpoch: 1,
            propertyTrendsEpoch: 1,
          },
          correlationId: null,
          occurredAt: new Date(),
        })
      }),
    )
  }
}

/** Fresh planner statistics after a bulk load, so the run measures the plans production would use. */
export async function analyzeLoadTables(): Promise<void> {
  const pool = getPool()
  for (const table of [
    'properties',
    'reviews',
    'review_source_contents',
    'ai_review_analysis_backlog',
  ]) {
    await pool.query(`ANALYZE ${table}`)
  }
}

/** Every execution control open, as a live deployment has them. Call the result when done. */
export function openExecutionControls(db: Database) {
  return openAiExecutionControls(db, { actorUserId: 'ai-capacity-load-test' })
}
