// Reviews that carry a v3 analysis, for the specs that follow Guest voice 2.0 and the
// Inbox's reading of a review.
//
// The rows are written by the seed the integration suites use, through the product's own
// output and aggregate stores (`ai-v3-seed.test-fixtures.ts`), into a Property this fixture makes in the
// e2e Organization the way every other spec makes one. The stack's web and worker then
// serve and notify as they would for a Property whose reviews were analysed. No provider is
// called and no guest's words exist: only ids, stars, topics and sentence numbers.
//
// The fixture also makes the people the journeys need: a PropertyManager with a grant on
// the Property (no Staff rows, as in the real product) who is also its responsible manager,
// which is who an Urgent alert is for.
//
// The seed's graph is loaded with tsx rather than by Playwright's loader (see
// `ai-v3-seed-factory.ts` for why).
//
// The seed moves the shared AI execution controls to "enabled" and puts them back as it
// found them, so one spec file holds the fixture for all of its tests (serial, one worker)
// and two files that use it must not run at the same moment. A fixture that fails half way
// through its own set-up still puts them back.
//
// Below the fixture: the scenarios the Guest voice specs share, and the browser tools they
// read time and traffic with (a paused page clock, a count of the reads that name a
// Property, the tab's visibility).
import { randomUUID } from 'node:crypto'
import type { Page, Request, Response } from '@playwright/test'
import { expect } from '@playwright/test'
import { tsImport } from 'tsx/esm/api'
import type {
  SeededIds,
  SeededReview,
} from '../../src/contexts/ai/analysis/ai-v3-seed.test-fixtures'
import type { ReviewAnalysisMentionV3 } from '../../src/contexts/ai/domain/types'
import { testEnvironment } from '../../src/shared/testing/test-environment'
import type * as SeedFactory from './ai-v3-seed-factory'
import { cleanupE2eData } from './fixture-cleanup'
import { dbQuery, e2eRunId } from './fixture-db'
import { seedMemberUserWithGrant, seedProperty } from './fixture-seeds'
import { seedReviewInboxItemWithCycle } from './fixture-inbox-seeds'

const TEST_ENV = testEnvironment()
const DAY_MS = 24 * 60 * 60 * 1000
const REVIEW_HOUR_UTC = 16

let factory: Promise<typeof SeedFactory> | undefined

function seedFactory(): Promise<typeof SeedFactory> {
  factory ??= tsImport('./ai-v3-seed-factory.ts', import.meta.url) as Promise<
    typeof SeedFactory
  >
  return factory
}

/** Midday UTC, this many days ago: the same calendar day in the Property's New York time. */
export function daysAgo(days: number): Date {
  const now = new Date()
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), REVIEW_HOUR_UTC) -
      days * DAY_MS,
  )
}

export type V3Fixture = Readonly<{
  organizationId: string
  propertyId: string
  manager: Readonly<{ userId: string; email: string; password: string }>
  seed: SeedFactory.OpenV3Seed['seed']
  /** The id of the review the seed made at this index. */
  reviewIdOf: (index: number) => string
  /** An Inbox item for a seeded review, reachable from the product; returns its id. */
  openInboxItem: (index: number) => Promise<string>
  /** Takes the manager's grant on the Property away, as an Account Admin's revoke does. */
  revokeManagerAccess: () => Promise<void>
  /** Removes the AI rows, the Inbox items, the people and the Property this fixture made. */
  tearDown: () => Promise<void>
}>

export async function setUpV3Fixture(input: {
  organizationId: string
  /** A spec's cleanup prefix: every row the fixture names starts with it. */
  prefix: string
  label: string
}): Promise<V3Fixture> {
  const { organizationId, prefix, label } = input
  const slug = `${prefix}${label}-${e2eRunId}`
  const { propertyId } = await seedProperty({
    organizationId,
    name: `E2E ${label} Property`,
    slug,
  })
  const manager = await seedMemberUserWithGrant({
    organizationId,
    propertyId,
    email: `${slug}-manager@example.com`,
    name: 'E2E v3 Manager',
    role: 'admin',
  })
  // The Property's responsible manager is who its review notices are for; without one
  // they go to the Organization's AccountAdmins instead.
  await dbQuery(
    `INSERT INTO property_responsible_managers
       (organization_id, property_id, user_id, effective_from, created_by)
     VALUES ($1, $2::uuid, $3, now() - interval '1 hour', 'e2e-fixture')`,
    [organizationId, propertyId, manager.userId],
  )

  // Eight hex characters: ids made for reviews and operations start with them.
  const ids: SeededIds = {
    organizationId,
    propertyId,
    idPrefix: randomUUID().slice(0, 8),
  }
  const { openV3Seed, seededReviewId } = await seedFactory()
  const { seed, close } = openV3Seed(TEST_ENV.DATABASE_URL, ids)
  try {
    await seed.setUp()
  } catch (error) {
    // The controls may already have moved: put them back before reporting the failure.
    try {
      await seed.tearDown()
    } finally {
      await close()
      await cleanupE2eData({ organizationId, prefix })
    }
    throw error
  }

  return {
    organizationId,
    propertyId,
    manager,
    seed,
    reviewIdOf: (index) => seededReviewId(ids, index),
    openInboxItem: async (index) =>
      (
        await seedReviewInboxItemWithCycle({
          organizationId,
          propertyId,
          reviewId: seededReviewId(ids, index),
        })
      ).inboxItemId,
    revokeManagerAccess: async () => {
      await dbQuery(
        `UPDATE property_access_grant
            SET revoked_at = now(), revoke_reason = 'superseded'
          WHERE organization_id = $1 AND property_id = $2::uuid AND user_id = $3
            AND revoked_at IS NULL`,
        [organizationId, propertyId, manager.userId],
      )
    },
    tearDown: async () => {
      // Replies hold their reviews up; a journey may have left one.
      await dbQuery(
        `DELETE FROM replies
          WHERE organization_id = $1
            AND review_id IN (SELECT id FROM reviews WHERE property_id = $2::uuid)`,
        [organizationId, propertyId],
      )
      // The Inbox first: its rows hold the reviews up, and the reviews hold up the AI rows.
      await dbQuery(
        'DELETE FROM inbox_items WHERE organization_id = $1 AND property_id = $2',
        [organizationId, propertyId],
      )
      try {
        await seed.tearDown()
      } finally {
        await close()
      }
      await cleanupE2eData({ organizationId, prefix })
    },
  }
}

/** Six dated comments, including a concern below the pattern eligibility threshold. */
export async function seedSmallCheckIn(fixture: V3Fixture): Promise<void> {
  for (let index = 101; index <= 106; index += 1) {
    await fixture.seed.addReview({
      index,
      rating: index === 101 ? 1 : 4,
      reviewedAt: daysAgo(index - 100),
      sentiment: index === 101 ? 'negative' : 'positive',
      attention: index === 101 ? 'urgent' : 'low',
      urgentReason: index === 101 ? 'health' : undefined,
      mentions:
        index === 101
          ? [
              {
                topic: 'cleanliness',
                polarity: 'negative',
                strength: 'strong',
                thing: 'room',
                issue: 'reported mould',
                sentences: [1],
                namesPerson: null,
              },
            ]
          : [],
    })
  }
  await fixture.seed.seal()
}

// ── Shared Guest voice scenarios ──────────────────────────────────────────────────────

/** A mention, filled in with the usual defaults. */
export function mentionOf(
  fields: Pick<ReviewAnalysisMentionV3, 'topic' | 'polarity'> &
    Partial<ReviewAnalysisMentionV3>,
): ReviewAnalysisMentionV3 {
  return {
    strength: 'clear',
    thing: null,
    issue: null,
    sentences: [1],
    namesPerson: null,
    ...fields,
  }
}

export const AIR_CONDITIONING_COMPLAINT = mentionOf({
  topic: 'facilities_equipment',
  polarity: 'negative',
  thing: 'air conditioning',
  issue: 'not working',
})

export const FRESH_BREAKFAST = mentionOf({
  topic: 'food_drink',
  polarity: 'positive',
  thing: 'breakfast',
  issue: 'fresh',
})

/** Comments with no finding, so a Property holds enough comments to look for patterns. */
export async function seedQuietComments(
  fixture: V3Fixture,
  indexes: readonly number[],
): Promise<void> {
  for (const index of indexes) {
    await fixture.seed.addReview({
      index,
      rating: 4,
      reviewedAt: daysAgo(3 + (index % 20)),
      sentiment: 'neutral',
      mentions: [],
    })
  }
}

/** The owner's first journey: one assessed comment reporting a health risk, no issue. */
export const LONE_CONCERN = 201

export async function seedLoneHealthConcern(fixture: V3Fixture): Promise<void> {
  await fixture.seed.addReview({
    index: LONE_CONCERN,
    rating: 2,
    reviewedAt: daysAgo(2),
    sentiment: 'negative',
    attention: 'urgent',
    urgentReason: 'health',
    mentions: [],
  })
  await fixture.seed.seal()
}

/**
 * The owner's second journey: twelve comments of which one is assessed and eleven could
 * not be (settled without a result), and four ratings with no words. The assessed one
 * praises nothing.
 */
export const MOSTLY_UNAVAILABLE = {
  assessed: 301,
  unavailable: [302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312],
  ratingsOnly: [321, 322, 323, 324],
} as const

export async function seedMostlyUnavailable(fixture: V3Fixture): Promise<void> {
  const { seed } = fixture
  await seed.addReview({
    index: MOSTLY_UNAVAILABLE.assessed,
    rating: 3,
    reviewedAt: daysAgo(1),
    sentiment: 'negative',
    attention: 'low',
    mentions: [AIR_CONDITIONING_COMPLAINT],
  })
  for (const index of MOSTLY_UNAVAILABLE.unavailable) {
    await seed.addExcludedReview({
      index,
      rating: index % 2 === 0 ? 5 : 2,
      reviewedAt: daysAgo(index - 300),
    })
  }
  for (const index of MOSTLY_UNAVAILABLE.ratingsOnly) {
    await seed.addRatingOnlyReview({ index, rating: 5, reviewedAt: daysAgo(index - 318) })
  }
  await seed.seal()
}

/** One serious report: its reason and the primary issue it names. */
type SeriousReport = Readonly<{
  index: number
  reason: 'safety' | 'health'
  thing: string
}>

const SERIOUS_THINGS = [
  'balcony railing',
  'stair carpet',
  'pool gate',
  'fire door',
  'shower floor',
  'kitchen hygiene',
  'bed linen',
  'tap water',
  'smoke alarm',
  'window latch',
  'gas smell',
] as const

/**
 * Eleven serious-report groups, each its own reason and primary issue, and a twelfth
 * report in the first group: twelve reports, eleven groups. The first group is the only
 * one with two reports; the eleventh is the one beyond the first ten.
 */
export const SERIOUS_REPORTS: readonly SeriousReport[] = [
  ...SERIOUS_THINGS.map((thing, position) => ({
    index: 401 + position,
    reason: position % 2 === 0 ? ('safety' as const) : ('health' as const),
    thing,
  })),
  { index: 412, reason: 'safety', thing: SERIOUS_THINGS[0] },
]

export async function seedSeriousReportGroups(fixture: V3Fixture): Promise<void> {
  for (const report of SERIOUS_REPORTS) {
    await fixture.seed.addReview({
      index: report.index,
      rating: 1,
      // Unique days put the single-report groups in a known order, independent
      // of the generated issue IDs. The two-report group always comes first.
      reviewedAt: daysAgo(report.index - 400),
      sentiment: 'negative',
      attention: 'urgent',
      urgentReason: report.reason,
      mentions: [
        mentionOf({
          topic: report.reason === 'safety' ? 'safety' : 'cleanliness',
          polarity: 'negative',
          strength: 'strong',
          thing: report.thing,
          issue: report.reason === 'safety' ? 'unsafe' : 'unhygienic',
        }),
      ],
    })
  }
  await seedQuietComments(fixture, [430, 431, 432])
  await fixture.seed.seal()
}

/**
 * Words that must never reach Guest voice: a review whose staff mention names a person.
 * Its fresh-breakfast mention still counts, beside two other reviews that say the same.
 */
export const NAMED_REVIEW = 501
export const NAMED_REVIEW_WORDS = 'Ask for Desmond Quillfeather at breakfast, eggs fresh'
export const OTHER_BREAKFAST_WORDS = [
  'The breakfast pastries were baked that morning',
  'Fresh fruit at breakfast every single day',
] as const

export async function seedNamedPersonPraise(fixture: V3Fixture): Promise<void> {
  const { seed } = fixture
  await seed.addReview({
    index: NAMED_REVIEW,
    rating: 5,
    reviewedAt: daysAgo(2),
    sentiment: 'positive',
    text: NAMED_REVIEW_WORDS,
    mentions: [
      mentionOf({
        topic: 'staff_service',
        polarity: 'positive',
        strength: 'strong',
        namesPerson: 'team_member',
      }),
      FRESH_BREAKFAST,
    ],
  })
  for (const [offset, text] of OTHER_BREAKFAST_WORDS.entries()) {
    await seed.addReview({
      index: NAMED_REVIEW + 1 + offset,
      rating: 5,
      reviewedAt: daysAgo(4 + offset),
      sentiment: 'positive',
      text,
      mentions: [FRESH_BREAKFAST],
    })
  }
  await seedQuietComments(fixture, [510, 511, 512, 513, 514, 515, 516, 517, 518])
  await seed.seal()
}

/**
 * An import in progress: three assessed air conditioning complaints and three more
 * comments still at work, each of which will be a fourth, fifth and sixth complaint.
 */
export const IMPORT_ASSESSED = [601, 602, 603] as const
export const IMPORT_PENDING: readonly SeededReview[] = [604, 605, 606].map((index) => ({
  index,
  rating: 2,
  reviewedAt: daysAgo(index - 600),
  sentiment: 'negative',
  attention: 'high',
  mentions: [AIR_CONDITIONING_COMPLAINT],
}))

export async function seedImportInProgress(fixture: V3Fixture): Promise<void> {
  for (const index of IMPORT_ASSESSED) {
    await fixture.seed.addReview({
      index,
      rating: 2,
      reviewedAt: daysAgo(index - 590),
      sentiment: 'negative',
      attention: 'high',
      mentions: [AIR_CONDITIONING_COMPLAINT],
    })
  }
  await seedQuietComments(fixture, [620, 621, 622, 623, 624, 625, 626])
  for (const review of IMPORT_PENDING) await fixture.seed.addPendingReview(review)
  await fixture.seed.seal()
}

// ── Reading the page ──────────────────────────────────────────────────────────────────

/**
 * The coverage line the owner's examples spell out ("1 of 12 comments assessed · 11
 * unavailable"), as a pattern that also finds it inside a longer sentence. A count of
 * zero is left out.
 */
export function coverageLine(counts: {
  assessed: number
  total: number
  pending: number
  unavailable: number
}): RegExp {
  const { assessed, total, pending, unavailable } = counts
  const noun = total === 1 ? 'comment' : 'comments'
  const parts = [
    `${assessed} of ${total} ${noun} assessed`,
    pending > 0 ? `${pending} pending` : null,
    unavailable > 0 ? `${unavailable} unavailable` : null,
  ].filter((part) => part !== null)
  return new RegExp(parts.join(' · '), 'u')
}

/** Count starts and completions separately so a test can hold time during a slow read. */
export type PropertyReads = Readonly<{
  count: () => number
  finished: () => number
  stop: () => void
}>

export function watchPropertyReads(
  page: Page,
  propertyId: string,
  path?: string,
): PropertyReads {
  const started = new Set<Request>()
  let finished = 0
  const onRequest = (request: Request): void => {
    const { pathname } = new URL(request.url())
    if (path ? pathname !== path : !pathname.startsWith('/_server')) return
    if (
      request.url().includes(propertyId) ||
      (request.postData() ?? '').includes(propertyId)
    ) {
      started.add(request)
    }
  }
  const onFinished = (request: Request): void => {
    if (started.has(request)) finished += 1
  }
  page.on('request', onRequest)
  page.on('requestfinished', onFinished)
  return {
    count: () => started.size,
    finished: () => finished,
    stop: () => {
      page.off('request', onRequest)
      page.off('requestfinished', onFinished)
    },
  }
}

/** A page clock held still, moved only on purpose. */
export type HeldClock = Readonly<{
  /** Advance from the current instant, firing every timer due on the way. */
  advanceBy: (seconds: number) => Promise<void>
  /**
   * Retries an assertion while letting the page finish what is already running (a fetch,
   * a render, a zero-delay timer) without moving the clock past a scheduled check.
   */
  eventually: (assertion: () => Promise<void>) => Promise<void>
}>

const FLUSH_STEP_MS = 20

/**
 * Stops the page's clock where it is. Call `page.clock.install()` before the page loads
 * and this once the page shows what it read: from here on no timer fires unless the
 * test moves time.
 */
export async function holdPageClock(page: Page): Promise<HeldClock> {
  // A busy machine can let the clock run past the chosen instant before it stops. By then
  // it stands still, so the next try cannot miss.
  await expect(async () => {
    const now = await page.evaluate(() => Date.now())
    await page.clock.pauseAt(now + FLUSH_STEP_MS)
  }).toPass({ timeout: 15_000 })
  return {
    advanceBy: (seconds) => page.clock.runFor(seconds * 1000),
    eventually: async (assertion) => {
      await expect(async () => {
        await page.clock.runFor(FLUSH_STEP_MS)
        await assertion()
      }).toPass({ timeout: 15_000, intervals: [100] })
    },
  }
}

/** Says the tab was hidden or shown, as the browser does when a person switches tabs. */
export async function setTabVisibility(
  page: Page,
  visibilityState: DocumentVisibilityState,
): Promise<void> {
  await page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: state,
    })
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: state === 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  }, visibilityState)
}

/**
 * Everything the server sent the page from now on, as text: each document and each
 * server-function answer, read whole. A page can hold words it never draws (hydration
 * data, a prefetched detail); a check for withheld words reads this as well as the page.
 */
export type ResponseText = Readonly<{ all: () => Promise<string>; stop: () => void }>

export function watchResponseText(page: Page): ResponseText {
  const bodies: Promise<string>[] = []
  const onResponse = (response: Response): void => {
    const request = response.request()
    const isServerFn = new URL(response.url()).pathname.startsWith('/_server')
    if (!isServerFn && request.resourceType() !== 'document') return
    bodies.push(response.text().catch(() => ''))
  }
  page.on('response', onResponse)
  return {
    all: async () => (await Promise.all(bodies)).join('\n'),
    stop: () => page.off('response', onResponse),
  }
}

/** Fails when any of these words is drawn, held in the page, or was sent to it. */
export async function expectWordsWithheld(
  page: Page,
  traffic: ResponseText,
  words: readonly string[],
): Promise<void> {
  const drawn = await page.content()
  const sent = await traffic.all()
  for (const phrase of words) {
    expect(drawn, `the page holds "${phrase}"`).not.toContain(phrase)
    expect(sent, `the server sent "${phrase}" to the page`).not.toContain(phrase)
  }
}
