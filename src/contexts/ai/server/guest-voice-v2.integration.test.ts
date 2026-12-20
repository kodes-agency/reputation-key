// Guest Voice's page, read as signed-in members over PostgreSQL with the real tenant
// resolution, execution policy, analysis stores, Review population and Inbox reads. Two
// seams are wrapped, never replaced, to change the database at an exact moment: after the
// read's own final gate (a reader who changes before the answer leaves) and before each
// link resolution (a source that moves while its link is looked up).

import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as ReadContextModule from '#/contexts/ai/guest-voice/get-read-context.server'
import type * as ResolveModule from '#/contexts/ai/guest-voice/guest-voice-v2-resolve.server'
import {
  REVIEW_URGENT_REASONS_V3,
  type ReviewUrgentReasonV3,
} from '#/shared/analysis/review-analysis-v3'
import {
  setupServerFunctionHarness,
  type TestMember,
  type TestProperty,
} from '#/shared/testing/server-function-harness'
import { REVIEW_SEED_TABLES } from '#/shared/testing/server-function-review-seeds'
import { GUEST_VOICE_CONTRACT, type GuestVoicePageRead } from '../guest-voice/contracts'
import { isApprovedGuestVoiceSentence } from '../guest-voice/guest-voice-sentences.contracts'
import {
  mentionOf,
  seededReviewId,
  useAiSeeds,
  type AiSeed,
  type SeededReview,
} from './ai-seed.test-fixtures'

const during = vi.hoisted(() => ({
  /** After the read's own final gate, before the server function releases its answer. */
  read: null as null | (() => Promise<unknown>),
  /** Before each link resolution, with its 1-based number. */
  resolution: null as null | ((count: number) => Promise<unknown>),
  resolutions: 0,
}))

vi.mock('#/contexts/ai/guest-voice/get-read-context.server', async (importOriginal) => {
  const actual = await importOriginal<typeof ReadContextModule>()
  return {
    ...actual,
    readGuestVoice: async (...args: Parameters<typeof actual.readGuestVoice>) => {
      const answer = await actual.readGuestVoice(...args)
      await during.read?.()
      return answer
    },
  }
})
vi.mock(
  '#/contexts/ai/guest-voice/guest-voice-v2-resolve.server',
  async (importOriginal) => {
    const actual = await importOriginal<typeof ResolveModule>()
    return {
      ...actual,
      resolveExamples: async (...args: Parameters<typeof actual.resolveExamples>) => {
        during.resolutions += 1
        await during.resolution?.(during.resolutions)
        return actual.resolveExamples(...args)
      },
    }
  },
)
vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)
import { getGuestVoiceV2Fn } from './guest-voice-v2'

const NOW = new Date('2026-10-30T10:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
/** Invented words, never a guest's, that no page may carry. */
const REVIEW_WORDS = 'Synthetic words the page never shows'

const harness = setupServerFunctionHarness({
  clock: () => NOW,
  cleanupTables: REVIEW_SEED_TABLES,
})
const seedAi = useAiSeeds(GOOGLE_LOCATION_PRIMARY_RESOURCE)

// Registered after the seeds' own hook, so it runs first: an Inbox item holds
// the review revision the seed's teardown deletes.
const inboxOrganizations = new Set<string>()
afterEach(async () => {
  during.read = null
  during.resolution = null
  during.resolutions = 0
  await harness
    .pool()
    .query(`DELETE FROM inbox_items WHERE organization_id = ANY($1)`, [
      [...inboxOrganizations],
    ])
  inboxOrganizations.clear()
})

/** Midday UTC, this many days before the harness clock. */
const daysAgo = (days: number) => new Date(Date.UTC(2026, 9, 30, 16) - days * DAY_MS)

const AIR_CONDITIONING = mentionOf({
  topic: 'facilities_equipment',
  polarity: 'negative',
  thing: 'air conditioning',
  issue: 'not working',
  sentences: [2],
})
const WIFI = mentionOf({
  topic: 'facilities_equipment',
  polarity: 'negative',
  thing: 'wifi',
  issue: 'not working',
})
const BREAKFAST = mentionOf({
  topic: 'food_drink',
  polarity: 'positive',
  thing: 'breakfast',
  issue: 'fresh',
})
const NAMED_TEAM_MEMBER = mentionOf({
  topic: 'staff_service',
  polarity: 'positive',
  namesPerson: 'team_member',
})

/** A comment about the air conditioning, in words the page must never show. */
const complaint = (index: number, days: number): SeededReview => ({
  index,
  rating: 2,
  reviewedAt: daysAgo(days),
  sentiment: 'negative',
  attention: 'high',
  mentions: [AIR_CONDITIONING],
  text: REVIEW_WORDS,
})

/** Twelve reviews with text: four complain of the air conditioning, three praise breakfast. */
const REVIEWS: readonly SeededReview[] = [
  ...[1, 2, 3, 4].map((index) => complaint(index, index)),
  ...[5, 6, 7].map((index): SeededReview => ({
    index,
    rating: 5,
    reviewedAt: daysAgo(index),
    sentiment: 'positive',
    mentions: [BREAKFAST],
  })),
  ...[8, 9, 10, 11, 12].map((index): SeededReview => ({
    index,
    rating: 4,
    reviewedAt: daysAgo(index),
    sentiment: 'neutral',
    mentions: [],
  })),
]

const report = (
  index: number,
  urgentReason: ReviewUrgentReasonV3,
  mentions: SeededReview['mentions'],
): SeededReview => ({
  index,
  rating: 1,
  reviewedAt: daysAgo(index),
  sentiment: 'negative',
  attention: 'urgent',
  urgentReason,
  mentions,
  text: REVIEW_WORDS,
})

/**
 * Eleven serious-report groups, one review each: every reason alone, every reason with the
 * air conditioning and three with the wifi. Two more reviews praise a named team member.
 */
const SERIOUS: readonly SeededReview[] = [
  ...REVIEW_URGENT_REASONS_V3.map((reason, at) => report(at + 1, reason, [])),
  ...REVIEW_URGENT_REASONS_V3.map((reason, at) =>
    report(at + 5, reason, [AIR_CONDITIONING]),
  ),
  ...REVIEW_URGENT_REASONS_V3.slice(0, 3).map((reason, at) =>
    report(at + 9, reason, [WIFI]),
  ),
  ...[12, 13].map((index): SeededReview => ({
    index,
    rating: 5,
    reviewedAt: daysAgo(index),
    sentiment: 'positive',
    mentions: [NAMED_TEAM_MEMBER],
    text: REVIEW_WORDS,
  })),
]

async function hotel() {
  const organization = await harness.seedOrganization()
  const admin = await harness.seedMember(organization, 'AccountAdmin')
  const manager = await harness.seedMember(organization, 'PropertyManager')
  const property = await harness.seedProperty(organization)
  await harness.grantProperty(manager, property)
  return { organization, admin, manager, property }
}

async function seededHotel(reviews: readonly SeededReview[]) {
  const scope = await hotel()
  const seed = await seedAi(scope.property)
  await seed.setUp()
  for (const review of reviews) await seed.addReview(review)
  await seed.seal()
  return { ...scope, seed }
}

const analysedHotel = () => seededHotel(REVIEWS)

/**
 * A year too small for patterns, newest first: comment 1 (a day ago), a rating with no
 * words (review 4, two days ago), comment 2 (three days) and comment 3 (four days).
 */
async function smallHotel() {
  const scope = await hotel()
  const seed = await seedAi(scope.property)
  await seed.setUp()
  await seed.addReview(complaint(1, 1))
  await seed.addReview(complaint(2, 3))
  await seed.addReview(complaint(3, 4))
  await seed.addRatingOnlyReview({ index: 4, rating: 5, reviewedAt: daysAgo(2) })
  await seed.seal()
  return { ...scope, seed }
}

/** An Inbox item for each seeded review, by index. */
async function inboxItems(
  property: TestProperty,
  seed: AiSeed,
  indexes: readonly number[],
) {
  inboxOrganizations.add(property.organizationId)
  const items = new Map<number, string>()
  for (const index of indexes) {
    const item = await harness.seedInboxItem({
      review: {
        id: seededReviewId(seed.ids, index),
        organizationId: property.organizationId,
        propertyId: property.id,
      },
    })
    items.set(index, item.id)
  }
  return items
}

/** The review's words expire now, as Review's retention leaves them. */
const expire = (property: TestProperty, seed: AiSeed, index: number) =>
  harness.pool().query(
    `UPDATE review_source_contents SET content_expires_at = now() - interval '1 minute'
        WHERE organization_id = $1 AND review_id = $2`,
    [property.organizationId, seededReviewId(seed.ids, index)],
  )

const setRole = (member: TestMember, role: string) =>
  harness
    .pool()
    .query(`UPDATE member SET role = $1 WHERE id = $2`, [role, member.memberId])

const revokeGrant = (property: TestProperty, member: TestMember) =>
  harness.pool().query(
    `DELETE FROM property_access_grant
        WHERE organization_id = $1 AND property_id = $2 AND user_id = $3`,
    [property.organizationId, property.id, member.userId],
  )

/** Anything of a review a page may never carry: its words, its id or a quote's parts. */
function leaks(read: unknown, seed: AiSeed, count: number): string[] {
  const wire = JSON.stringify(read)
  const reviewIds = Array.from({ length: count }, (_, at) =>
    seededReviewId(seed.ids, at + 1),
  )
  return [
    REVIEW_WORDS,
    ...reviewIds,
    '"quote"',
    '"sentenceRanges"',
    '"sentences"',
  ].filter((needle) => wire.includes(needle))
}

const readPage = (
  caller: TestMember | null,
  property: TestProperty,
  range = '90d',
  marked = true,
) =>
  harness.callAs(
    caller,
    () =>
      getGuestVoiceV2Fn({
        data: {
          propertyId: property.id,
          range,
          ...(marked ? { contract: GUEST_VOICE_CONTRACT } : {}),
        } as never,
      }) as Promise<GuestVoicePageRead>,
  )

function full(page: GuestVoicePageRead) {
  if (page.status !== 'ready')
    throw new Error(`expected the full page, got ${page.status}`)
  return page
}

function recent(page: GuestVoicePageRead) {
  if (!('latestReviews' in page))
    throw new Error(`expected recent rows, got ${page.status}`)
  return page
}

const linksOf = (page: GuestVoicePageRead) =>
  recent(page).latestReviews.map((row) => row.inboxItemId)

describe('getGuestVoiceV2Fn', () => {
  it('tells a tab from before the marker to reload, before anything is read', async () => {
    const { admin, property } = await analysedHotel()
    during.read = async () => {
      throw new Error('a read ran for an unmarked request')
    }

    await expect(readPage(admin, property, '90d', false)).rejects.toMatchObject({
      code: 'stale_client',
      status: 409,
    })
  })

  it('answers disabled while AI is not enabled for the Property', async () => {
    const { admin, property } = await hotel()

    expect(await readPage(admin, property)).toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    })
  })

  it('draws the full page in approved sentences, with no link and no review words', async () => {
    const { admin, property, seed } = await analysedHotel()
    // Items the reader may open exist; a full page still looks none up.
    await inboxItems(property, seed, [1, 2, 3, 4])

    const page = full(await readPage(admin, property))

    expect(page).toMatchObject({
      contract: GUEST_VOICE_CONTRACT,
      inboxSearch: 'permitted',
      coverage: {
        selected: {
          liveReviewCount: 12,
          textReviewCount: 12,
          breakdown: { status: 'known', analysedTextReviewCount: 12 },
        },
      },
      staffPraise: null,
    })
    expect(page.fixFirst[0]).toMatchObject({ topic: 'facilities_equipment' })
    for (const line of page.inShort)
      expect(isApprovedGuestVoiceSentence(line.text, line.label)).toBe(true)
    expect(leaks(page, seed, REVIEWS.length)).toEqual([])
    expect(during.resolutions).toBe(0)
  })

  it('counts staff praise and every serious-report group, and shows no words', async () => {
    const { admin, property, seed } = await seededHotel(SERIOUS)
    await inboxItems(property, seed, [1, 5, 12])

    const page = full(await readPage(admin, property))

    const { startLocalDate, endLocalDate } = page.coverage.selected
    expect(page.staffPraise).toEqual({
      reviewCount: 2,
      inboxHref: `/inbox?propertyId=${property.id}&since=${startLocalDate}&until=${endLocalDate}`,
    })
    expect(page.seriousConcerns).toMatchObject({ groupCount: 11, reviewCount: 11 })
    expect(page.seriousConcerns.items).toHaveLength(10)
    expect(page.seriousConcerns.additionalItems).toHaveLength(1)
    const groups = [
      ...page.seriousConcerns.items,
      ...page.seriousConcerns.additionalItems,
    ]
    expect(groups.map((group) => group.reviewCount)).toEqual(Array(11).fill(1))
    expect(leaks(page, seed, SERIOUS.length)).toEqual([])
    expect(during.resolutions).toBe(0)
  })

  it('reads the automatic window for a bookmark that still says all time', async () => {
    const { admin, property } = await analysedHotel()

    expect(await readPage(admin, property, 'all')).toEqual(
      await readPage(admin, property, 'auto'),
    )
  })

  it('links the newest three rows of a small Property, a rating without words among them', async () => {
    const { admin, property, seed } = await smallHotel()
    const items = await inboxItems(property, seed, [1, 2, 3, 4])

    const page = recent(await readPage(admin, property))

    expect(page).toMatchObject({
      status: 'not_enough_reviews',
      inboxSearch: 'permitted',
      allReviewCount: 4,
      latestReviewCount: 3,
    })
    expect(linksOf(page)).toEqual([items.get(1), items.get(4), items.get(2)])
    expect(page.latestReviews.every((row) => row.text === null)).toBe(true)
    expect(leaks(page, seed, 4)).toEqual([])
  })

  it('counts recent rows the Inbox cannot open, and links none of them', async () => {
    const { admin, property } = await smallHotel()

    const page = recent(await readPage(admin, property))

    expect(page).toMatchObject({
      inboxSearch: 'permitted',
      allReviewCount: 4,
      latestReviewCount: 0,
      latestReviews: [],
    })
  })

  it('draws the page for a PropertyManager the Property was granted to', async () => {
    const { manager, property } = await analysedHotel()

    expect(full(await readPage(manager, property)).fixFirst).not.toHaveLength(0)
  })

  it('refuses a PropertyManager the Property was not granted to', async () => {
    const { organization, property } = await analysedHotel()
    const outsider = await harness.seedMember(organization, 'PropertyManager')

    await expect(readPage(outsider, property)).rejects.toMatchObject({
      code: 'scope_denied',
      status: 403,
    })
  })

  it('refuses a member whose role has no beta manager access', async () => {
    const { organization, property } = await analysedHotel()
    const member = await harness.seedMember(organization, 'Member')

    await expect(readPage(member, property)).rejects.toMatchObject({
      code: 'beta_role_inactive',
    })
  })

  it('refuses a caller with no session', async () => {
    const { property } = await analysedHotel()

    await expect(readPage(null, property)).rejects.toMatchObject({
      code: 'unauthorized',
      status: 401,
    })
  })

  it('gives an AccountAdmin of another Organization nothing of this Property', async () => {
    const { property } = await analysedHotel()
    const elsewhere = await harness.seedOrganization()
    const otherAdmin = await harness.seedMember(elsewhere, 'AccountAdmin')

    expect(await readPage(otherAdmin, property)).toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    })
  })

  it('refuses a range it does not know', async () => {
    const { admin, property } = await analysedHotel()

    await expect(readPage(admin, property, 'weekly')).rejects.toThrow(/range/)
  })
})

describe('a reader who changes during the read', () => {
  it('gets nothing once their role changed', async () => {
    const { manager, property } = await analysedHotel()
    during.read = () => setRole(manager, 'member')

    await expect(readPage(manager, property)).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
  })

  it('gets nothing once their session ended', async () => {
    const { manager, property } = await analysedHotel()
    during.read = () =>
      harness.pool().query(`DELETE FROM session WHERE "userId" = $1`, [manager.userId])

    await expect(readPage(manager, property)).rejects.toMatchObject({
      code: 'unauthorized',
      status: 401,
    })
  })

  it('gets nothing once their membership was removed', async () => {
    const { manager, property } = await analysedHotel()
    during.read = () =>
      harness.pool().query(`DELETE FROM member WHERE id = $1`, [manager.memberId])

    await expect(readPage(manager, property)).rejects.toMatchObject({
      code: 'organization_membership_conflict',
      status: 409,
    })
  })

  it('gets nothing once their grant on the Property was revoked', async () => {
    const { manager, property } = await analysedHotel()
    during.read = () => revokeGrant(property, manager)

    await expect(readPage(manager, property)).rejects.toMatchObject({
      code: 'scope_denied',
      status: 403,
    })
  })

  it('is not told disabled once their role changed, though AI is off', async () => {
    const { manager, property } = await hotel()
    expect(await readPage(manager, property)).toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    })
    during.read = () => setRole(manager, 'owner')

    await expect(readPage(manager, property)).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
  })
})

describe('a reader who changes while the recent rows are looked up', () => {
  /** A small Property whose newest rows the manager may open, so the read looks them up. */
  async function linkedSmallHotel() {
    const scope = await smallHotel()
    await inboxItems(scope.property, scope.seed, [1, 2, 3, 4])
    return scope
  }

  it('gets nothing once their role changed', async () => {
    const { manager, property } = await linkedSmallHotel()
    during.resolution = () => setRole(manager, 'member')

    await expect(readPage(manager, property)).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
    expect(during.resolutions).toBe(1)
  })

  it('gets nothing once their grant on the Property was revoked', async () => {
    const { manager, property } = await linkedSmallHotel()
    during.resolution = () => revokeGrant(property, manager)

    // The read's own final gate, after the lookup, refuses it.
    await expect(readPage(manager, property)).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
    expect(during.resolutions).toBe(1)
  })
})

describe('a recent row whose source moves while its link is looked up', () => {
  it('reads the membership once more and answers what stands now', async () => {
    const { admin, property, seed } = await smallHotel()
    const items = await inboxItems(property, seed, [1, 2, 3, 4])
    during.resolution = async (count) => {
      if (count === 1) await expire(property, seed, 1)
    }

    const page = recent(await readPage(admin, property))

    expect(during.resolutions).toBe(2)
    expect(page).toMatchObject({ allReviewCount: 3, latestReviewCount: 3 })
    expect(linksOf(page)).toEqual([items.get(4), items.get(2), items.get(3)])
  })

  it('answers scope_changed, and nothing else, when it moves again', async () => {
    const { admin, property, seed } = await smallHotel()
    await inboxItems(property, seed, [1, 2, 3, 4])
    // Comment 1 moves under the first read; comment 2, still linked, under the second.
    const moves = [1, 2]
    during.resolution = (count) => expire(property, seed, moves[count - 1] ?? 0)

    expect(await readPage(admin, property)).toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'failed',
      reason: 'scope_changed',
    })
    expect(during.resolutions).toBe(2)
  })

  it('reads nothing again for a row it could not link', async () => {
    const { admin, property, seed } = await smallHotel()
    const items = await inboxItems(property, seed, [1, 2])
    // The rating without words is among the newest three, but no Inbox item opens it.
    during.resolution = () => expire(property, seed, 4)

    const page = recent(await readPage(admin, property))

    expect(during.resolutions).toBe(1)
    expect(page).toMatchObject({ allReviewCount: 4, latestReviewCount: 2 })
    expect(linksOf(page)).toEqual([items.get(1), items.get(2)])
  })
})
