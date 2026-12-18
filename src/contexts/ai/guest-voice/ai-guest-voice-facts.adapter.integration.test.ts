import { replyScopeEffects } from '#/contexts/reputation/public-api'
// The Guest voice 2.0 read through the real stores (PostgreSQL): reviews that carry a v3
// analysis are written the way production writes them, then read back as the page's facts
// and, through the use case, as the page itself. Review's own count of the Property's
// reviews is the one thing stood in for. Every row is invented; no guest's words exist
// here, only ids, stars, topics and states. The interactive read's own cases are in
// ai-guest-voice-facts-interactive.adapter.integration.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { aiPropertyIssueGroups, properties } from '#/shared/db/schema'
import { getDb, type Database } from '#/shared/db'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import type { AiGuestVoiceFactsPort } from './ai-guest-voice-facts.port.server'
import { joinWindows } from './guest-voice-v2-join.server'
import { GUEST_VOICE_CONTRACT } from './contracts'
import {
  createReadGuestVoiceV2,
  type ReadGuestVoiceV2Dependencies,
} from './get-guest-voice.server'
import { createReadGuestVoiceDetail } from './get-detail.server'
import type { GuestVoiceLinkAccess } from './get-read-context.server'
import { createAiAuthorizationAdapter } from '../consent/ai-authorization.adapter.server'
import { createAiPropertyCalendarAdapter } from './ai-property-calendar.adapter.server'
import { createAiGuestVoiceFactsAdapter } from './ai-guest-voice-facts.adapter.server'
import { createPropertyProcessingProfileAdapter } from '../analysis/property-processing-profile.adapter.server'
import {
  createV3Seed,
  mentionOf,
  seededReviewId,
  type SeededReview,
} from '../analysis/ai-v3-seed.test-fixtures'

const IDS = {
  organizationId: 'ai-gv2-facts-test-org',
  propertyId: '77000000-0000-4000-8000-000000000001',
  idPrefix: '77000000',
} as const

const NOON = (month: number, day: number, year = 2026) =>
  new Date(Date.UTC(year, month - 1, day, 16, 0, 0))

const AIR_CONDITIONING = {
  topic: 'facilities_equipment',
  polarity: 'negative',
  thing: 'air conditioning',
  issue: 'not working',
  sentences: [2],
} as const

/** The table a mention's cited sentences live in; no interactive read may touch it. */
const SENTENCE_TABLE = 'ai_review_analysis_mention_sentences'

/** Ten invented reviews: nine in October, and one from the November before. */
const REVIEWS: readonly SeededReview[] = [
  ...[1, 2, 3].map((index): SeededReview => ({
    index,
    rating: 2,
    reviewedAt: NOON(10, 8 + index),
    sentiment: 'negative',
    attention: 'high',
    mentions: [mentionOf(AIR_CONDITIONING)],
  })),
  {
    index: 4,
    rating: 5,
    reviewedAt: NOON(10, 12),
    sentiment: 'positive',
    mentions: [
      mentionOf({
        topic: 'staff_service',
        polarity: 'positive',
        strength: 'strong',
        sentences: [1],
        namesPerson: 'team_member',
      }),
    ],
  },
  {
    index: 5,
    rating: 1,
    reviewedAt: NOON(10, 14),
    sentiment: 'negative',
    attention: 'urgent',
    urgentReason: 'safety',
    mentions: [
      mentionOf({
        topic: 'safety',
        polarity: 'negative',
        strength: 'strong',
        thing: 'balcony railing',
        issue: 'loose',
        sentences: [1, 2],
      }),
    ],
  },
  {
    index: 6,
    rating: 3,
    reviewedAt: NOON(10, 15),
    sentiment: 'neutral',
    mentions: [mentionOf({ topic: 'location_access', polarity: 'neutral' })],
  },
  { index: 7, rating: 4, reviewedAt: NOON(10, 16), sentiment: 'neutral', mentions: [] },
  {
    index: 8,
    rating: 2,
    reviewedAt: NOON(10, 17),
    sentiment: 'negative',
    mentions: [mentionOf({ ...AIR_CONDITIONING, sentences: [1] })],
  },
  {
    index: 9,
    rating: 3,
    reviewedAt: NOON(10, 18),
    sentiment: 'mixed',
    mentions: [
      mentionOf({ topic: 'staff_service', polarity: 'positive' }),
      mentionOf({ topic: 'staff_service', polarity: 'negative', issue: 'slow' }),
    ],
  },
  {
    index: 10,
    rating: 4,
    reviewedAt: NOON(11, 3, 2025),
    sentiment: 'positive',
    mentions: [
      mentionOf({
        topic: 'food_drink',
        polarity: 'positive',
        thing: 'breakfast',
        issue: 'fresh',
      }),
    ],
  },
]

/** A drizzle logger that keeps the text of every statement the code under test sends. */
function statementLog() {
  const statements: string[] = []
  return {
    statements,
    logger: {
      logQuery(query: string) {
        statements.push(query)
      },
    },
  }
}

describe.sequential('Guest voice 2.0 read through the real stores (PostgreSQL)', () => {
  const db: Database = getDb()
  const seed = createV3Seed(db, IDS)
  const facts = createAiGuestVoiceFactsAdapter(db)
  const scope = seed.scope

  beforeAll(async () => {
    await seed.setUp()
    for (const review of REVIEWS) await seed.addReview(review)
    await seed.seal()
  })

  afterAll(async () => {
    await seed.tearDown()
  })

  it('knows a Property has v3 analyses, and one without does not', async () => {
    await expect(facts.hasV3Analyses(scope)).resolves.toBe(true)
    await expect(
      facts.hasV3Analyses({
        ...scope,
        propertyId: propertyId(IDS.propertyId.replace(/1$/, '2')),
      }),
    ).resolves.toBe(false)
    await expect(facts.hasV3Analyses({ ...scope, reviewAnalysisEpoch: 2 })).resolves.toBe(
      false,
    )
  })

  it('reads the reviews of a period with their mentions and the issues those belong to', async () => {
    const read = await facts.readFacts(scope, {
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-31',
    })

    expect(read).not.toBeNull()
    if (read === null) return
    expect(read.coverage).toEqual({
      settledAnalysisCount: 10,
      expectedAnalysisCount: 10,
      awaitingAnalysisCount: 0,
    })
    expect(read.reviews.map((review) => review.reviewId)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => seededReviewId(IDS, index)),
    )
    // The stores write no v3 outcome for a review in a language the analysis cannot read.
    expect(read.unavailable).toEqual([])

    const first = read.reviews[0]
    expect(first).toMatchObject({
      sourceEpoch: 0,
      sourceRevision: 1,
      analysisSequence: 1,
      localDate: '2026-10-09',
      rating: 2,
      urgentReason: null,
    })
    expect(first?.mentions).toEqual([
      {
        mentionOrdinal: 0,
        topic: 'facilities_equipment',
        polarity: 'negative',
        strength: 'clear',
        thing: 'air conditioning',
        cause: 'not working',
        issueGroupId: expect.any(String),
        namesPerson: null,
      },
    ])
    // Three reviews name the same thing, so they name one issue.
    const groupOf = (index: number) =>
      read.reviews.find((review) => review.reviewId === seededReviewId(IDS, index))
        ?.mentions[0]?.issueGroupId
    expect(groupOf(2)).toBe(groupOf(1))
    expect(groupOf(8)).toBe(groupOf(1))
    expect(groupOf(5)).not.toBe(groupOf(1))

    const urgent = read.reviews.find((review) => review.urgentReason !== null)
    expect(urgent).toMatchObject({
      reviewId: seededReviewId(IDS, 5),
      urgentReason: 'safety',
    })
    const staff = read.reviews.find(
      (review) => review.reviewId === seededReviewId(IDS, 4),
    )
    expect(staff?.mentions[0]?.namesPerson).toBe('team_member')
    const empty = read.reviews.find(
      (review) => review.reviewId === seededReviewId(IDS, 7),
    )
    expect(empty?.mentions).toEqual([])

    expect(
      read.groups
        .map((group) => [
          group.topic,
          group.canonicalThing,
          group.displayName,
          group.hidden,
        ])
        .sort(),
    ).toEqual(
      [
        ['facilities_equipment', 'air conditioning', null, false],
        ['safety', 'balcony railing', null, false],
        ['staff_service', null, null, false],
        ['location_access', null, null, false],
        ['food_drink', 'breakfast', null, false],
      ].sort(),
    )
  })

  it('leaves out the reviews of other days, whole', async () => {
    const read = await facts.readFacts(scope, {
      startLocalDate: '2025-10-01',
      endLocalDate: '2025-12-31',
    })

    expect(read?.reviews.map((review) => review.reviewId)).toEqual([
      seededReviewId(IDS, 10),
    ])
    expect(read?.unavailable).toEqual([])
  })

  it('gives the interactive read the weekly facts of the same period, and no sentence', async () => {
    const period = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' }
    const comments = REVIEWS.map((review) => ({
      reviewId: seededReviewId(IDS, review.index),
      sourceRevision: 1,
      analysisSequence: review.index,
    }))
    const log = statementLog()
    const held = await holdTransaction({ logger: log.logger })
    const logged = createAiGuestVoiceFactsAdapter(held.db)
    try {
      const weekly = await logged.readFacts(scope, period)
      const interactive = await logged.readInteractiveFacts(scope, period, comments)

      if (interactive.status !== 'readable') throw new Error('expected readable facts')
      expect(interactive.coverage).toEqual(weekly?.coverage)
      expect(interactive.reviews).toEqual(weekly?.reviews)
      expect(interactive.unavailable).toEqual(weekly?.unavailable)
      expect(interactive.groups).toEqual(weekly?.groups)
      expect(new Set(interactive.outcomes.values())).toEqual(new Set(['recorded']))
      expect(interactive.retryRead).toBe('not_needed')
    } finally {
      await held.rollBack()
    }
    expect(log.statements.length).toBeGreaterThan(0)
    expect(log.statements.filter((text) => text.includes(SENTENCE_TABLE))).toEqual([])
    // The sentence read is gone from the port, not merely unused.
    expect(Object.keys(facts).sort()).toEqual([
      'hasV3Analyses',
      'readFacts',
      'readInteractiveFacts',
    ])
  })

  it('reads nothing of a Property that is not the reader’s', async () => {
    const read = await facts.readFacts(
      { ...scope, organizationId: organizationId('another-organization') },
      { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' },
    )

    expect(read).toBeNull()
  })

  it('shows a manager’s hiding and renaming on the issue', async () => {
    const before = await facts.readFacts(scope, {
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-31',
    })
    const airConditioning = before?.groups.find(
      (group) => group.canonicalThing === 'air conditioning',
    )
    if (airConditioning === undefined) throw new Error('the seed has no such issue')
    const issueScope = and(
      eq(aiPropertyIssueGroups.organizationId, IDS.organizationId),
      eq(aiPropertyIssueGroups.propertyId, IDS.propertyId),
      eq(aiPropertyIssueGroups.id, airConditioning.id),
    )
    await db
      .update(aiPropertyIssueGroups)
      .set({ displayName: 'Room AC', hiddenAt: new Date(), hiddenBy: 'a-manager' })
      .where(issueScope)
    const after = await facts.readFacts(scope, {
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-31',
    })
    await db
      .update(aiPropertyIssueGroups)
      .set({ displayName: null, hiddenAt: null, hiddenBy: null })
      .where(issueScope)

    expect(after?.groups.find((group) => group.id === airConditioning.id)).toMatchObject({
      displayName: 'Room AC',
      hidden: true,
    })
  })

  describe('as the page', () => {
    /** A reader without Inbox search: no lookup of an item may run. */
    const NO_SEARCH: GuestVoiceLinkAccess = {
      inboxSearch: async () => 'denied',
      readers: {
        inboxItemIds: async () => {
          throw new Error('no Inbox lookup without search')
        },
        currentSourceMembers: async () => {
          throw new Error('no source check without search')
        },
      },
    }

    function pageDependencies(
      pageFacts: Pick<AiGuestVoiceFactsPort, 'readInteractiveFacts'> = facts,
    ): ReadGuestVoiceV2Dependencies {
      // Review's count of the Property's reviews: every seeded review, with text, on its
      // day, each within the size the analysis reads.
      const population = REVIEWS.map((review) => ({
        reviewId: reviewId(seededReviewId(IDS, review.index)),
        sourceRevision: 1,
        analysisSequence: review.index,
        localDate: review.reviewedAt.toISOString().slice(0, 10),
        hasText: true,
        rating: review.rating,
        analysisSizeEligible: true,
      })).sort((left, right) => left.localDate.localeCompare(right.localDate))
      return {
        propertyAccess: async () => [],
        authorization: createAiAuthorizationAdapter(db),
        processingProfiles: createPropertyProcessingProfileAdapter(
          db,
          () => new Date(),
          replyScopeEffects,
        ),
        calendar: createAiPropertyCalendarAdapter(db),
        facts: pageFacts,
        reviewSources: {
          readTrendPopulation: async (request) => ({
            status: 'complete' as const,
            reviews: population.filter(
              (review) =>
                review.localDate >= request.startLocalDate &&
                review.localDate <= request.endLocalDate,
            ),
            hasEvidenceBeforeStart: false,
          }),
        },
        nowEpochMillis: () => Date.UTC(2026, 9, 25, 16, 0, 0),
        logger: { warn: () => undefined },
      }
    }
    function pageInput(range: 'auto' | '30d' = 'auto') {
      return {
        organizationId: organizationId(IDS.organizationId),
        propertyId: propertyId(IDS.propertyId),
        actor: buildTestAuthContext({
          organizationId: organizationId(IDS.organizationId),
          userId: userId('77000000-0000-4000-8000-0000000000aa'),
          role: 'AccountAdmin',
        }),
        range,
        links: NO_SEARCH,
      }
    }
    function readPage(range: 'auto' | '30d' = 'auto') {
      return createReadGuestVoiceV2(pageDependencies())(pageInput(range))
    }
    async function fullPage() {
      const page = await readPage('30d')
      if (page.status !== 'ready') throw new Error(`expected a full page: ${page.status}`)
      return page
    }

    it('draws what the analysis says of the Property’s reviews', async () => {
      const page = await fullPage()

      // Review counted nine comments in the window; the locked facts assessed all of them.
      expect(page.coverage.selected).toEqual({
        startLocalDate: '2026-09-26',
        endLocalDate: '2026-10-25',
        liveReviewCount: 9,
        textReviewCount: 9,
        starOnlyCount: 0,
        breakdown: {
          status: 'known',
          analysedTextReviewCount: 9,
          pendingTextReviewCount: 0,
          unavailableTextReviewCount: 0,
        },
      })
      // Four reviews with an analysis say air conditioning is not working: three at two
      // stars, and the fourth too, each counted once.
      expect(page.fixFirst.map((item) => item.statistics.reviewCount)).toEqual([4])
      expect(
        page.seriousConcerns.items.map((item) => [item.urgentReason, item.reviewCount]),
      ).toEqual([['safety', 1]])
      expect(page.staffPraise?.reviewCount).toBe(1)
    })

    it('returns not_found for an existing issue at another Property in the same Organization', async () => {
      const [ownProperty] = await db
        .select()
        .from(properties)
        .where(eq(properties.id, IDS.propertyId))
      const [ownIssue] = await db
        .select()
        .from(aiPropertyIssueGroups)
        .where(eq(aiPropertyIssueGroups.propertyId, IDS.propertyId))
      if (!ownProperty || !ownIssue) throw new Error('expected seeded Property and issue')
      const otherPropertyId = '77000000-0000-4000-8000-000000000002'
      const otherIssueId = '77000000-0000-4000-8000-000000000099'
      await db.insert(properties).values({
        ...ownProperty,
        id: otherPropertyId,
        slug: 'ai-gv2-facts-other-property',
      })
      try {
        await db.insert(aiPropertyIssueGroups).values({
          ...ownIssue,
          id: otherIssueId,
          propertyId: otherPropertyId,
          mergedIntoIssueId: null,
        })
        const readDetail = createReadGuestVoiceDetail(pageDependencies())
        expect(
          await readDetail({
            ...pageInput('30d'),
            startLocalDate: '2026-09-26',
            endLocalDate: '2026-10-25',
            target: { kind: 'issue', issueId: otherIssueId, sense: 'complaint' },
          }),
        ).toEqual({
          contract: GUEST_VOICE_CONTRACT,
          status: 'not_found',
          inboxSearch: 'denied',
        })
      } finally {
        await db
          .delete(aiPropertyIssueGroups)
          .where(eq(aiPropertyIssueGroups.propertyId, otherPropertyId))
        await db.delete(properties).where(eq(properties.id, otherPropertyId))
      }
    })

    it('reads issue, topic and concern details from the same live facts with dated counts', async () => {
      const page = await fullPage()
      const readDetail = createReadGuestVoiceDetail(pageDependencies())
      const base = {
        ...pageInput('30d'),
        startLocalDate: page.coverage.selected.startLocalDate,
        endLocalDate: page.coverage.selected.endLocalDate,
      }
      const issueId = page.fixFirst[0]?.issueId
      if (!issueId) throw new Error('expected issue')
      const issue = await readDetail({
        ...base,
        target: { kind: 'issue', issueId, sense: 'complaint' },
      })
      if (issue.status !== 'ready') throw new Error('expected detail')
      expect(issue.drawer).toMatchObject({
        kind: 'issue',
        lastMentionedLocalDate: '2026-10-17',
        commentComparison: {
          population: 'current_analysed_comments',
          mentionedCount: 4,
          otherCount: 5,
        },
        historyCoverage: 'twelve_months',
        liveEvidence: [],
      })
      const topic = await readDetail({
        ...base,
        target: { kind: 'topic', topic: 'staff_service' },
      })
      if (topic.status !== 'ready') throw new Error('expected topic')
      expect(topic.drawer).toMatchObject({
        kind: 'topic',
        assessment: {
          mentionedReviewCount: 2,
          mixedReviewCount: 1,
          happyReviewCount: 1,
          status: 'unjudged',
        },
      })
      const concern = page.seriousConcerns.items[0]
      if (!concern) throw new Error('expected concern')
      const detail = await readDetail({
        ...base,
        target: {
          kind: 'concern',
          issueId: concern.issueId,
          reason: concern.urgentReason,
        },
      })
      if (detail.status !== 'ready') throw new Error('expected concern detail')
      expect(detail.drawer).toMatchObject({
        kind: 'concern',
        reviewCount: 1,
        lastReportedLocalDate: '2026-10-14',
      })
      expect(
        await readDetail({
          ...base,
          endLocalDate: '2026-10-24',
          target: { kind: 'topic', topic: 'safety' },
        }),
      ).toMatchObject({ status: 'refresh_required' })
      expect(
        await readDetail({
          ...base,
          target: {
            kind: 'issue',
            issueId: '77000000-0000-4000-8000-000000000099',
            sense: 'complaint',
          },
        }),
      ).toMatchObject({ status: 'not_found' })
    })

    it('draws the page and its details without reading a cited sentence', async () => {
      const log = statementLog()
      const held = await holdTransaction({ logger: log.logger })
      const deps = pageDependencies(createAiGuestVoiceFactsAdapter(held.db))
      try {
        const page = await createReadGuestVoiceV2(deps)(pageInput('30d'))
        if (page.status !== 'ready')
          throw new Error(`expected a full page: ${page.status}`)
        const issueId = page.fixFirst[0]?.issueId
        if (!issueId) throw new Error('expected issue')
        const detail = await createReadGuestVoiceDetail(deps)({
          ...pageInput('30d'),
          startLocalDate: page.coverage.selected.startLocalDate,
          endLocalDate: page.coverage.selected.endLocalDate,
          target: { kind: 'issue', issueId, sense: 'complaint' },
        })
        expect(detail.status).toBe('ready')
      } finally {
        await held.rollBack()
      }
      // Every facts statement ran on the logged connection, and none cites a sentence.
      expect(log.statements.length).toBeGreaterThan(0)
      expect(log.statements.filter((text) => text.includes(SENTENCE_TABLE))).toEqual([])
    })
  })
})

const EXCLUSION_IDS = {
  organizationId: 'ai-gv2-exclusion-test-org',
  propertyId: '78000000-0000-4000-8000-000000000001',
  idPrefix: '78000000',
} as const

describe.sequential(
  'Guest voice reads a review the analysis settled without a result',
  () => {
    const db: Database = getDb()
    const seed = createV3Seed(db, EXCLUSION_IDS)
    const facts = createAiGuestVoiceFactsAdapter(db)
    const period = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' }
    const analysed: SeededReview = {
      index: 1,
      rating: 4,
      reviewedAt: NOON(10, 12),
      sentiment: 'positive',
      mentions: [mentionOf({ topic: 'staff_service', polarity: 'positive' })],
    }
    const unsupported: SeededReview = {
      index: 2,
      rating: 3,
      reviewedAt: NOON(10, 13),
    }
    // The review analysed once, then settled without a result under a newer sequence.
    const reanalysed: SeededReview = {
      index: 3,
      rating: 2,
      reviewedAt: NOON(10, 14),
      mentions: [mentionOf({ topic: 'facilities_equipment', polarity: 'negative' })],
    }

    beforeAll(async () => {
      await seed.setUp()
      await seed.addReview(analysed)
      await seed.addExcludedReview(unsupported)
      await seed.addReview(reanalysed)
      await seed.seal()
    })

    afterAll(async () => {
      await seed.tearDown()
    })

    /** Review's count of the Property's reviews: each seeded review, with text, on its day. */
    async function joinedWithReview(sequences: ReadonlyMap<number, number>) {
      const read = await facts.readFacts(seed.scope, period)
      if (read === null) throw new Error('expected the Property to have facts')
      return joinWindows({
        window: period,
        before: null,
        population: [analysed, unsupported, reanalysed].map((review) => ({
          reviewId: reviewId(seededReviewId(EXCLUSION_IDS, review.index)),
          sourceRevision: 1,
          analysisSequence: sequences.get(review.index) ?? review.index,
          localDate: review.reviewedAt.toISOString().slice(0, 10),
          hasText: true,
          rating: review.rating,
          analysisSizeEligible: true,
        })),
        facts: read,
      })
    }

    it('reads the settled exclusion beside the analyses, by the sequence it settled', async () => {
      const read = await facts.readFacts(seed.scope, period)

      expect(read?.reviews.map((review) => review.reviewId)).toEqual([
        seededReviewId(EXCLUSION_IDS, 1),
        seededReviewId(EXCLUSION_IDS, 3),
      ])
      expect(read?.unavailable).toEqual([
        {
          reviewId: seededReviewId(EXCLUSION_IDS, 2),
          analysisSequence: 2,
          sourceRevision: null,
          localDate: null,
        },
      ])
    })

    it('does not hold a figure provisional for a review the analysis can never read', async () => {
      const joined = await joinedWithReview(new Map())

      expect(joined.now.awaitingAnalysis).toBe(0)
      expect(joined.windowProvisional).toBe(false)
    })

    it('still waits for a review whose current sequence is newer than the exclusion', async () => {
      const joined = await joinedWithReview(new Map([[2, 9]]))

      expect(joined.now.awaitingAnalysis).toBe(1)
      expect(joined.windowProvisional).toBe(true)
    })

    it('stops reading a review as excluded once a later sequence is analysed', async () => {
      await seed.reanalyze({ ...unsupported, sequence: 9, mentions: [] })

      const read = await facts.readFacts(seed.scope, period)

      expect(read?.unavailable).toEqual([])
      expect(read?.reviews.map((review) => review.analysisSequence)).toContain(9)
    })
  },
)
