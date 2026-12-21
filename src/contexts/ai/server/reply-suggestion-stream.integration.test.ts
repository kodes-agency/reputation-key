// Streaming reply suggestions, requested as signed-in members over PostgreSQL
// with the real tenant resolution, execution policy and reply drafting use
// case. A review with no AI consent is refused on the stream.

import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  setupServerFunctionHarness,
  type TestMember,
  type TestReview,
} from '#/shared/testing/server-function-harness'
import { REVIEW_SEED_TABLES } from '#/shared/testing/server-function-review-seeds'

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)
import { generateReplySuggestionFn } from './reply-suggestion'
import { generateReplySuggestionStreamFn } from './reply-suggestion-stream'

const harness = setupServerFunctionHarness({ cleanupTables: REVIEW_SEED_TABLES })

/** Long enough for the review's language to be recognised. */
const REVIEW_WORDS =
  'The harbour view from our room was lovely, and the staff were very kind to us during our long stay.'

async function hotel() {
  const organization = await harness.seedOrganization()
  const admin = await harness.seedMember(organization, 'AccountAdmin')
  const manager = await harness.seedMember(organization, 'PropertyManager')
  const property = await harness.seedProperty(organization)
  await harness.grantProperty(manager, property)
  const review = await harness.seedReview(property, { text: REVIEW_WORDS })
  return { organization, admin, manager, property, review }
}

function streamData(
  review: Pick<TestReview, 'id'>,
  fields: Readonly<Record<string, unknown>> = {},
) {
  return {
    reviewId: review.id,
    tone: 'professional',
    targetLanguage: { kind: 'review_language' },
    idempotencyKey: randomUUID(),
    ...fields,
  }
}

/** The response and its lines, read before the call's request ends. */
function stream(
  caller: TestMember | null,
  review: Pick<TestReview, 'id'>,
  fields: Readonly<Record<string, unknown>> = {},
) {
  return harness.callAs(caller, async () => {
    const response = await generateReplySuggestionStreamFn({
      data: streamData(review, fields) as never,
    })
    const lines = (await response.clone().text())
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    return { response, lines }
  })
}

function editing(propertyId: string, reviewId: string) {
  return {
    v: 3,
    kind: 'start',
    nonce: randomUUID(),
    generation: 1,
    requestKey: randomUUID(),
    reviewId,
    propertyId,
    replyInputVersion: randomUUID(),
    expectedReply: null,
    observedCycle: null,
    voiceVersion: 'a'.repeat(64),
    profileVersion: 'b'.repeat(64),
    catalogueVersion: 'c'.repeat(64),
    target: { kind: 'review_language' },
    targetTag: null,
    preparation: 'explicit',
    trigger: 'draft',
  } as const
}

describe('the reviewed reply contract before release', () => {
  it('refuses both versions of the transport without downgrading an explicit command', async () => {
    const { manager, property, review } = await hotel()
    const data = editing(property.id, review.id)
    const result = await harness.callAs(manager, () =>
      generateReplySuggestionFn({ data }),
    )
    expect(result).toEqual({ status: 'unavailable', reason: 'unavailable' })
    const response = await harness.callAs(manager, () =>
      generateReplySuggestionStreamFn({ data }),
    )
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(await response.json()).toEqual({
      v: 3,
      sequence: 1,
      event: {
        status: 'control',
        state: 'unavailable',
        nonce: data.nonce,
        generation: 1,
      },
    })
  })
  it('checks authenticated property membership on control commands too', async () => {
    const { organization, property, review } = await hotel()
    const outsider = await harness.seedMember(organization, 'PropertyManager')
    const data = { ...editing(property.id, review.id), kind: 'detach' as const }
    await expect(
      harness.callAs(null, () => generateReplySuggestionFn({ data })),
    ).rejects.toMatchObject({ status: 401 })
    for (const caller of [
      () => generateReplySuggestionStreamFn({ data }),
      () => generateReplySuggestionFn({ data }),
    ])
      await expect(
        harness.callAs(outsider, async () => {
          await caller()
        }),
      ).rejects.toMatchObject({ status: 403, code: 'scope_denied' })
  })
  it('refuses client decisions, credentials or other subscriber positions', async () => {
    const { manager, property, review } = await hotel()
    const command = editing(property.id, review.id)
    for (const fields of [
      { scenario: 'billing' },
      { actor: manager.userId },
      { credential: 'abc' },
      { kind: 'choose_template', position: 1 },
    ]) {
      const data = { ...command, ...fields } as never
      await expect(
        harness.callAs(manager, () => generateReplySuggestionFn({ data })),
      ).rejects.toThrow(/Unrecognized key|Invalid input|expected 0/i)
      await expect(
        harness.callAs(manager, () => generateReplySuggestionStreamFn({ data })),
      ).rejects.toThrow(/Unrecognized key|Invalid input|expected 0/i)
    }
  })
})

describe('generateReplySuggestionStreamFn', () => {
  it('answers one refused line while AI is not authorized for the Property', async () => {
    const { admin, review } = await hotel()

    const { response, lines } = await stream(admin, review)

    expect(response.headers.get('content-type')).toContain('application/x-ndjson')
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(lines).toEqual([
      {
        step: 'refused',
        reason: 'not_authorized',
        retryAfterEpochMillis: null,
        sequence: 1,
      },
    ])
  })

  it('accepts optional options the client left undefined', async () => {
    const { admin, review } = await hotel()

    const { lines } = await stream(admin, review, {
      variation: undefined,
      length: undefined,
      maxWords: undefined,
    })

    expect(lines).toMatchObject([{ step: 'refused', reason: 'not_authorized' }])
  })

  it('answers a PropertyManager the Property was granted to the same way', async () => {
    const { manager, review } = await hotel()

    const { lines } = await stream(manager, review)

    expect(lines).toMatchObject([{ step: 'refused', reason: 'not_authorized' }])
  })

  it('turns a refusal into a quiet deferral for a background request', async () => {
    const { admin, review } = await hotel()

    const { lines } = await stream(admin, review, { intent: 'background' })

    expect(lines).toEqual([
      { step: 'deferred', retryAfterEpochMillis: null, sequence: 1 },
    ])
  })

  it('refuses a PropertyManager the Property was not granted to', async () => {
    const { organization, review } = await hotel()
    const outsider = await harness.seedMember(organization, 'PropertyManager')

    await expect(stream(outsider, review)).rejects.toMatchObject({
      code: 'scope_denied',
      status: 403,
    })
  })

  it('refuses a member whose role has no beta manager access', async () => {
    const { organization, review } = await hotel()
    const member = await harness.seedMember(organization, 'Member')

    await expect(stream(member, review)).rejects.toMatchObject({
      code: 'beta_role_inactive',
    })
  })

  it('refuses a caller with no session', async () => {
    const { review } = await hotel()

    await expect(stream(null, review)).rejects.toMatchObject({
      code: 'unauthorized',
      status: 401,
    })
  })

  it('does not find a review that does not exist', async () => {
    const { admin } = await hotel()

    await expect(stream(admin, { id: randomUUID() })).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    })
  })

  it('does not find a review of another Organization', async () => {
    const { review } = await hotel()
    const elsewhere = await harness.seedOrganization()
    const otherAdmin = await harness.seedMember(elsewhere, 'AccountAdmin')

    await expect(stream(otherAdmin, review)).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    })
  })

  it.each([
    ['an Organization id', { organizationId: 'other' }, /Unrecognized key/],
    ['a word limit without the short length', { maxWords: 20 }, /./],
    ['a word limit below the bound', { length: 'short', maxWords: 7 }, /./],
    ['a word limit above the bound', { length: 'short', maxWords: 81 }, /./],
  ])('refuses %s', async (_name, fields, message) => {
    const { admin, review } = await hotel()

    await expect(stream(admin, review, fields)).rejects.toThrow(message)
  })
})
