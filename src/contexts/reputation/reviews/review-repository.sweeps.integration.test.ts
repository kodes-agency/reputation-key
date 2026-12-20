import { replyScopeEffects } from '#/contexts/reputation/public-api'
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { GOOGLE_PROVIDER_FIXTURES_V1 } from '#/shared/testing/google-provider-identifiers-v1'
import { sql } from 'drizzle-orm'
import { getDb, type Database } from '#/shared/db'
import {
  holdTransaction,
  type HeldTransaction,
} from '#/shared/db/testing/held-transaction'
import { ANALYSABLE_REVIEW_SQL } from '#/contexts/ai/replay/reopen-store.server'
import {
  MAX_AI_REVIEW_SOURCE_CANONICAL_BYTES_V1 as CANONICAL_LIMIT,
  MAX_AI_REVIEW_SOURCE_RAW_BYTES_V1 as RAW_LIMIT,
} from '#/shared/ai-review-source/ai-review-source-contract'
import { googleConnectionId, propertyId, reviewId } from '#/shared/domain/ids'
import { getEnv } from '#/shared/config/env'
import { seedGoogleConnection } from '#/shared/testing/google-connection-seed'
import type { Review } from '../domain/review-types'
import { createReviewRepository } from './review-repository.server'
import {
  ORG_A,
  ORG_B,
  PROP_A,
  buildTestReview as makeReview,
  seedOrgs,
  seedProperties,
  truncateReviews,
} from './review.test-fixtures'
import { testReviewRepository } from './review-stores.test-fixtures'

const { accountId: GBP_ACCOUNT_ID, locationId: GBP_LOCATION_ID } =
  GOOGLE_PROVIDER_FIXTURES_V1['google-location-primary'].expectedSegments

let pool: Pool

const SWEEP_PROP = propertyId('71c00000-0000-4000-8000-000000000003')
const SWEEP_CONNECTION = '71c00000-0000-4000-8000-0000000000c1'
const SWEEP_OTHER_CONNECTION = '71c00000-0000-4000-8000-0000000000c2'

type SweepPropertyOptions = Readonly<{
  lifecycleState?: string
  bindingState?: string
  connectionStatus?: string
  /** 'other' binds the Property to a different connection than the reviews'. */
  propertyConnection?: 'other'
  deleted?: boolean
}>

/**
 * (Re)creates the Property the refresh sweep's reviews sit on, bound to Google
 * and active unless the options take it out of the set a sync can run for.
 */
async function seedSweepProperty(options: SweepPropertyOptions) {
  await pool.query('DELETE FROM properties WHERE id = $1', [SWEEP_PROP])
  for (const [id, status] of [
    [SWEEP_CONNECTION, options.connectionStatus ?? 'active'],
    [SWEEP_OTHER_CONNECTION, 'active'],
  ] as const) {
    await seedGoogleConnection(pool, {
      id: id,
      organizationId: ORG_A,
      googleSubject: `subject-${id}`,
      tokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      status: status,
      onExistingId: 'refresh-status',
    })
  }
  const bindingState = options.bindingState ?? 'active'
  await pool.query(
    `INSERT INTO properties
       (id, organization_id, name, slug, timezone, google_connection_id,
        gbp_account_id, gbp_location_id, google_binding_state, lifecycle_state,
        deleted_at, created_at, updated_at)
     VALUES ($1, $2, 'Sweep Property', 'test-prop-sweep', 'UTC', $3, $4, $5, $6, $7,
             $8, NOW(), NOW())`,
    [
      SWEEP_PROP,
      ORG_A,
      options.propertyConnection === 'other' ? SWEEP_OTHER_CONNECTION : SWEEP_CONNECTION,
      GBP_ACCOUNT_ID,
      `${GBP_LOCATION_ID}-sweep`,
      bindingState,
      options.lifecycleState ?? 'active',
      options.deleted === true ? new Date() : null,
    ],
  )
}

beforeAll(async () => {
  const env = getEnv()
  pool = new Pool({ connectionString: env.DATABASE_URL, max: 5 })
  const client = await pool.connect()
  client.release()
})

afterAll(async () => {
  await pool.end()
})

beforeEach(async () => {
  await truncateReviews(pool)
  await seedOrgs(pool, [ORG_A, ORG_B])
  await seedProperties(pool)
})

describe.sequential('reviewRepository (integration)', () => {
  describe('readTrendPopulation', () => {
    it('returns the bounded current-revision population with local dates and separate star-only evidence', async () => {
      const repo = testReviewRepository(getDb())
      const future = new Date('2099-01-01T00:00:00Z')
      const fetchedAt = new Date('2026-08-20T00:00:00Z')
      await repo.upsert(
        makeReview({
          id: '1a000000-0000-0000-0000-0000000000a1',
          externalId: 'trend-text',
          text: 'Helpful staff',
          reviewedAt: new Date('2026-08-15T22:30:00Z'),
          firstFetchedAt: fetchedAt,
          lastFetchedAt: fetchedAt,
          contentExpiresAt: future,
          sourceRevision: 3,
          analysisSequence: 11,
        }),
      )
      await repo.upsert(
        makeReview({
          id: '1a000000-0000-0000-0000-0000000000a2',
          externalId: 'trend-star-only',
          text: '   ',
          reviewedAt: new Date('2026-08-16T10:00:00Z'),
          firstFetchedAt: fetchedAt,
          lastFetchedAt: fetchedAt,
          contentExpiresAt: future,
          sourceRevision: 4,
          analysisSequence: 12,
        }),
      )
      await repo.upsert(
        makeReview({
          id: '1a000000-0000-0000-0000-0000000000a4',
          externalId: 'trend-before-window',
          text: 'Earlier retained evidence',
          reviewedAt: new Date('2025-08-15T10:00:00Z'),
          firstFetchedAt: fetchedAt,
          lastFetchedAt: fetchedAt,
          contentExpiresAt: future,
          analysisSequence: 10,
        }),
      )
      await repo.upsert(
        makeReview({
          id: '1a000000-0000-0000-0000-0000000000a3',
          externalId: 'trend-other-epoch',
          text: 'Must not cross the source-epoch fence',
          reviewedAt: new Date('2026-08-16T11:00:00Z'),
          firstFetchedAt: fetchedAt,
          lastFetchedAt: fetchedAt,
          contentExpiresAt: future,
          sourceEpoch: 1,
          sourceRevision: 1,
          analysisSequence: 13,
        }),
      )

      await expect(
        repo.readTrendPopulation({
          organizationId: ORG_A,
          propertyId: PROP_A,
          sourceEpoch: 0,
          timezone: 'Europe/Sofia',
          calendarProfileVersion: 'property-calendar-v1',
          startLocalDate: '2026-08-16',
          endLocalDate: '2026-08-16',
          limit: 10,
          detectEvidenceBeforeStart: true,
        }),
      ).resolves.toEqual({
        status: 'complete',
        reviews: [
          {
            reviewId: reviewId('1a000000-0000-0000-0000-0000000000a1'),
            // The observation adapter owns material numbering. Caller-supplied
            // legacy counters cannot make the first material revision non-1.
            sourceRevision: 1,
            analysisSequence: 11,
            localDate: '2026-08-16',
            hasText: true,
            rating: 5,
            analysisSizeEligible: true,
          },
          {
            reviewId: reviewId('1a000000-0000-0000-0000-0000000000a2'),
            sourceRevision: 1,
            analysisSequence: 12,
            localDate: '2026-08-16',
            hasText: false,
            rating: 5,
            analysisSizeEligible: true,
          },
        ],
        hasEvidenceBeforeStart: true,
      })

      await expect(
        repo.readTrendPopulation({
          organizationId: ORG_A,
          propertyId: PROP_A,
          sourceEpoch: 0,
          timezone: 'Europe/Sofia',
          calendarProfileVersion: 'property-calendar-v1',
          startLocalDate: '2026-08-16',
          endLocalDate: '2026-08-16',
          limit: 2,
          detectEvidenceBeforeStart: false,
        }),
      ).resolves.toEqual({ status: 'limit_exceeded' })
    })
  })

  describe('readTrendPopulation size decision', () => {
    const FETCHED_AT = new Date('2026-08-20T00:00:00Z')
    const FUTURE = new Date('2099-01-01T00:00:00Z')
    const WINDOW = {
      organizationId: ORG_A,
      propertyId: PROP_A,
      sourceEpoch: 0,
      timezone: 'UTC',
      calendarProfileVersion: 'property-calendar-v1',
      startLocalDate: '2026-08-15',
      endLocalDate: '2026-08-15',
      limit: 10_001,
      detectEvidenceBeforeStart: false,
    } as const
    const MULTIBYTE_NAME = 'Ж'.repeat(100) // 200 UTF-8 bytes, 100 characters
    const BG = 'bg'

    type SizeCase = Readonly<{
      suffix: string
      label: string
      text: string | null
      storedLength: number
      reviewerName?: string | null
      languageCode?: string | null
      contentExpiresAt?: Date
      hasText: boolean
      eligible: boolean
    }>

    // The six boundaries of checks/size-coverage.json, then the raw limit on its
    // own, multibyte names, blanks and a star-only row. Raw bytes are the summed
    // octet lengths of text, language and reviewer name.
    const CASES: readonly SizeCase[] = [
      {
        suffix: 'c1',
        label: 'canonical limit minus one',
        text: 'a'.repeat(100),
        storedLength: CANONICAL_LIMIT - 1,
        hasText: true,
        eligible: true,
      },
      {
        suffix: 'c2',
        label: 'canonical limit',
        text: 'a'.repeat(100),
        storedLength: CANONICAL_LIMIT,
        hasText: true,
        eligible: true,
      },
      {
        suffix: 'c3',
        label: 'canonical limit plus one',
        text: 'a'.repeat(100),
        storedLength: CANONICAL_LIMIT + 1,
        hasText: true,
        eligible: false,
      },
      {
        suffix: 'a1',
        label: 'raw limit minus one',
        text: 'a'.repeat(RAW_LIMIT - 1),
        storedLength: 23,
        hasText: true,
        eligible: true,
      },
      {
        suffix: 'a2',
        label: 'raw limit',
        text: 'a'.repeat(RAW_LIMIT),
        storedLength: 23,
        hasText: true,
        eligible: true,
      },
      {
        suffix: 'a3',
        label: 'raw limit plus one, stored with the refusal marker',
        text: 'a'.repeat(RAW_LIMIT + 1),
        storedLength: CANONICAL_LIMIT + 1,
        hasText: true,
        eligible: false,
      },
      {
        suffix: 'a4',
        label: 'raw limit plus one under a small stored length',
        text: 'a'.repeat(RAW_LIMIT + 1),
        storedLength: 23,
        hasText: true,
        eligible: false,
      },
      {
        suffix: 'd1',
        label: 'multibyte name and language at the raw limit',
        text: 'a'.repeat(RAW_LIMIT - 202),
        reviewerName: MULTIBYTE_NAME,
        languageCode: BG,
        storedLength: 23,
        hasText: true,
        eligible: true,
      },
      {
        suffix: 'd2',
        label: 'multibyte name one byte over the raw limit',
        text: 'a'.repeat(RAW_LIMIT - 201),
        reviewerName: MULTIBYTE_NAME,
        languageCode: BG,
        storedLength: 23,
        hasText: true,
        eligible: false,
      },
      {
        suffix: 'b1',
        label: 'blank comment',
        text: '   ',
        storedLength: 1,
        hasText: false,
        eligible: true,
      },
      {
        suffix: 'f1',
        label: 'star-only rating',
        text: null,
        storedLength: 1,
        hasText: false,
        eligible: true,
      },
      {
        suffix: 'f2',
        label: 'star-only rating stored over the canonical limit',
        text: null,
        reviewerName: MULTIBYTE_NAME,
        storedLength: CANONICAL_LIMIT + 1,
        hasText: false,
        eligible: false,
      },
    ]
    const EXPIRED: SizeCase = {
      suffix: 'e1',
      label: 'expired comment',
      text: 'Expired words',
      storedLength: 1,
      contentExpiresAt: new Date('2000-01-01T00:00:00Z'),
      hasText: true,
      eligible: true,
    }

    /** Suffixes are two hex digits, so every id is a valid UUID. */
    const idOf = (suffix: string) => `1a000000-0000-0000-0000-0000000005${suffix}`

    async function seed(cases: readonly SizeCase[]) {
      const repo = testReviewRepository(getDb())
      for (const [index, sizeCase] of cases.entries()) {
        await repo.upsert(
          makeReview({
            id: idOf(sizeCase.suffix),
            externalId: `size-${sizeCase.suffix}`,
            text: sizeCase.text,
            reviewerName: sizeCase.reviewerName ?? null,
            languageCode: sizeCase.languageCode ?? null,
            aiSourceByteLength: sizeCase.storedLength,
            reviewedAt: new Date(Date.UTC(2026, 7, 15, 1, index)),
            firstFetchedAt: FETCHED_AT,
            lastFetchedAt: FETCHED_AT,
            contentExpiresAt: sizeCase.contentExpiresAt ?? FUTURE,
            analysisSequence: 40 + index,
          }),
        )
      }
      return repo
    }

    it('answers each boundary inclusively, apart from whether the row has words', async () => {
      const repo = await seed([...CASES, EXPIRED])

      const result = await repo.readTrendPopulation(WINDOW)

      expect(result.status).toBe('complete')
      const reviews = result.status === 'complete' ? result.reviews : []
      expect(reviews.map((row) => row.reviewId)).toEqual(
        CASES.map((sizeCase) => idOf(sizeCase.suffix)),
      )
      for (const sizeCase of CASES) {
        const row = reviews.find((review) => review.reviewId === idOf(sizeCase.suffix))
        expect({
          label: sizeCase.label,
          hasText: row?.hasText,
          eligible: row?.analysisSizeEligible,
        }).toEqual({
          label: sizeCase.label,
          hasText: sizeCase.hasText,
          eligible: sizeCase.eligible,
        })
      }
      // No length, words or name leave the read.
      for (const row of reviews) {
        expect(Object.keys(row).sort()).toEqual([
          'analysisSequence',
          'analysisSizeEligible',
          'hasText',
          'localDate',
          'rating',
          'reviewId',
          'sourceRevision',
        ])
      }
    })

    it('agrees with ANALYSABLE_REVIEW_SQL at every boundary of a stored comment', async () => {
      const repo = await seed([...CASES, EXPIRED])
      const result = await repo.readTrendPopulation(WINDOW)
      const analysable = await getDb().execute(sql`
        SELECT review.id::text AS id, ${ANALYSABLE_REVIEW_SQL} AS analysable
        FROM reviews AS review
        WHERE review.organization_id = ${ORG_A}
      `)
      const byId = new Map(
        (analysable.rows as Array<{ id: string; analysable: boolean }>).map((row) => [
          row.id,
          row.analysable,
        ]),
      )

      // ANALYSABLE also needs stored words and an unexpired clock; the population
      // read already applies the clock, so a stored comment must agree exactly.
      expect(byId.get(idOf(EXPIRED.suffix))).toBe(false)
      const rows = result.status === 'complete' ? result.reviews : []
      const stored = CASES.filter((sizeCase) => sizeCase.text !== null)
      expect(stored.length).toBeGreaterThanOrEqual(10)
      for (const sizeCase of stored) {
        const row = rows.find((review) => review.reviewId === idOf(sizeCase.suffix))
        expect({ label: sizeCase.label, flag: row?.analysisSizeEligible }).toEqual({
          label: sizeCase.label,
          flag: byId.get(idOf(sizeCase.suffix)),
        })
      }
    })

    async function seedBulk(
      client: HeldTransaction['client'],
      count: number,
      offset: number,
    ) {
      // One statement per table, so the sentinel test seeds 10,001 rows in seconds.
      await client.query(
        `INSERT INTO reviews
           (id, organization_id, property_id, platform, external_id, external_location_id,
            source_epoch, source_revision, analysis_sequence)
         SELECT
           ('1b000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
           $1, $2::uuid, 'google', 'bulk-' || n, 'locations/bulk',
           0, 1, n
         FROM generate_series($3::int, $3::int + $4::int - 1) AS n`,
        [ORG_A, PROP_A, offset, count],
      )
      // Autovacuum cannot see the uncommitted bulk fixture. Give the foreign
      // key checks and the bounded read the cardinalities of this import.
      if (count > 1) await client.query('ANALYZE reviews')
      await client.query(
        `INSERT INTO review_source_contents
           (review_id, organization_id, property_id, platform, external_id,
            external_location_id, rating, text, reviewed_at, last_fetched_at,
            content_expires_at, source_epoch, source_revision, ai_source_byte_length,
            ai_source_digest)
         SELECT
           ('1b000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
           $1, $2::uuid, 'google', 'bulk-' || n, 'locations/bulk',
           1 + n % 5, 'Bulk comment', '2026-08-15T12:00:00Z'::timestamptz + n * interval '1 second',
           now(), '2099-01-01T00:00:00Z', 0, 1, 1, repeat('0', 64)
         FROM generate_series($3::int, $3::int + $4::int - 1) AS n`,
        [ORG_A, PROP_A, offset, count],
      )
      if (count > 1) await client.query('ANALYZE review_source_contents')
    }

    /**
     * The window's live rows in the read's own order, with ANALYSABLE_REVIEW_SQL,
     * computed independently of the repository in the same transaction.
     */
    async function independentWindow(db: Database) {
      const result = await db.execute(sql`
        SELECT review.id::text AS id, ${ANALYSABLE_REVIEW_SQL} AS analysable
        FROM reviews AS review
        INNER JOIN review_source_contents AS source
          ON source.organization_id = review.organization_id
         AND source.property_id = review.property_id
         AND source.review_id = review.id
        WHERE review.organization_id = ${ORG_A}
          AND review.property_id = ${PROP_A}::uuid
          AND review.source_content_state = 'active'
          AND review.source_epoch = 0
          AND source.source_epoch = 0
          AND source.source_revision = review.source_revision
          AND source.content_expires_at > transaction_timestamp()
          AND (source.reviewed_at AT TIME ZONE 'UTC')::date = ${WINDOW.startLocalDate}::date
        ORDER BY source.reviewed_at, review.id
      `)
      return result.rows as Array<{ id: string; analysable: boolean }>
    }

    it('keeps the 10,001st row as the overflow sentinel with the flag on every row', async () => {
      // Seeded and read inside one transaction that always rolls back: 10,001
      // committed rows would make every later per-row cleanup crawl.
      const held = await holdTransaction()
      try {
        const repo = testReviewRepository(held.db)
        await seedBulk(held.client, 10_000, 1)

        const full = await repo.readTrendPopulation(WINDOW)
        expect(full.status).toBe('complete')
        const reviews = full.status === 'complete' ? full.reviews : []
        expect(reviews).toHaveLength(10_000)
        expect(reviews.every((row) => row.analysisSizeEligible === true)).toBe(true)
        expect(reviews[0]?.analysisSequence).toBe(1)
        expect(reviews.at(-1)?.analysisSequence).toBe(10_000)
        // Same rows, same order and the same size answer as the independent SQL.
        const expected = await independentWindow(held.db)
        expect(reviews.map((row) => row.reviewId)).toEqual(expected.map((row) => row.id))
        expect(reviews.map((row) => row.analysisSizeEligible)).toEqual(
          expected.map((row) => row.analysable),
        )

        await seedBulk(held.client, 1, 10_001)
        await expect(repo.readTrendPopulation(WINDOW)).resolves.toEqual({
          status: 'limit_exceeded',
        })
      } finally {
        await held.rollBack()
      }
    })
  })

  describe('readTrendPopulation under a parallel plan', () => {
    // Session settings that make the planner choose a parallel plan wherever the
    // functions in the read allow one. The read calls the Property local-date
    // function, whose EXCEPTION clause starts a subtransaction: labelled
    // PARALLEL SAFE it failed on PostgreSQL 16 with "cannot start subtransactions
    // during a parallel operation", and the read answered `policy_unavailable`
    // for every Property whose `reviews` table was big enough for the planner.
    const FORCE_PARALLEL_PLAN = [
      '-c max_parallel_workers_per_gather=2',
      '-c parallel_setup_cost=0',
      '-c parallel_tuple_cost=0',
      '-c min_parallel_table_scan_size=0',
      '-c min_parallel_index_scan_size=0',
    ].join(' ')

    let parallelPool: Pool

    beforeAll(() => {
      parallelPool = new Pool({
        connectionString: getEnv().DATABASE_URL,
        max: 2,
        options: FORCE_PARALLEL_PLAN,
      })
    })

    afterAll(async () => {
      await parallelPool.end()
    })

    it('answers complete, as it does when the plan stays serial, and logs nothing', async () => {
      const seeding = testReviewRepository(getDb())
      const fetchedAt = new Date('2026-08-20T00:00:00Z')
      const future = new Date('2099-01-01T00:00:00Z')
      // The first is before the window, so the evidence boundary has something to find.
      for (const [index, reviewedAt] of [
        '2026-08-10T09:00:00Z',
        '2026-08-14T22:30:00Z',
        '2026-08-15T09:00:00Z',
        '2026-08-16T10:00:00Z',
      ].entries()) {
        await seeding.upsert(
          makeReview({
            id: `1a000000-0000-0000-0000-0000000000b${index}`,
            externalId: `trend-parallel-${index}`,
            text: 'Helpful staff',
            reviewedAt: new Date(reviewedAt),
            firstFetchedAt: fetchedAt,
            lastFetchedAt: fetchedAt,
            contentExpiresAt: future,
            analysisSequence: 20 + index,
          }),
        )
      }
      const warn = vi.fn()
      const repo = createReviewRepository(
        drizzle(parallelPool) as Database,
        () => new Date(),
        { warn },
        replyScopeEffects,
      )

      const result = await repo.readTrendPopulation({
        organizationId: ORG_A,
        propertyId: PROP_A,
        sourceEpoch: 0,
        timezone: 'Europe/Sofia',
        calendarProfileVersion: 'property-calendar-v1',
        startLocalDate: '2026-08-15',
        endLocalDate: '2026-08-16',
        limit: 10,
        detectEvidenceBeforeStart: true,
      })

      expect(
        (await parallelPool.query('SHOW max_parallel_workers_per_gather')).rows,
      ).toEqual([{ max_parallel_workers_per_gather: '2' }])
      expect(result).toMatchObject({
        status: 'complete',
        hasEvidenceBeforeStart: true,
      })
      expect(
        result.status === 'complete' ? result.reviews.map((r) => r.localDate) : [],
      ).toEqual(['2026-08-15', '2026-08-15', '2026-08-16'])
      expect(
        result.status === 'complete'
          ? result.reviews.map((r) => r.analysisSizeEligible)
          : [],
      ).toEqual([true, true, true])
      // The same rows, flags and order as the serial plan.
      await expect(
        seeding.readTrendPopulation({
          organizationId: ORG_A,
          propertyId: PROP_A,
          sourceEpoch: 0,
          timezone: 'Europe/Sofia',
          calendarProfileVersion: 'property-calendar-v1',
          startLocalDate: '2026-08-15',
          endLocalDate: '2026-08-16',
          limit: 10,
          detectEvidenceBeforeStart: true,
        }),
      ).resolves.toEqual(result)
      expect(warn).not.toHaveBeenCalled()
    })
  })

  describe('findExpiringBatchAcrossTenants keyset batches (BQC-1.5)', () => {
    // This repository operation is deliberately cross-tenant, so an
    // organization-scoped cleanup cannot isolate it from rows owned by other
    // integration suites. Keep this synthetic walk in a reserved historical
    // window: unrelated fixtures use contemporary dates and therefore cannot
    // satisfy the upper-bound predicate.
    const NOW = new Date('1900-06-01T12:00:00Z')

    // The sweep only offers reviews a sync can still be authorized for, so the
    // walk's reviews sit on an active Property bound to an active connection.
    beforeEach(async () => {
      await seedSweepProperty({})
    })

    async function seedExpiring(
      repo: ReturnType<typeof createReviewRepository>,
      idSuffix: string,
      expiresAt: Date,
    ) {
      await repo.upsert(
        makeReview({
          id: `1a000000-0000-0000-0000-0000000000${idSuffix}`,
          externalId: `ext-${idSuffix}`,
          propertyId: SWEEP_PROP,
          googleConnectionId: googleConnectionId(SWEEP_CONNECTION),
          contentExpiresAt: expiresAt,
        } as Partial<Omit<Review, 'id'>>),
      )
    }

    it('walks all expiring rows in order with no duplicates or skips', async () => {
      const db = getDb()
      const repo = testReviewRepository(db)
      const threshold = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000)
      const base = NOW.getTime()
      for (let i = 0; i < 5; i++) {
        await seedExpiring(repo, `b${i}`, new Date(base + (i + 1) * 60 * 1000))
      }

      const seen: string[] = []
      let cursor: { contentExpiresAt: Date; id: string } | null = null
      for (let batch = 0; batch < 10; batch++) {
        const rows = await repo.findExpiringBatchAcrossTenants(threshold, cursor, 2)
        if (rows.length === 0) break
        for (const r of rows) seen.push(r.externalId)
        const last = rows[rows.length - 1]
        cursor = {
          contentExpiresAt: last.contentExpiresAt as Date,
          id: last.id as string,
        }
      }

      expect(seen).toHaveLength(5)
      expect(new Set(seen).size).toBe(5)
      expect(seen).toEqual(['ext-b0', 'ext-b1', 'ext-b2', 'ext-b3', 'ext-b4'])
    })

    it('does not re-scan rows inserted behind the cursor mid-walk', async () => {
      const db = getDb()
      const repo = testReviewRepository(db)
      const threshold = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000)
      await seedExpiring(repo, 'c1', new Date(NOW.getTime() + 3 * 60 * 1000))
      await seedExpiring(repo, 'c2', new Date(NOW.getTime() + 4 * 60 * 1000))

      const first = await repo.findExpiringBatchAcrossTenants(threshold, null, 1)
      expect(first).toHaveLength(1)
      const cursor = {
        contentExpiresAt: first[0].contentExpiresAt as Date,
        id: first[0].id as string,
      }

      // Insert a row that sorts BEFORE the cursor — next run will catch it;
      // this run must not reprocess or loop.
      await seedExpiring(repo, 'c0', new Date(NOW.getTime() + 1 * 60 * 1000))

      const rest: string[] = []
      let c: typeof cursor | null = cursor
      for (let batch = 0; batch < 5; batch++) {
        const rows = await repo.findExpiringBatchAcrossTenants(threshold, c, 1)
        if (rows.length === 0) break
        rest.push(rows[0].externalId)
        c = {
          contentExpiresAt: rows[0].contentExpiresAt as Date,
          id: rows[0].id as string,
        }
      }
      expect(rest).toEqual(['ext-c2'])
    })

    it('offers the review of a Property a sync can still run for', async () => {
      const repo = testReviewRepository(getDb())
      const threshold = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000)
      await seedExpiring(repo, 'd0', new Date(NOW.getTime() + 60 * 1000))

      const rows = await repo.findExpiringBatchAcrossTenants(threshold, null, 10)

      expect(rows.map((row) => row.externalId)).toEqual(['ext-d0'])
    })

    // A sync for these can never succeed: the authorizer refuses a Property that
    // is not active and bound, or whose connection is not usable, so the sweep
    // would queue three failing attempts and a dead-letter entry every hour
    // between day 25 and day 30 (S14-02).
    it.each([
      ['archived', { lifecycleState: 'archived' }],
      ['suspended', { lifecycleState: 'suspended' }],
      ['soft-deleted', { deleted: true }],
      ['disconnected from Google', { bindingState: 'disconnected' }],
      ['bound to another connection than the review', { propertyConnection: 'other' }],
      [
        'on a connection that needs reauthorisation',
        { connectionStatus: 'reauth_required' },
      ],
    ] satisfies ReadonlyArray<readonly [string, SweepPropertyOptions]>)(
      'leaves out the reviews of a Property that is %s',
      async (_label, options) => {
        const repo = testReviewRepository(getDb())
        const threshold = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000)
        await seedSweepProperty(options)
        await seedExpiring(repo, 'd1', new Date(NOW.getTime() + 60 * 1000))

        const rows = await repo.findExpiringBatchAcrossTenants(threshold, null, 10)

        expect(rows.map((row) => row.externalId)).toEqual([])
      },
    )
  })
})
