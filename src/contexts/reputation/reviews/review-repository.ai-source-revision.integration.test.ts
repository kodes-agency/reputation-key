import { replyScopeEffects } from '#/contexts/reputation/public-api'
// Review context — what readForAi serves for a row, by the source text rules
// of `AI_SOURCE_TEXT_REVISION`. Real PostgreSQL.

import { Pool } from 'pg'
import { PgDialect } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { getDb, type Database } from '#/shared/db'
import { organizationId, propertyId, reviewId, type ReviewId } from '#/shared/domain/ids'
import {
  MAX_AI_REVIEW_SOURCE_CANONICAL_BYTES_V1,
  MAX_AI_REVIEW_SOURCE_RAW_BYTES_V1,
} from '#/shared/ai-review-source/ai-review-source-contract'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import {
  computeAiReviewSourceProvenance,
  storedAiReviewSourceProvenance,
} from './ai-review-source.server'
import {
  MAX_CURRENT_SOURCE_MEMBER_CANDIDATES,
  type AiReviewSourceRequest,
  type CurrentSourceMemberCandidate,
  type CurrentSourceMembersRequest,
} from './ai-review-source.port.server'
import { currentSourceMembersSql } from './current-source-members.server'
import { createEligibleReads } from './eligible-reads.server'
import type { ReviewRepository } from './review-repository.port.server'
import type { Review } from '../domain/review-types'
import { createReviewRepository } from './review-repository.server'

const ORG = organizationId('org-ai-source-rev-aaaa-1111111111111111')
const PROPERTY = propertyId('72a00000-0000-4000-8000-000000000001')
const REVIEW = reviewId('72a00000-0000-4000-8000-0000000000a1')
const REVIEWED_AT = new Date('2026-09-20T12:00:00Z')
const TEXT = 'Room was clean.\nStaff were kind.\n\nBreakfast could be better.'
const READ: AiReviewSourceRequest = {
  organizationId: ORG,
  propertyId: PROPERTY,
  reviewId: REVIEW,
  expected: { kind: 'analysis', sourceEpoch: 0, sourceRevision: 1, analysisSequence: 1 },
}

let pool: Pool

beforeAll(async () => {
  pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 3 })
})

afterAll(async () => {
  await pool.end()
})

beforeEach(async () => {
  await pool.query('DELETE FROM reviews WHERE organization_id = $1', [ORG])
  const slug = `t-${ORG.replace(/-/g, '').slice(-12)}`
  const stale = await pool.query<{ id: string }>(
    'SELECT id FROM organization WHERE slug = $1 AND id <> $2',
    [slug, ORG],
  )
  await deleteTestOrganizations(
    pool,
    stale.rows.map(({ id }) => id),
  )
  await pool.query(
    `INSERT INTO organization (id, name, slug, "createdAt") VALUES ($1, $2, $3, NOW())
     ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name`,
    [ORG, 'AI source revision org', slug],
  )
  await pool.query(
    `INSERT INTO properties (id, organization_id, name, slug, timezone, created_at, updated_at)
     VALUES ($1, $2, 'AI source revision property', 'ai-source-revision', 'UTC', NOW(), NOW())
     ON CONFLICT (id) DO NOTHING`,
    [PROPERTY, ORG],
  )
})

function storedUnderCurrentRules() {
  const provenance = computeAiReviewSourceProvenance({
    text: TEXT,
    rating: 4,
    languageCode: 'en',
    reviewedAtEpochMillis: REVIEWED_AT.getTime(),
    reviewerDisplayName: null,
  })
  return { aiSourceByteLength: provenance.byteLength, aiSourceDigest: provenance.digest }
}

async function store(
  provenance: Pick<Review, 'aiSourceByteLength' | 'aiSourceDigest'>,
  text: string = TEXT,
) {
  const now = new Date()
  const repo = createReviewRepository(getDb(), () => now, undefined, replyScopeEffects)
  await repo.upsert({
    id: REVIEW,
    organizationId: ORG,
    propertyId: PROPERTY,
    platform: 'google',
    externalId: 'ext-ai-source-revision',
    externalLocationId: 'locations/ai-source-revision',
    googleConnectionId: null,
    reviewerName: null,
    reviewerProfilePhotoUrl: null,
    googleReviewUrl: null,
    rating: 4,
    text,
    translatedText: null,
    languageCode: 'en',
    reviewedAt: REVIEWED_AT,
    sentimentLabel: null,
    sentimentScore: null,
    sourceCreatedAt: REVIEWED_AT,
    sourceUpdatedAt: null,
    firstFetchedAt: now,
    lastFetchedAt: now,
    contentExpiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    contentHash: 'a'.repeat(64),
    sourceSeenGeneration: null,
    sourceEpoch: 0,
    sourceRevision: 1,
    analysisSequence: 1,
    ...provenance,
  })
  return repo
}

describe.sequential('reviewRepository.readForAi under the source text revisions', () => {
  it('serves a row stored under the current rules with its line breaks as spaces', async () => {
    const repo = await store(storedUnderCurrentRules())
    const result = await repo.readForAi(READ)
    expect(result).toMatchObject({
      status: 'available',
      observation: {
        text: 'Room was clean. Staff were kind. Breakfast could be better.',
      },
    })
  })

  it('refuses a row whose stored digest the current rules do not compute', async () => {
    const repo = await store({
      ...storedUnderCurrentRules(),
      aiSourceDigest: 'f'.repeat(64),
    })
    await expect(repo.readForAi(READ)).resolves.toEqual({ status: 'policy_unavailable' })
  })

  it('answers policy_unavailable for a row whose own source the canonicalizer refuses', async () => {
    // 497 x U+FDFA is 1,491 bytes raw and 16,401 once NFKC has expanded it. The
    // row claims a length under the cap, so only recomputing it shows the
    // refusal; the refusal belongs to the row, so it is an answer, not a throw.
    const repo = await store(
      { aiSourceByteLength: 100, aiSourceDigest: 'f'.repeat(64) },
      '\uFDFA'.repeat(497),
    )

    await expect(repo.readForAi(READ)).resolves.toEqual({ status: 'policy_unavailable' })
  })

  it('denies a review the writer stored marked over the canonical limit, without recomputing it', async () => {
    const text = '\uFDFA'.repeat(497)
    const marked = storedAiReviewSourceProvenance({
      text,
      rating: 4,
      languageCode: 'en',
      reviewedAtEpochMillis: REVIEWED_AT.getTime(),
      reviewerDisplayName: null,
    })
    const repo = await store(
      { aiSourceByteLength: marked.byteLength, aiSourceDigest: marked.digest },
      text,
    )

    await expect(repo.readForAi(READ)).resolves.toEqual({ status: 'source_too_large' })
    await expect(repo.assertCurrentForAi(READ)).resolves.toEqual({
      status: 'source_too_large',
    })
  })
})

describe.sequential('reviewRepository.readCurrentSourceMembers', () => {
  const OTHER_PROPERTY = propertyId('72a00000-0000-4000-8000-000000000002')
  const EXPIRED_AT = new Date('2000-01-01T00:00:00Z')
  const FUTURE = new Date('2099-01-01T00:00:00Z')
  const memberId = (index: number) =>
    reviewId(`72a00000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`)

  type Seed = Readonly<{
    id: ReviewId
    property?: string
    sourceEpoch?: number
    sourceRevision?: number
    analysisSequence?: number
    rating?: number
    reviewedAt?: Date
    contentExpiresAt?: Date
    storedLength?: number
    text?: string | null
  }>

  /** Writes the Review and its content row directly, so every version is exact. */
  async function seedSource(seed: Seed) {
    const identity = [
      seed.id,
      ORG,
      seed.property ?? PROPERTY,
      `members-${seed.id}`,
      seed.sourceEpoch ?? 0,
      seed.sourceRevision ?? 1,
    ]
    await pool.query(
      `INSERT INTO reviews
         (id, organization_id, property_id, platform, external_id, external_location_id,
          source_epoch, source_revision, analysis_sequence)
       VALUES ($1, $2, $3, 'google', $4, 'locations/members', $5, $6, $7)`,
      [...identity, seed.analysisSequence ?? 1],
    )
    await pool.query(
      `INSERT INTO review_source_contents
         (review_id, organization_id, property_id, platform, external_id,
          external_location_id, source_epoch, source_revision, rating, text, reviewed_at,
          last_fetched_at, content_expires_at, ai_source_byte_length, ai_source_digest)
       VALUES ($1, $2, $3, 'google', $4, 'locations/members', $5, $6, $7, $8, $9,
               now(), $10, $11, $12)`,
      [
        ...identity,
        seed.rating ?? 4,
        seed.text === undefined ? 'A comment' : seed.text,
        seed.reviewedAt ?? REVIEWED_AT,
        seed.contentExpiresAt ?? FUTURE,
        seed.storedLength ?? 9,
        'f'.repeat(64),
      ],
    )
  }

  function candidate(
    id: ReviewId,
    overrides: Partial<CurrentSourceMemberCandidate> = {},
  ): CurrentSourceMemberCandidate {
    return {
      reviewId: id,
      sourceRevision: 1,
      analysisSequence: 1,
      localDate: '2026-09-20',
      rating: 4,
      ...overrides,
    }
  }

  function request(
    candidates: readonly CurrentSourceMemberCandidate[],
    overrides: Partial<CurrentSourceMembersRequest> = {},
  ): CurrentSourceMembersRequest {
    return {
      organizationId: ORG,
      propertyId: PROPERTY,
      sourceEpoch: 0,
      timezone: 'UTC',
      candidates,
      ...overrides,
    }
  }

  const repository = () =>
    createReviewRepository(getDb(), () => new Date(), undefined, replyScopeEffects)

  const checked = (...ids: ReviewId[]) => ({ status: 'checked', members: new Set(ids) })

  beforeEach(async () => {
    await pool.query(
      `INSERT INTO properties (id, organization_id, name, slug, timezone, created_at, updated_at)
       VALUES ($1, $2, 'AI source revision other property', 'ai-source-revision-other', 'UTC', NOW(), NOW())
       ON CONFLICT (id) DO NOTHING`,
      [OTHER_PROPERTY, ORG],
    )
    // Properties outlive the Review cleanup; start every case on epoch 0.
    await pool.query('UPDATE properties SET source_epoch = 0 WHERE id IN ($1, $2)', [
      PROPERTY,
      OTHER_PROPERTY,
    ])
  })

  it('confirms an unchanged current source and nothing it was not asked about', async () => {
    await seedSource({ id: memberId(1) })
    await seedSource({ id: memberId(2) })

    await expect(
      repository().readCurrentSourceMembers(request([candidate(memberId(1))])),
    ).resolves.toEqual(checked(memberId(1)))
  })

  it('drops a source whose content clock has passed at the time of the check', async () => {
    await seedSource({ id: memberId(1), contentExpiresAt: EXPIRED_AT })
    await seedSource({ id: memberId(2) })
    await pool.query(
      `UPDATE review_source_contents SET content_expires_at = now() - interval '1 second'
       WHERE review_id = $1`,
      [memberId(2)],
    )

    await expect(
      repository().readCurrentSourceMembers(
        request([candidate(memberId(1)), candidate(memberId(2))]),
      ),
    ).resolves.toEqual(checked())
  })

  it('follows a genuine edit: the old revision is gone, the new one is current', async () => {
    await seedSource({ id: memberId(1) })
    await pool.query(
      `UPDATE reviews SET source_revision = 2, analysis_sequence = 2 WHERE id = $1`,
      [memberId(1)],
    )
    await pool.query(
      `UPDATE review_source_contents SET source_revision = 2, text = 'Edited' WHERE review_id = $1`,
      [memberId(1)],
    )
    const repo = repository()

    await expect(
      repo.readCurrentSourceMembers(request([candidate(memberId(1))])),
    ).resolves.toEqual(checked())
    await expect(
      repo.readCurrentSourceMembers(
        request([candidate(memberId(1), { sourceRevision: 2, analysisSequence: 2 })]),
      ),
    ).resolves.toEqual(checked(memberId(1)))
  })

  it('requires the same revision on the Review and its active source', async () => {
    await seedSource({ id: memberId(1) })
    await pool.query(`UPDATE reviews SET source_revision = 2 WHERE id = $1`, [
      memberId(1),
    ])
    const repo = repository()

    for (const sourceRevision of [1, 2]) {
      await expect(
        repo.readCurrentSourceMembers(
          request([candidate(memberId(1), { sourceRevision })]),
        ),
      ).resolves.toEqual(checked())
    }
  })

  it('drops an unchanged revision once a new analysis sequence replaces it', async () => {
    await seedSource({ id: memberId(1) })
    await pool.query(`UPDATE reviews SET analysis_sequence = 2 WHERE id = $1`, [
      memberId(1),
    ])
    const repo = repository()

    await expect(
      repo.readCurrentSourceMembers(request([candidate(memberId(1))])),
    ).resolves.toEqual(checked())
    await expect(
      repo.readCurrentSourceMembers(
        request([candidate(memberId(1), { analysisSequence: 2 })]),
      ),
    ).resolves.toEqual(checked(memberId(1)))
  })

  it('matches the Property-local day on both sides of a timezone midnight', async () => {
    // 21:00Z is midnight in Sofia (UTC+3 in September).
    await seedSource({
      id: memberId(1),
      reviewedAt: new Date('2026-09-20T20:59:59.999Z'),
    })
    await seedSource({
      id: memberId(2),
      reviewedAt: new Date('2026-09-20T21:00:00.000Z'),
    })
    const repo = repository()
    const both = (localDate: string) => [
      candidate(memberId(1), { localDate }),
      candidate(memberId(2), { localDate }),
    ]

    await expect(
      repo.readCurrentSourceMembers(
        request(both('2026-09-20'), { timezone: 'Europe/Sofia' }),
      ),
    ).resolves.toEqual(checked(memberId(1)))
    await expect(
      repo.readCurrentSourceMembers(
        request(both('2026-09-21'), { timezone: 'Europe/Sofia' }),
      ),
    ).resolves.toEqual(checked(memberId(2)))
    await expect(
      repo.readCurrentSourceMembers(request(both('2026-09-20'), { timezone: 'UTC' })),
    ).resolves.toEqual(checked(memberId(1), memberId(2)))
  })

  it('answers nothing outside the asked Organization, Property, epoch, rating or live state', async () => {
    await seedSource({ id: memberId(1) })
    await seedSource({ id: memberId(2), property: OTHER_PROPERTY })
    await seedSource({ id: memberId(3), sourceEpoch: 1 })
    await seedSource({ id: memberId(4) })
    await pool.query(
      `UPDATE reviews SET source_content_state = 'source_expired',
         source_content_erased_at = now(), external_id = NULL,
         external_location_id = NULL, google_connection_id = NULL
       WHERE id = $1`,
      [memberId(4)],
    )
    const repo = repository()
    const all = [1, 2, 3, 4].map((index) => candidate(memberId(index)))

    await expect(repo.readCurrentSourceMembers(request(all))).resolves.toEqual(
      checked(memberId(1)),
    )
    await expect(
      repo.readCurrentSourceMembers(
        request(all, { organizationId: organizationId('org-ai-source-rev-other') }),
      ),
    ).resolves.toEqual(checked())
    await expect(
      repo.readCurrentSourceMembers(request(all, { propertyId: OTHER_PROPERTY })),
    ).resolves.toEqual(checked(memberId(2)))
    // Review 3 is on epoch 1, but the Property is still on epoch 0: a reader
    // asking for an epoch the Property is not on proves nothing.
    await expect(
      repo.readCurrentSourceMembers(request(all, { sourceEpoch: 1 })),
    ).resolves.toEqual(checked())
    await expect(
      repo.readCurrentSourceMembers(request([candidate(memberId(1), { rating: 5 })])),
    ).resolves.toEqual(checked())
  })

  it('follows the Property source epoch, not only the epoch the reader asked for', async () => {
    await seedSource({ id: memberId(1) })
    await seedSource({ id: memberId(3), sourceEpoch: 1 })
    const repo = repository()
    const both = [candidate(memberId(1)), candidate(memberId(3))]

    await expect(
      repo.readCurrentSourceMembers(request(both, { sourceEpoch: 0 })),
    ).resolves.toEqual(checked(memberId(1)))

    await pool.query('UPDATE properties SET source_epoch = 1 WHERE id = $1', [PROPERTY])

    await expect(
      repo.readCurrentSourceMembers(request(both, { sourceEpoch: 1 })),
    ).resolves.toEqual(checked(memberId(3)))
    await expect(
      repo.readCurrentSourceMembers(request(both, { sourceEpoch: 0 })),
    ).resolves.toEqual(checked())
  })

  it('confirms a current source over the analysis size limits', async () => {
    await seedSource({
      id: memberId(1),
      storedLength: MAX_AI_REVIEW_SOURCE_CANONICAL_BYTES_V1 + 1,
      text: 'a'.repeat(MAX_AI_REVIEW_SOURCE_RAW_BYTES_V1 + 1),
    })

    await expect(
      repository().readCurrentSourceMembers(request([candidate(memberId(1))])),
    ).resolves.toEqual(checked(memberId(1)))
  })

  it('answers zero without a read, checks 100 in one read and refuses 101', async () => {
    for (let index = 1; index <= MAX_CURRENT_SOURCE_MEMBER_CANDIDATES + 1; index += 1) {
      await seedSource({ id: memberId(index) })
    }
    const hundred = Array.from({ length: MAX_CURRENT_SOURCE_MEMBER_CANDIDATES }, (_, i) =>
      candidate(memberId(i + 1)),
    )
    const repo = repository()
    const reviewRepo = { readCurrentSourceMembers: vi.fn(repo.readCurrentSourceMembers) }
    const reads = createEligibleReads({
      reviewRepo: reviewRepo as unknown as ReviewRepository,
      clock: () => new Date(),
    })

    await expect(reads.readCurrentSourceMembers(request([]))).resolves.toEqual(checked())
    await expect(repo.readCurrentSourceMembers(request([]))).resolves.toEqual(checked())
    expect(reviewRepo.readCurrentSourceMembers).not.toHaveBeenCalled()

    await expect(reads.readCurrentSourceMembers(request(hundred))).resolves.toEqual(
      checked(...hundred.map((entry) => entry.reviewId)),
    )
    expect(reviewRepo.readCurrentSourceMembers).toHaveBeenCalledTimes(1)

    const hundredAndOne = [...hundred, candidate(memberId(101))]
    await expect(reads.readCurrentSourceMembers(request(hundredAndOne))).resolves.toEqual(
      {
        status: 'invalid_request',
      },
    )
    await expect(repo.readCurrentSourceMembers(request(hundredAndOne))).resolves.toEqual({
      status: 'invalid_request',
    })
    expect(reviewRepo.readCurrentSourceMembers).toHaveBeenCalledTimes(1)
  })

  it('collapses an identical duplicate and refuses one Review expected at two versions', async () => {
    await seedSource({ id: memberId(1) })
    const repo = repository()

    await expect(
      repo.readCurrentSourceMembers(
        request([candidate(memberId(1)), candidate(memberId(1))]),
      ),
    ).resolves.toEqual(checked(memberId(1)))
    const conflicts: readonly Partial<CurrentSourceMemberCandidate>[] = [
      { sourceRevision: 2 },
      { analysisSequence: 2 },
      { localDate: '2026-09-21' },
      { rating: 5 },
    ]
    for (const conflict of conflicts) {
      await expect(
        repo.readCurrentSourceMembers(
          request([candidate(memberId(1)), candidate(memberId(1), conflict)]),
        ),
      ).resolves.toEqual({ status: 'invalid_request' })
    }
  })

  it('refuses malformed input before any read', async () => {
    const repo = repository()
    const refused = { status: 'invalid_request' }

    for (const bad of [
      request([candidate(reviewId('not-a-uuid'))]),
      request([candidate(memberId(1), { localDate: '2026-02-30' })]),
      request([candidate(memberId(1), { localDate: '1969-12-31' })]),
      request([candidate(memberId(1), { rating: 0 as never })]),
      request([candidate(memberId(1), { sourceRevision: -1 })]),
      request([candidate(memberId(1), { analysisSequence: 1.5 })]),
      request([candidate(memberId(1))], { timezone: "UTC'; --" }),
      request([candidate(memberId(1))], { propertyId: propertyId('nope') }),
      request([candidate(memberId(1))], { sourceEpoch: -1 }),
    ]) {
      await expect(repo.readCurrentSourceMembers(bad)).resolves.toEqual(refused)
    }
  })

  it('selects Review ids only, and a failed read proves no member and logs no values', async () => {
    const statement = new PgDialect().sqlToQuery(
      currentSourceMembersSql(request([]), [
        {
          reviewId: memberId(1),
          sourceRevision: 1,
          analysisSequence: 1,
          localDate: '2026-09-20',
          rating: 4,
        },
      ]),
    ).sql
    const selected = statement.slice(
      statement.indexOf('SELECT review'),
      statement.indexOf('FROM expected'),
    )
    expect(selected.trim()).toBe('SELECT review."id"::text AS "reviewId"')
    for (const content of [
      '"text"',
      'reviewer_name',
      'language_code',
      'ai_source_byte_length',
      'digest',
    ]) {
      expect(statement).not.toContain(content)
    }

    const warn = vi.fn()
    const failing = {
      transaction: async () => {
        throw Object.assign(new Error(`timeout for ${ORG}`), { code: '57014' })
      },
    } as unknown as Database
    await expect(
      createReviewRepository(
        failing,
        () => new Date(),
        { warn },
        replyScopeEffects,
      ).readCurrentSourceMembers(request([candidate(memberId(1))])),
    ).resolves.toEqual({ status: 'read_failed' })
    expect(warn).toHaveBeenCalledOnce()
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ORG)
    expect(warn.mock.calls[0]?.[0]).toEqual({
      event: 'review_current_source_members_read_failed',
      errorName: 'Error',
      errorCode: '57014',
    })
  })
})
