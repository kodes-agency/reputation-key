// Guest Voice's details, opened as signed-in members over PostgreSQL from the targets the
// page drew, with the real tenant resolution, execution policy, analysis stores, Review
// population and Inbox reads. The page test's two seams are wrapped here too, never
// replaced: after the read's own final gate, and before each link resolution.

import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as ReadContextModule from '#/contexts/ai/guest-voice/get-read-context.server'
import type * as ResolveModule from '#/contexts/ai/guest-voice/guest-voice-v2-resolve.server'
import type { ReviewUrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'
import {
  setupServerFunctionHarness,
  type TestMember,
  type TestProperty,
} from '#/shared/testing/server-function-harness'
import { REVIEW_SEED_TABLES } from '#/shared/testing/server-function-review-seeds'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceConcernDetail,
  type GuestVoiceConcernSummary,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceIssueDetail,
  type GuestVoicePageRead,
} from '../guest-voice/contracts'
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
import { getGuestVoiceDetailFn, getGuestVoiceInboxFn } from './guest-voice-details'
import { getGuestVoiceV2Fn } from './guest-voice-v2'

const NOW = new Date('2026-10-30T10:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
const RANGE = '30d'
/** Dates for requests the server refuses before it compares them with the page's. */
const ANY_BOUNDS = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-30' } as const
/** Invented words, never a guest's, that no detail may carry. */
const REVIEW_WORDS = 'Synthetic words no detail shows'
const NOT_FOUND = { contract: GUEST_VOICE_CONTRACT, status: 'not_found' } as const
const REFRESH = { contract: GUEST_VOICE_CONTRACT, status: 'refresh_required' } as const

const harness = setupServerFunctionHarness({
  clock: () => NOW,
  cleanupTables: REVIEW_SEED_TABLES,
})
const seedAi = useAiSeeds(GOOGLE_LOCATION_PRIMARY_RESOURCE)

// Registered after the seeds' own hook, so it runs first: replies and Inbox items hold
// the reviews the seed's teardown deletes.
const seededOrganizations = new Set<string>()
afterEach(async () => {
  during.read = null
  during.resolution = null
  during.resolutions = 0
  const organizations = [[...seededOrganizations]]
  await harness
    .pool()
    .query(`DELETE FROM replies WHERE organization_id = ANY($1)`, organizations)
  await harness
    .pool()
    .query(`DELETE FROM inbox_items WHERE organization_id = ANY($1)`, organizations)
  seededOrganizations.clear()
})

/** Midday UTC, this many days before the harness clock. */
const daysAgo = (days: number) => new Date(Date.UTC(2026, 9, 30, 16) - days * DAY_MS)
/** The Property-local day of `daysAgo(days)`: midday UTC is the same day in New York. */
const localDay = (days: number) => daysAgo(days).toISOString().slice(0, 10)

const AIR_CONDITIONING = mentionOf({
  topic: 'facilities_equipment',
  polarity: 'negative',
  thing: 'air conditioning',
  issue: 'not working',
})
const COLD_BREAKFAST = mentionOf({
  topic: 'food_drink',
  polarity: 'negative',
  thing: 'breakfast',
  issue: 'cold',
})
/** A complaint about a team member the guest named. */
const NAMED_COMPLAINT = mentionOf({
  topic: 'staff_service',
  polarity: 'negative',
  thing: 'front desk',
  issue: 'rude',
  namesPerson: 'team_member',
})

const review = (
  index: number,
  rating: SeededReview['rating'],
  fields: Partial<SeededReview> = {},
): SeededReview => ({
  index,
  rating,
  reviewedAt: daysAgo(index),
  sentiment: 'negative',
  text: REVIEW_WORDS,
  ...fields,
})

const reported = (
  index: number,
  urgentReason: ReviewUrgentReasonV3,
  mentions: SeededReview['mentions'],
  rating: SeededReview['rating'] = 1,
) => review(index, rating, { attention: 'urgent', urgentReason, mentions })

const BREAKFAST_REPORT = reported(5, 'health', [COLD_BREAKFAST])
const NAMED_REPORT = reported(7, 'safety', [NAMED_COMPLAINT])

/**
 * Fourteen comments. Four complain of the air conditioning; four are serious reports in
 * three groups: health with the cold breakfast (5), health alone (6 and 8) and safety with
 * a complaint that names a team member (7).
 */
const REVIEWS: readonly SeededReview[] = [
  ...[1, 2, 3, 4].map((index) =>
    review(index, 2, { attention: 'high', mentions: [AIR_CONDITIONING] }),
  ),
  BREAKFAST_REPORT,
  reported(6, 'health', []),
  NAMED_REPORT,
  reported(8, 'health', [], 2),
  ...[9, 10, 11, 12, 13, 14].map((index) =>
    review(index, 4, { sentiment: 'neutral', mentions: [] }),
  ),
]

async function hotel() {
  const organization = await harness.seedOrganization()
  const admin = await harness.seedMember(organization, 'AccountAdmin')
  const manager = await harness.seedMember(organization, 'PropertyManager')
  const property = await harness.seedProperty(organization)
  await harness.grantProperty(manager, property)
  return { organization, admin, manager, property }
}

/** Every review analysed, and every one open in the Inbox unless a test takes it away. */
async function analysedHotel() {
  const scope = await hotel()
  const seed = await seedAi(scope.property)
  await seed.setUp()
  for (const each of REVIEWS) await seed.addReview(each)
  await seed.seal()
  const items = await inboxItems(scope.property, seed)
  return { ...scope, seed, items }
}

async function inboxItems(property: TestProperty, seed: AiSeed) {
  seededOrganizations.add(property.organizationId)
  const items = new Map<number, string>()
  for (const { index } of REVIEWS) {
    const item = await harness.seedInboxItem({ review: sourceOf(property, seed, index) })
    items.set(index, item.id)
  }
  return items
}

const sourceOf = (property: TestProperty, seed: AiSeed, index: number) => ({
  id: seededReviewId(seed.ids, index),
  organizationId: property.organizationId,
  propertyId: property.id,
})

/** The link a detail gives for a seeded review: its item, its local day and its stars. */
function exampleOf(items: ReadonlyMap<number, string>, index: number) {
  return {
    inboxItemId: items.get(index),
    localDate: localDay(index),
    rating: REVIEWS[index - 1]?.rating,
  }
}

/** The review's words expire now, as Review's retention leaves them. */
const expire = (property: TestProperty, seed: AiSeed, index: number) =>
  harness.pool().query(
    `UPDATE review_source_contents SET content_expires_at = now() - interval '1 minute'
        WHERE organization_id = $1 AND review_id = $2`,
    [property.organizationId, seededReviewId(seed.ids, index)],
  )

const revokeGrant = (property: TestProperty, member: TestMember) =>
  harness.pool().query(
    `DELETE FROM property_access_grant
        WHERE organization_id = $1 AND property_id = $2 AND user_id = $3`,
    [property.organizationId, property.id, member.userId],
  )

const setRole = (member: TestMember, role: string) =>
  harness
    .pool()
    .query(`UPDATE member SET role = $1 WHERE id = $2`, [role, member.memberId])

/** Anything of a review a detail may never carry: its words, its id or a quote's parts. */
function leaks(read: unknown, seed: AiSeed): string[] {
  const wire = JSON.stringify(read)
  const reviewIds = REVIEWS.map(({ index }) => seededReviewId(seed.ids, index))
  return [
    REVIEW_WORDS,
    ...reviewIds,
    '"quote"',
    '"sentenceRanges"',
    '"sentences"',
  ].filter((needle) => wire.includes(needle))
}

type Bounds = Readonly<{ startLocalDate: string; endLocalDate: string }>

const readPage = (caller: TestMember, property: TestProperty) =>
  harness.callAs(
    caller,
    () =>
      getGuestVoiceV2Fn({
        data: {
          propertyId: property.id,
          range: RANGE,
          contract: GUEST_VOICE_CONTRACT,
        } as never,
      }) as Promise<GuestVoicePageRead>,
  )

const readDetail = (
  caller: TestMember | null,
  property: TestProperty,
  bounds: Bounds,
  target: unknown,
  fields: Readonly<Record<string, unknown>> = {},
) =>
  harness.callAs(
    caller,
    () =>
      getGuestVoiceDetailFn({
        data: {
          propertyId: property.id,
          range: RANGE,
          ...bounds,
          target,
          contract: GUEST_VOICE_CONTRACT,
          ...fields,
        } as never,
      }) as Promise<GuestVoiceDetailResult>,
  )

function boundsOf(page: GuestVoicePageRead): Bounds {
  if (!('coverage' in page)) throw new Error(`expected a period, got ${page.status}`)
  const { startLocalDate, endLocalDate } = page.coverage.selected
  return { startLocalDate, endLocalDate }
}

/** The page's serious-report group for a reason, with an issue or without one. */
function concernOf(
  page: GuestVoicePageRead,
  reason: ReviewUrgentReasonV3,
  withIssue: boolean,
): GuestVoiceConcernSummary {
  if (page.status !== 'ready')
    throw new Error(`expected the full page, got ${page.status}`)
  const group = [
    ...page.seriousConcerns.items,
    ...page.seriousConcerns.additionalItems,
  ].find((each) => each.urgentReason === reason && (each.issueId !== null) === withIssue)
  if (!group) throw new Error(`the page drew no ${reason} group`)
  return group
}

const targetOf = (group: GuestVoiceConcernSummary): GuestVoiceDetailTarget => ({
  kind: 'concern',
  issueId: group.issueId,
  reason: group.urgentReason,
})

/** The page's dates and one of its serious-report groups, as a drawer opens it. */
async function pageTarget(
  caller: TestMember,
  property: TestProperty,
  reason: ReviewUrgentReasonV3,
  withIssue: boolean,
) {
  const page = await readPage(caller, property)
  const group = concernOf(page, reason, withIssue)
  return { bounds: boundsOf(page), group, target: targetOf(group) }
}

function concernDrawer(result: GuestVoiceDetailResult): GuestVoiceConcernDetail {
  if (result.status !== 'ready' || result.drawer.kind !== 'concern')
    throw new Error(`expected a serious report, got ${result.status}`)
  return result.drawer
}

function issueDrawer(result: GuestVoiceDetailResult): GuestVoiceIssueDetail {
  if (result.status !== 'ready' || result.drawer.kind !== 'issue')
    throw new Error(`expected an issue, got ${result.status}`)
  return result.drawer
}

function examplesOf(drawer: GuestVoiceConcernDetail | GuestVoiceIssueDetail) {
  if (drawer.evidence.access !== 'permitted') throw new Error('expected permitted links')
  return drawer.evidence.examples
}

async function airConditioning(property: TestProperty): Promise<GuestVoiceDetailTarget> {
  const { rows } = await harness.pool().query<{ id: string }>(
    `SELECT id FROM ai_property_issue_groups
        WHERE organization_id = $1 AND property_id = $2 AND topic = 'facilities_equipment'`,
    [property.organizationId, property.id],
  )
  const [group, ...others] = rows
  if (!group || others.length > 0) throw new Error('expected one air conditioning issue')
  return { kind: 'issue', issueId: group.id, sense: 'complaint' }
}

describe('getGuestVoiceDetailFn', () => {
  it('tells a tab from before the marker to reload, before anything is read', async () => {
    const { admin, property } = await hotel()
    during.read = async () => {
      throw new Error('a read ran for an unmarked request')
    }

    await expect(
      readDetail(admin, property, ANY_BOUNDS, randomConcern(), { contract: undefined }),
    ).rejects.toMatchObject({ code: 'stale_client', status: 409 })
  })

  it('answers disabled while AI is not enabled for the Property', async () => {
    const { admin, property } = await hotel()

    expect(await readDetail(admin, property, ANY_BOUNDS, randomConcern())).toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    })
  })

  it('opens each serious-report group the page drew, through to its Inbox items', async () => {
    const { admin, property, seed, items } = await analysedHotel()
    const page = await readPage(admin, property)
    const cases = [
      { reason: 'health', withIssue: true, members: [5] },
      { reason: 'health', withIssue: false, members: [6, 8] },
      { reason: 'safety', withIssue: true, members: [7] },
    ] as const

    for (const { reason, withIssue, members } of cases) {
      const group = concernOf(page, reason, withIssue)
      const result = await readDetail(admin, property, boundsOf(page), targetOf(group))
      const drawer = concernDrawer(result)

      expect(group.reviewCount).toBe(members.length)
      expect(drawer).toMatchObject({
        target: targetOf(group),
        title: group.title,
        issueName: group.issueName,
        topic: group.topic,
        reviewCount: members.length,
        lastReportedLocalDate: group.lastReportedLocalDate,
        liveEvidence: [],
      })
      // The newest report first; a name in the complaint takes away words, never a link.
      expect(examplesOf(drawer)).toEqual(members.map((index) => exampleOf(items, index)))
      expect(leaks(result, seed)).toEqual([])
    }
  })

  it('opens an issue through to its newest three items, with its whole count', async () => {
    const { admin, property, seed, items } = await analysedHotel()
    const page = await readPage(admin, property)

    const result = await readDetail(
      admin,
      property,
      boundsOf(page),
      await airConditioning(property),
    )

    const drawer = issueDrawer(result)
    expect(drawer).toMatchObject({ statistics: { reviewCount: 4 }, liveEvidence: [] })
    expect(examplesOf(drawer)).toEqual([1, 2, 3].map((index) => exampleOf(items, index)))
    expect(leaks(result, seed)).toEqual([])
  })

  it('paginates the four counted reviews, including a handled review, and rejects stale links', async () => {
    const { admin, property, seed, items } = await analysedHotel()
    const bounds = boundsOf(await readPage(admin, property))
    const target = await airConditioning(property)
    const drawer = issueDrawer(await readDetail(admin, property, bounds, target))
    if (!drawer.reviewSet) throw new Error('Missing matching review link')
    const { revision, range } = drawer.reviewSet
    await harness.seedReply(sourceOf(property, seed, 4), {
      status: 'published',
      authorUserId: admin.userId,
    })
    const page = (cursor?: { id: string; sourceDate: string }) =>
      harness.callAs(admin, () =>
        getGuestVoiceInboxFn({
          data: {
            contract: GUEST_VOICE_CONTRACT,
            propertyId: property.id,
            range,
            ...bounds,
            target,
            revision,
            limit: 2,
            cursor,
          },
        }),
      )
    const first = await page()
    expect(first?.totalCount).toBe(4)
    if (!first?.nextCursor) throw new Error('Missing next page')
    const second = await page({
      id: first.nextCursor.id,
      sourceDate: first.nextCursor.sourceDate.toISOString(),
    })
    expect(second?.nextCursor).toBeNull()
    expect(
      new Set([...first.items, ...(second?.items ?? [])].map((item) => item.id)),
    ).toEqual(new Set([1, 2, 3, 4].map((index) => items.get(index))))
    await expire(property, seed, 1)
    expect(await page()).toBeNull()
  })

  it('opens a topic with an exact Inbox link', async () => {
    const { admin, property, seed } = await analysedHotel()
    const page = await readPage(admin, property)

    const result = await readDetail(admin, property, boundsOf(page), {
      kind: 'topic',
      topic: 'facilities_equipment',
    })

    expect(result).toMatchObject({
      contract: GUEST_VOICE_CONTRACT,
      status: 'ready',
      drawer: {
        kind: 'topic',
        topic: 'facilities_equipment',
        reviewSet: { range: RANGE, revision: expect.any(String) },
      },
    })
    // Only a refused Inbox search is said; a reader who may search sees the shape unchanged.
    expect(result).not.toHaveProperty('inboxSearch')
    expect(leaks(result, seed)).toEqual([])
  })

  it('keeps the drawer, link and all, after a reply and at Low priority', async () => {
    const { admin, property, seed, items } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'health', true)
    const before = await readDetail(admin, property, bounds, target)

    await harness.seedReply(sourceOf(property, seed, 5), {
      status: 'published',
      authorUserId: admin.userId,
    })
    const replied = await readDetail(admin, property, bounds, target)
    await harness.pool().query(
      `UPDATE inbox_items SET manager_priority = 'low', manager_priority_set_by = $2,
            manager_priority_set_at = now() WHERE id = $1`,
      [items.get(5), admin.userId],
    )
    const lowered = await readDetail(admin, property, bounds, target)

    expect(examplesOf(concernDrawer(before))).toEqual([exampleOf(items, 5)])
    expect(replied).toEqual(before)
    expect(lowered).toEqual(before)
  })

  it('loses the link, never the count, once the Inbox no longer opens the item', async () => {
    const { admin, property, items } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'health', true)
    await harness.pool().query(`DELETE FROM inbox_items WHERE id = $1`, [items.get(5)])

    const drawer = concernDrawer(await readDetail(admin, property, bounds, target))

    expect(drawer.reviewCount).toBe(1)
    expect(examplesOf(drawer)).toEqual([])
  })

  it('counts out a genuinely edited report until it is assessed again', async () => {
    const { admin, property, seed, items } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'health', true)
    const edit = {
      ...BREAKFAST_REPORT,
      sequence: 15,
      sourceRevision: 2,
      text: 'Other synthetic words',
    }

    await seed.editReview(edit)
    const pending = await readDetail(admin, property, bounds, target)
    await seed.settle(edit)
    const assessed = concernDrawer(await readDetail(admin, property, bounds, target))

    expect(pending).toEqual(NOT_FOUND)
    expect(assessed).toMatchObject({ target, reviewCount: 1 })
    expect(examplesOf(assessed)).toEqual([exampleOf(items, 5)])
  })

  it('keeps membership, metadata and link through a reanalysis of the same words', async () => {
    const { admin, property, seed } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'health', true)
    const before = await readDetail(admin, property, bounds, target)

    await seed.reanalyze({ ...BREAKFAST_REPORT, sequence: 15 })

    expect(await readDetail(admin, property, bounds, target)).toEqual(before)
  })

  it('moves a report to its reason alone once the named complaint is removed, link and all', async () => {
    const { admin, property, seed, items } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'safety', true)
    const named = concernDrawer(await readDetail(admin, property, bounds, target))

    await seed.reanalyze({ ...NAMED_REPORT, sequence: 15, mentions: [] })
    const gone = await readDetail(admin, property, bounds, target)
    const alone = concernDrawer(
      await readDetail(admin, property, bounds, {
        kind: 'concern',
        issueId: null,
        reason: 'safety',
      }),
    )

    expect(examplesOf(named)).toEqual([exampleOf(items, 7)])
    expect(gone).toEqual(NOT_FOUND)
    expect(alone).toMatchObject({ issueName: null, reviewCount: 1 })
    expect(examplesOf(alone)).toEqual([exampleOf(items, 7)])
  })

  it('asks for a refresh when the window is not the one the page draws', async () => {
    const { admin, property } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'health', true)

    expect(
      await readDetail(
        admin,
        property,
        { ...bounds, startLocalDate: '2026-09-01' },
        target,
      ),
    ).toEqual(REFRESH)
  })

  it('answers not found for an issue the Property does not have', async () => {
    const { admin, property } = await analysedHotel()
    const { bounds } = await pageTarget(admin, property, 'health', true)

    expect(
      await readDetail(admin, property, bounds, {
        kind: 'issue',
        issueId: randomUUID(),
        sense: 'complaint',
      }),
    ).toEqual(NOT_FOUND)
  })

  it('reads for a PropertyManager the Property was granted to', async () => {
    const { manager, property } = await analysedHotel()
    const { bounds, target } = await pageTarget(manager, property, 'health', true)

    expect(
      concernDrawer(await readDetail(manager, property, bounds, target)).reviewCount,
    ).toBe(1)
  })

  it('refuses a PropertyManager the Property was not granted to', async () => {
    const { organization, property } = await analysedHotel()
    const outsider = await harness.seedMember(organization, 'PropertyManager')

    await expect(
      readDetail(outsider, property, ANY_BOUNDS, randomConcern()),
    ).rejects.toMatchObject({ code: 'scope_denied', status: 403 })
  })

  it('refuses a member whose role has no beta manager access', async () => {
    const { organization, property } = await analysedHotel()
    const member = await harness.seedMember(organization, 'Member')

    await expect(
      readDetail(member, property, ANY_BOUNDS, randomConcern()),
    ).rejects.toMatchObject({ code: 'beta_role_inactive' })
  })

  it('refuses a caller with no session', async () => {
    const { property } = await analysedHotel()

    await expect(
      readDetail(null, property, ANY_BOUNDS, randomConcern()),
    ).rejects.toMatchObject({ code: 'unauthorized', status: 401 })
  })

  it('gives an AccountAdmin of another Organization nothing of this Property', async () => {
    const { property } = await analysedHotel()
    const elsewhere = await harness.seedOrganization()
    const otherAdmin = await harness.seedMember(elsewhere, 'AccountAdmin')

    expect(await readDetail(otherAdmin, property, ANY_BOUNDS, randomConcern())).toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    })
  })

  it.each([
    [
      'an Organization id',
      { organizationId: 'org-1' },
      /Unrecognized key|unrecognized_keys/,
    ],
    ['an impossible date', { startLocalDate: '2026-02-30' }, /startLocalDate/],
    [
      'a malformed issue id',
      { target: { kind: 'issue', issueId: 'bad', sense: 'praise' } },
      /issueId/,
    ],
    ['an unknown target', { target: { kind: 'room' } }, /target/],
  ])('refuses %s', async (_name, fields, message) => {
    const { admin, property } = await hotel()

    await expect(
      readDetail(admin, property, ANY_BOUNDS, randomConcern(), fields),
    ).rejects.toThrow(message)
  })
})

describe('a reader who changes while a detail is read', () => {
  it('gets nothing once their grant on the Property was revoked', async () => {
    const { manager, property } = await analysedHotel()
    const { bounds, target } = await pageTarget(manager, property, 'health', true)
    during.read = () => revokeGrant(property, manager)

    await expect(readDetail(manager, property, bounds, target)).rejects.toMatchObject({
      code: 'scope_denied',
      status: 403,
    })
    during.read = null
    await expect(readDetail(manager, property, bounds, target)).rejects.toMatchObject({
      code: 'scope_denied',
      status: 403,
    })
  })

  it('gets nothing once their role changed', async () => {
    const { manager, property } = await analysedHotel()
    const { bounds, target } = await pageTarget(manager, property, 'health', true)
    during.read = () => setRole(manager, 'member')

    await expect(readDetail(manager, property, bounds, target)).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
  })

  it('is not told disabled once their role changed, though AI is off', async () => {
    const { manager, property } = await hotel()
    expect(await readDetail(manager, property, ANY_BOUNDS, randomConcern())).toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    })
    during.read = () => setRole(manager, 'owner')

    await expect(
      readDetail(manager, property, ANY_BOUNDS, randomConcern()),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 })
  })
})

describe('a reader who changes while a detail’s links are looked up', () => {
  it('gets nothing once their grant on the Property was revoked', async () => {
    const { manager, property } = await analysedHotel()
    const { bounds, target } = await pageTarget(manager, property, 'health', true)
    during.resolution = () => revokeGrant(property, manager)

    // The read's own final gate, after the lookup, refuses it.
    await expect(readDetail(manager, property, bounds, target)).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
    expect(during.resolutions).toBe(1)
  })

  it('gets nothing once their role changed', async () => {
    const { manager, property } = await analysedHotel()
    const { bounds, target } = await pageTarget(manager, property, 'health', true)
    during.resolution = () => setRole(manager, 'member')

    await expect(readDetail(manager, property, bounds, target)).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
    expect(during.resolutions).toBe(1)
  })

  it('gets nothing once their session ended', async () => {
    const { manager, property } = await analysedHotel()
    const { bounds, target } = await pageTarget(manager, property, 'health', true)
    during.resolution = () =>
      harness.pool().query(`DELETE FROM session WHERE "userId" = $1`, [manager.userId])

    await expect(readDetail(manager, property, bounds, target)).rejects.toMatchObject({
      code: 'unauthorized',
      status: 401,
    })
    expect(during.resolutions).toBe(1)
  })
})

describe('a member whose source moves while its link is looked up', () => {
  it('asks the open target to refresh once, and then finds it gone', async () => {
    const { admin, property, seed } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'health', true)
    during.resolution = () => expire(property, seed, 5)

    const moved = await readDetail(admin, property, bounds, target)
    during.resolution = null
    const after = await readDetail(admin, property, bounds, target)

    expect(moved).toEqual(REFRESH)
    expect(after).toEqual(NOT_FOUND)
    expect(during.resolutions).toBe(1)
  })

  it('asks again on a repeated move, once per request, until the group is gone', async () => {
    const { admin, property, seed } = await analysedHotel()
    const { bounds, target } = await pageTarget(admin, property, 'health', false)
    // Report 6 moves under the first request; report 8, the last one left, under the second.
    const moves = [6, 8]
    during.resolution = (count) => expire(property, seed, moves[count - 1] ?? 0)

    const first = await readDetail(admin, property, bounds, target)
    const second = await readDetail(admin, property, bounds, target)
    const third = await readDetail(admin, property, bounds, target)

    expect([first, second, third]).toEqual([REFRESH, REFRESH, NOT_FOUND])
    expect(during.resolutions).toBe(2)
  })
})

/** A concern target, for requests that never reach it. */
function randomConcern(): GuestVoiceDetailTarget {
  return { kind: 'concern', issueId: randomUUID(), reason: 'health' }
}
