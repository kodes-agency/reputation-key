import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  holdTransaction,
  type HeldTransaction,
} from '#/shared/db/testing/held-transaction'
import { installReplyInputTrigger } from '#/shared/db/testing/reply-input-trigger'
import { seedReview } from '#/shared/db/testing/review-analysis-store-fixture'
import { insertOrganization } from '#/shared/db/testing/tenant-seed'
import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { insertReviewWithSourceContent } from '#/shared/testing/review-inbox-rights-seed'

const ORG = 'org-reply-input-version'
const PROPERTY = '80920000-0000-4000-8000-000000000001'
const REVIEW = '80920000-0000-4000-8000-000000000002'
const OTHER = '80920000-0000-4000-8000-000000000003'
const CONNECTION = '80920000-0000-4000-8000-000000000004'
const RUN = '80920000-0000-4000-8000-000000000005'
const NEXT_RUN = '80920000-0000-4000-8000-000000000006'
const DAY = 86_400_000
const FETCHED = new Date(Date.now() - DAY)
const EXPIRES = new Date(FETCHED.getTime() + 30 * DAY)
const review = {
  id: REVIEW,
  organizationId: ORG,
  propertyId: PROPERTY,
  sourceEpoch: 0,
  sourceRevision: 1,
  analysisSequence: 1,
  externalId: 'reply-input-review',
  externalLocationId: GOOGLE_LOCATION_PRIMARY_RESOURCE,
  reviewedAt: FETCHED,
  contentExpiresAt: EXPIRES,
}

let held: HeldTransaction

beforeEach(async () => {
  held = await holdTransaction()
  await insertOrganization(held.client, { id: ORG, name: 'Reply inputs', slug: ORG })
  await held.client.query(
    `INSERT INTO properties (id, organization_id, name, slug, timezone)
     VALUES ($1, $2, 'Reply inputs', $2, 'UTC')`,
    [PROPERTY, ORG],
  )
})

afterEach(async () => {
  await held.rollBack()
})

type InputStamp = {
  version: string | null
  run: string | null
  fetched: Date
  expires: Date
  reviewed: Date
  updated: Date | null
  revision: number
}

async function stamp(id = REVIEW): Promise<InputStamp> {
  const { rows } = await held.client.query<InputStamp>(
    `SELECT reply_input_version AS version, reply_input_recovery_run_id AS run,
            last_fetched_at AS fetched, content_expires_at AS expires,
            reviewed_at AS reviewed, source_updated_at AS updated,
            source_revision::int AS revision
       FROM review_source_contents WHERE review_id = $1`,
    [id],
  )
  expect(rows).toHaveLength(1)
  return rows[0]!
}

function expectFresh(input: InputStamp, ...previous: (string | null)[]) {
  expect(input.version).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  )
  expect(previous).not.toContain(input.version)
}

// A conflict renews only the fetch clocks. The insert default must stay on the
// insert side even when the update itself has to generate a fresh version.
function writeFetch(
  fetched: Date,
  expires: Date,
  version: 'DEFAULT' | 'NULL' = 'DEFAULT',
) {
  return held.client.query<{ version: string | null }>(
    `INSERT INTO review_source_contents (
       review_id, organization_id, property_id, platform, external_id, external_location_id,
       rating, reviewed_at, last_fetched_at, content_expires_at, source_epoch, source_revision,
       ai_source_byte_length, ai_source_digest, reply_input_version
     ) VALUES ($1, $2, $3, 'google', $4, $5, 2, $6, $7, $8, 0, 1, 24, repeat('a', 64), ${version})
     ON CONFLICT (review_id) DO UPDATE SET last_fetched_at = excluded.last_fetched_at,
       content_expires_at = excluded.content_expires_at
     RETURNING reply_input_version AS version`,
    [
      REVIEW,
      ORG,
      PROPERTY,
      review.externalId,
      review.externalLocationId,
      FETCHED,
      fetched,
      expires,
    ],
  )
}

it('leaves old sources unversioned until their first update, even a no-op', async () => {
  await insertReviewWithSourceContent(held.client, {
    reviewId: REVIEW,
    organizationId: ORG,
    propertyId: PROPERTY,
    reviewerName: 'Synthetic guest',
    text: 'Quiet room',
    digest: 'a'.repeat(64),
    at: FETCHED,
    expiresAt: EXPIRES,
  })
  await held.db.transaction(installReplyInputTrigger)
  expect(await stamp()).toMatchObject({ version: null, run: null })

  const touch = () =>
    held.client.query(
      'UPDATE review_source_contents SET rating = rating WHERE review_id = $1',
      [REVIEW],
    )
  await touch()
  const filled = await stamp()
  expectFresh(filled)
  await touch()
  expect(await stamp()).toEqual(filled)
})

describe.sequential('reply input versions on review source content', () => {
  beforeEach(async () => {
    await held.db.transaction(installReplyInputTrigger)
    await seedReview(held.db, review)
  })

  it('gives each new source a distinct version, including a reappearing source', async () => {
    const first = await stamp()
    expectFresh(first)
    expect(first.run).toBeNull()
    await seedReview(held.db, { ...review, id: OTHER, externalId: 'other-review' })
    const other = await stamp(OTHER)
    expectFresh(other, first.version)

    await held.client.query('DELETE FROM review_source_contents WHERE review_id = $1', [
      REVIEW,
    ])
    await seedReview(held.db, review)
    expectFresh(await stamp(), first.version, other.version)
    expect(await stamp(OTHER)).toEqual(other)
  })

  it('refuses an explicit null version on a new source even while old nulls remain valid', async () => {
    await held.client.query('DELETE FROM review_source_contents WHERE review_id = $1', [
      REVIEW,
    ])
    await expect(
      held.db.transaction(() => writeFetch(FETCHED, EXPIRES, 'NULL')),
    ).rejects.toMatchObject({ code: '23514', constraint: 'reply_input_version_present' })
  })

  it('rotates on a four-to-three-star restatement with the same provider time and Inbox revision', async () => {
    await held.client.query(
      `UPDATE review_source_contents SET rating = 4, text = 'Quiet room',
         source_updated_at = reviewed_at WHERE review_id = $1`,
      [REVIEW],
    )
    const first = await stamp()
    await held.client.query(
      `UPDATE review_source_contents SET rating = 3, text = 'Noisy room' WHERE review_id = $1`,
      [REVIEW],
    )
    const restated = await stamp()
    expectFresh(restated, first.version)
    expect(restated).toEqual({ ...first, version: restated.version })
  })

  it.each([
    "text = 'Changed words'",
    'text = NULL',
    "translated_text = 'Translated words'",
    'rating = 3',
    "reviewer_name = 'Another guest'",
    'reviewer_name = NULL',
    'language_code = NULL',
    "reviewed_at = reviewed_at + interval '1 second'",
    "ai_source_digest = repeat('b', 64)",
    'ai_source_byte_length = ai_source_byte_length + 1',
    'source_epoch = source_epoch + 1',
    "external_location_id = 'other-location'",
    "external_id = 'other-review'",
  ])('rotates on a direct change to %s and stays stable on a no-op', async (change) => {
    const before = await stamp()
    await held.client.query(
      `UPDATE review_source_contents SET ${change} WHERE review_id = $1`,
      [REVIEW],
    )
    const edited = await stamp()
    expectFresh(edited, before.version)
    await held.client.query(
      'UPDATE review_source_contents SET translated_text = translated_text WHERE review_id = $1',
      [REVIEW],
    )
    expect(await stamp()).toEqual(edited)
  })

  it('rotates when a Google connection is attached and when its deletion clears the binding', async () => {
    await held.client.query(
      `INSERT INTO google_connections (id, organization_id, google_subject,
         encrypted_access_token, encrypted_refresh_token, token_expires_at, scopes, connected_by)
       VALUES ($1, $2, 'reply-input-subject', 'fixture', 'fixture', now(), '{}', 'fixture')`,
      [CONNECTION, ORG],
    )
    const before = await stamp()
    await held.client.query(
      'UPDATE review_source_contents SET google_connection_id = $2 WHERE review_id = $1',
      [REVIEW, CONNECTION],
    )
    const bound = await stamp()
    expectFresh(bound, before.version)
    await held.client.query('DELETE FROM google_connections WHERE id = $1', [CONNECTION])
    expectFresh(await stamp(), before.version, bound.version)
  })

  it('rotates once on a revision-only conflict and ignores the new insert default on replay', async () => {
    const before = await stamp()
    const next = { ...review, sourceRevision: 2 }
    await seedReview(held.db, next)
    const edited = await stamp()
    expectFresh(edited, before.version)
    expect(edited.revision).toBe(2)
    await seedReview(held.db, next)
    expect(await stamp()).toEqual(edited)
  })

  it('returns the stored replacement on a conflict at expiry and keeps it on replay', async () => {
    const first = await stamp()
    const expires = new Date(first.expires.getTime() + 30 * DAY)
    const result = await writeFetch(first.expires, expires)
    const renewed = await stamp()
    expectFresh(renewed, first.version)
    expect(result.rows).toEqual([{ version: renewed.version }])
    await writeFetch(first.expires, expires)
    expect(await stamp()).toEqual(renewed)
  })

  it('keeps the version through metadata changes and renewal just before expiry', async () => {
    const first = await stamp()
    await held.client.query(
      `UPDATE review_source_contents SET reviewer_profile_photo_url = 'https://example.test/guest',
         google_review_url = 'https://example.test/review',
         last_fetched_at = last_fetched_at + interval '1 hour' WHERE review_id = $1`,
      [REVIEW],
    )
    expect((await stamp()).version).toBe(first.version)
    await held.client.query(
      `UPDATE review_source_contents SET last_fetched_at = content_expires_at - interval '1 ms',
         content_expires_at = content_expires_at + interval '30 days' - interval '1 ms'
       WHERE review_id = $1`,
      [REVIEW],
    )
    const renewed = await stamp()
    expect(renewed.version).toBe(first.version)
    expect(renewed.expires.getTime()).toBeGreaterThan(first.expires.getTime())
  })

  it.each([0, 1])('rotates on renewal %i ms past the old expiry', async (delay) => {
    const first = await stamp()
    const fetched = new Date(first.expires.getTime() + delay)
    const expires = new Date(fetched.getTime() + 30 * DAY)
    await held.client.query(
      `UPDATE review_source_contents SET last_fetched_at = $2, content_expires_at = $3
       WHERE review_id = $1`,
      [REVIEW, fetched, expires],
    )
    const renewed = await stamp()
    expectFresh(renewed, first.version)
    expect(renewed).toEqual({ ...first, version: renewed.version, fetched, expires })
  })

  it('cannot revive a lapsed version by moving only the expiry', async () => {
    const first = await stamp()
    await held.client.query(
      `UPDATE review_source_contents SET content_expires_at = now() - interval '1 hour'
       WHERE review_id = $1`,
      [REVIEW],
    )
    const expired = await stamp()
    await held.client.query(
      'UPDATE review_source_contents SET content_expires_at = $2 WHERE review_id = $1',
      [REVIEW, EXPIRES],
    )
    expectFresh(await stamp(), first.version, expired.version)
  })

  it('takes a caller UUID as a request to rotate and never stores the proposed value', async () => {
    const first = await stamp()
    const proposed = '80920000-0000-4000-8000-000000000007'
    const request = (value: string | null) =>
      held.client.query(
        'UPDATE review_source_contents SET reply_input_version = $2 WHERE review_id = $1',
        [REVIEW, value],
      )
    await request(proposed)
    const rotated = await stamp()
    expectFresh(rotated, first.version, proposed)
    await request(first.version)
    expectFresh(await stamp(), first.version, rotated.version)
  })

  it('rolls back the recovery marker and the new version together after an interruption', async () => {
    const first = await stamp()
    const interruption = new Error('stop before commit')
    await expect(
      held.db.transaction(async () => {
        await held.client.query(
          'UPDATE review_source_contents SET reply_input_recovery_run_id = $2 WHERE review_id = $1',
          [REVIEW, RUN],
        )
        expectFresh(await stamp(), first.version)
        throw interruption
      }),
    ).rejects.toBe(interruption)
    expect(await stamp()).toEqual(first)
  })

  it('rotates once per recovery run without renewing content and retains the marker through a conflict', async () => {
    const first = await stamp()
    const recover = (run: string) =>
      held.client.query(
        'UPDATE review_source_contents SET reply_input_recovery_run_id = $2 WHERE review_id = $1',
        [REVIEW, run],
      )
    await recover(RUN)
    const restored = await stamp()
    expectFresh(restored, first.version, RUN)
    expect(restored).toEqual({ ...first, version: restored.version, run: RUN })
    await recover(RUN)
    expect(await stamp()).toEqual(restored)

    await recover(NEXT_RUN)
    const again = await stamp()
    expectFresh(again, first.version, restored.version, NEXT_RUN)
    expect(again).toEqual({ ...first, version: again.version, run: NEXT_RUN })
    const fetched = new Date(FETCHED.getTime() + DAY)
    const expires = new Date(EXPIRES.getTime() + DAY)
    await writeFetch(fetched, expires)
    expect(await stamp()).toEqual({ ...again, fetched, expires })
  })
})
