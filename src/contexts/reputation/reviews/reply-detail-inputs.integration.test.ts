// The reply detail input metadata read against the migrated schema.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  holdTransaction,
  type HeldTransaction,
} from '#/shared/db/testing/held-transaction'
import { insertOrganization } from '#/shared/db/testing/tenant-seed'
import { insertReviewWithSourceContent } from '#/shared/testing/review-inbox-rights-seed'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { createReplyDetailInputsRead } from './reply-detail-inputs.server'

const ORG = 'org-reply-detail-inputs'
const PROPERTY = '80930000-0000-4000-8000-000000000001'
const OTHER_PROPERTY = '80930000-0000-4000-8000-000000000002'
const REVIEW = '80930000-0000-4000-8000-000000000003'
const DAY = 86_400_000
const FETCHED = new Date(Date.now() - DAY)
const EXPIRES = new Date(FETCHED.getTime() + 30 * DAY)
const REQUEST = {
  organizationId: organizationId(ORG),
  propertyId: propertyId(PROPERTY),
  reviewId: reviewId(REVIEW),
}

let held: HeldTransaction

beforeEach(async () => {
  held = await holdTransaction()
  await insertOrganization(held.client, { id: ORG, name: 'Detail inputs', slug: ORG })
  for (const id of [PROPERTY, OTHER_PROPERTY]) {
    await held.client.query(
      `INSERT INTO properties (id, organization_id, name, slug, timezone)
       VALUES ($1::uuid, $2, 'Detail inputs', $1::uuid::text, 'UTC')`,
      [id, ORG],
    )
  }
  await insertReviewWithSourceContent(held.client, {
    reviewId: REVIEW,
    organizationId: ORG,
    propertyId: PROPERTY,
    reviewerName: 'Synthetic guest',
    text: 'Wonderful stay',
    digest: 'a'.repeat(64),
    at: FETCHED,
    expiresAt: EXPIRES,
  })
})

afterEach(async () => {
  await held.rollBack()
})

const read = (clock: () => Date = () => new Date()) =>
  createReplyDetailInputsRead({ db: held.db, clock })(REQUEST)

async function clocks() {
  const { rows } = await held.client.query(
    `SELECT last_fetched_at, content_expires_at, updated_at
       FROM review_source_contents WHERE review_id = $1`,
    [REVIEW],
  )
  return rows[0]
}

describe('readReplyDetailInputs (PostgreSQL)', () => {
  it('reads an eligible source with the database-generated version', async () => {
    await expect(read()).resolves.toMatchObject({
      status: 'eligible',
      ...REQUEST,
      sourceEpoch: 0,
      sourceRevision: 1,
      contentExpiresAtEpochMillis: EXPIRES.getTime(),
      replyInputVersion: expect.any(String),
    })
  })

  it('reads the version, keeps it across a continuous renewal and sees it rotate on new words', async () => {
    const first = await read()
    expect(first).toMatchObject({ replyInputVersion: expect.any(String) })

    await held.client.query(
      `UPDATE review_source_contents
          SET content_expires_at = content_expires_at + interval '1 day',
              last_fetched_at = now()
        WHERE review_id = $1`,
      [REVIEW],
    )
    const renewed = await read()
    expect(renewed).toMatchObject({
      replyInputVersion: (first as { replyInputVersion: string }).replyInputVersion,
    })

    await held.client.query(
      `UPDATE review_source_contents SET text = 'Charged twice', rating = 1
        WHERE review_id = $1`,
      [REVIEW],
    )
    const changed = await read()
    expect(changed).toMatchObject({ status: 'eligible' })
    expect((changed as { replyInputVersion: string }).replyInputVersion).not.toBe(
      (first as { replyInputVersion: string }).replyInputVersion,
    )
  })

  it('never writes or moves either clock', async () => {
    const before = await clocks()

    await read()
    await read()

    expect(await clocks()).toEqual(before)
  })

  it('is unavailable for another Property, an expired source and a removed source', async () => {
    await expect(
      createReplyDetailInputsRead({ db: held.db, clock: () => new Date() })({
        ...REQUEST,
        propertyId: propertyId(OTHER_PROPERTY),
      }),
    ).resolves.toEqual({ status: 'unavailable' })
    await expect(read(() => new Date(EXPIRES.getTime() + 1))).resolves.toEqual({
      status: 'unavailable',
    })

    await held.client.query('DELETE FROM review_source_contents WHERE review_id = $1', [
      REVIEW,
    ])
    await expect(read()).resolves.toEqual({ status: 'unavailable' })
  })
})
