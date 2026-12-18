import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type {
  GuestVoiceFactsRead,
  GuestVoiceUnavailableReview,
} from './ai-guest-voice-facts.port.server'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceMention,
  GuestVoiceReview,
  StarValue,
} from './guest-voice-v2-facts.contracts'
import {
  createPlanGuestVoiceSummary,
  type PlanGuestVoiceSummaryDependencies,
} from './plan-summary.server'

const ORGANIZATION_ID = organizationId('11111111-1111-4111-8111-111111111111')
const PROPERTY_ID = propertyId('22222222-2222-4222-8222-222222222222')
const INPUT = { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_ID }
const NOW = Date.UTC(2026, 10, 9, 8, 30, 0)
// A Monday that is not the first of its month, then one that is.
const WEEKLY_MONDAY = '2026-11-09'
const FIRST_MONDAY = '2026-11-02'

const AC = 'a0000000-0000-4000-8000-000000000001'
const VIEW = 'a0000000-0000-4000-8000-000000000002'
const STAFF = 'a0000000-0000-4000-8000-000000000003'
const GROUPS: readonly GuestVoiceIssueGroup[] = [
  {
    id: AC,
    topic: 'facilities_equipment',
    canonicalThing: 'air conditioning',
    displayName: null,
    hidden: false,
  },
  {
    id: VIEW,
    topic: 'atmosphere_noise',
    canonicalThing: 'view',
    displayName: null,
    hidden: false,
  },
  {
    id: STAFF,
    topic: 'staff_service',
    canonicalThing: 'front desk',
    displayName: null,
    hidden: false,
  },
]

const id = (sequence: number) =>
  reviewId(`00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`)

type Spec = Readonly<{
  localDate: string
  complaint?: string
  praise?: string
  rating?: StarValue
  urgent?: GuestVoiceReview['urgentReason']
  /** Mentions of the analysis, before any `complaint` or `praise`. */
  mentions?: readonly GuestVoiceMention[]
  /**
   * Where the analysis stands, when it has no ready result: `pending` (not in yet),
   * `edited` (Review issued a new revision after it), `excluded` (a final result without
   * one) or `moving` (rebuilt under another profile, which the weekly read sees as a
   * settlement without a contribution).
   */
  analysis?: 'pending' | 'edited' | 'excluded' | 'moving'
}>

/** Reviews as Review counts them and as the analysis reads them. */
function reviewsOf(
  specs: readonly Spec[],
  groups: readonly GuestVoiceIssueGroup[] = GROUPS,
) {
  const counted = specs.map((spec, index) => ({
    reviewId: id(index + 1),
    sourceRevision: spec.analysis === 'edited' ? 2 : 1,
    analysisSequence: spec.analysis === 'edited' ? 1000 + index : index + 1,
    localDate: spec.localDate,
    hasText: true,
    rating: spec.rating ?? (5 as StarValue),
    analysisSizeEligible: true,
  }))
  const analysed = specs.flatMap((spec, index): GuestVoiceReview[] => {
    if (spec.analysis !== undefined && spec.analysis !== 'edited') return []
    const mentions: GuestVoiceMention[] = [...(spec.mentions ?? [])]
    const mention = (issue: string, polarity: 'negative' | 'positive') =>
      mentions.push({
        mentionOrdinal: mentions.length,
        topic: groups.find((group) => group.id === issue)?.topic ?? 'safety',
        polarity,
        strength: 'clear',
        thing: null,
        cause: 'not working',
        issueGroupId: issue,
        namesPerson: null,
      })
    if (spec.complaint !== undefined) mention(spec.complaint, 'negative')
    if (spec.praise !== undefined) mention(spec.praise, 'positive')
    return [
      {
        reviewId: id(index + 1),
        sourceEpoch: 7,
        sourceRevision: 1,
        analysisSequence: index + 1,
        localDate: spec.localDate,
        rating: spec.rating ?? 5,
        urgentReason: spec.urgent ?? null,
        namesAPerson: false,
        mentions,
      },
    ]
  })
  const unavailable = specs.flatMap((spec, index): GuestVoiceUnavailableReview[] => {
    const settled = { reviewId: id(index + 1), analysisSequence: index + 1 }
    if (spec.analysis === 'excluded')
      return [{ ...settled, sourceRevision: 1, localDate: spec.localDate }]
    if (spec.analysis === 'moving')
      return [{ ...settled, sourceRevision: null, localDate: null }]
    return []
  })
  const awaiting = specs.filter(
    (spec) => spec.analysis === 'pending' || spec.analysis === 'edited',
  ).length
  const coverage = {
    settledAnalysisCount: specs.length - awaiting,
    expectedAnalysisCount: specs.length,
    awaitingAnalysisCount: awaiting,
  }
  return { counted, analysed, unavailable, coverage }
}

/** Dates `back` days before the Monday under test. */
const before = (monday: string, back: number) => {
  const date = new Date(`${monday}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - back)
  return date.toISOString().slice(0, 10)
}

/**
 * Twelve older reviews of a hotel whose air conditioning is the top problem (three
 * complaints) and whose front desk guests like, all more than a week before `monday`.
 */
function olderReviews(monday: string): Spec[] {
  return Array.from({ length: 12 }, (_, index) => ({
    localDate: before(monday, 20 + index),
    ...(index < 3 ? { complaint: AC, rating: 2 as StarValue } : {}),
    ...(index >= 3 && index < 8 ? { praise: STAFF } : {}),
  }))
}

type Options = Readonly<{
  monday?: string
  specs?: readonly Spec[]
  groups?: readonly GuestVoiceIssueGroup[]
  capabilities?: readonly string[]
  localDate?: string | null
  hasV3?: boolean
  populationStatus?: 'complete' | 'policy_unavailable' | 'limit_exceeded'
  facts?: Partial<GuestVoiceFactsRead> | null
}>

function harness(options: Options = {}) {
  const monday = options.monday ?? WEEKLY_MONDAY
  const specs = options.specs ?? olderReviews(monday)
  const groups = options.groups ?? GROUPS
  const { counted, analysed, unavailable, coverage } = reviewsOf(specs, groups)
  const readTrendPopulation = vi.fn(async (request: { startLocalDate: string }) => {
    if (options.populationStatus === 'limit_exceeded') {
      // Too full to read two years or a year: the quarter fits.
      return request.startLocalDate <= before(monday, 100)
        ? { status: 'limit_exceeded' as const }
        : { status: 'complete' as const, reviews: counted, hasEvidenceBeforeStart: false }
    }
    if (options.populationStatus === 'policy_unavailable') {
      return { status: 'policy_unavailable' as const }
    }
    return {
      status: 'complete' as const,
      reviews: counted,
      hasEvidenceBeforeStart: false,
    }
  })
  const facts = {
    hasV3Analyses: vi.fn(async () => options.hasV3 ?? true),
    readFacts: vi.fn(
      async (
        _scope: unknown,
        _period: Readonly<{ startLocalDate: string; endLocalDate: string }>,
      ) =>
        options.facts === null
          ? null
          : { coverage, reviews: analysed, unavailable, groups, ...options.facts },
    ),
    readInteractiveFacts: vi.fn(async () => {
      throw new Error('the Monday plan has no interactive read')
    }),
  }
  const plan = createPlanGuestVoiceSummary({
    authorization: {
      readMerchantAuthorization: vi.fn(async () => ({
        state: 'enabled',
        authorizationLineageId: 'lineage-1',
        capabilities: options.capabilities ?? ['review_analysis'],
        authorizedSourceEpoch: 7,
        capabilityEpochs: {
          review_analysis: { epoch: 4 },
          property_trends: { epoch: 9 },
        },
      })),
    } as unknown as PlanGuestVoiceSummaryDependencies['authorization'],
    processingProfiles: {
      readForAi: vi.fn(async () => ({
        status: 'available',
        profile: { profileVersion: 11, timezone: 'Europe/Sofia' },
      })),
    } as unknown as PlanGuestVoiceSummaryDependencies['processingProfiles'],
    calendar: {
      resolveLocalDate: vi.fn(async () =>
        options.localDate === undefined ? monday : options.localDate,
      ),
    } as unknown as PlanGuestVoiceSummaryDependencies['calendar'],
    facts,
    reviewSources: {
      readTrendPopulation,
    } as unknown as PlanGuestVoiceSummaryDependencies['reviewSources'],
    nowEpochMillis: () => NOW,
  })
  return { plan, facts, readTrendPopulation }
}

/** A line as the email states it: a topic, counts and a link, never a name. */
const fixFirstLine = (reviewCount: number, textReviewCount: number, upTo: number) => ({
  kind: 'fix_first',
  topic: 'facilities_equipment',
  issueId: AC,
  reviewCount,
  textReviewCount,
  upTo,
  change: null,
  polarity: null,
})
const protectLine = (reviewCount: number, textReviewCount: number) => ({
  kind: 'protect',
  topic: 'staff_service',
  issueId: STAFF,
  reviewCount,
  textReviewCount,
  upTo: null,
  change: null,
  polarity: null,
})
/** Every field a sent plan carries, for the year to the Monday under test. */
const sent = (
  summaryKind: 'weekly' | 'monthly',
  lines: readonly object[],
  monday = summaryKind === 'weekly' ? WEEKLY_MONDAY : FIRST_MONDAY,
) => ({
  status: 'send',
  summaryKind,
  localDate: monday,
  window: '365d',
  startLocalDate: before(monday, 364),
  endLocalDate: monday,
  lines,
})

describe('planning a Guest voice summary: when there is nothing to send', () => {
  it('skips a Property whose review analysis is not authorized, reading nothing', async () => {
    const { plan, facts, readTrendPopulation } = harness({
      capabilities: ['property_trends'],
    })

    await expect(plan(INPUT)).resolves.toEqual({ status: 'skipped', why: 'disabled' })
    expect(facts.hasV3Analyses).not.toHaveBeenCalled()
    expect(readTrendPopulation).not.toHaveBeenCalled()
  })

  it('skips a day that is not a Monday on the Property’s calendar', async () => {
    const { plan, facts } = harness({ localDate: '2026-11-10' })

    await expect(plan(INPUT)).resolves.toEqual({ status: 'skipped', why: 'not_monday' })
    expect(facts.hasV3Analyses).not.toHaveBeenCalled()
  })

  it('skips a Property without a v3 analysis: today’s Guest voice has nothing to summarise', async () => {
    const { plan, readTrendPopulation } = harness({ hasV3: false })

    await expect(plan(INPUT)).resolves.toEqual({ status: 'skipped', why: 'not_v3' })
    expect(readTrendPopulation).not.toHaveBeenCalled()
  })

  it('skips a Property with too few reviews with text to spot patterns', async () => {
    const monday = WEEKLY_MONDAY
    const { plan, facts } = harness({
      specs: olderReviews(monday).slice(0, 6),
    })

    await expect(plan(INPUT)).resolves.toEqual({
      status: 'skipped',
      why: 'not_enough_reviews',
    })
    expect(facts.readFacts).not.toHaveBeenCalled()
  })

  it('waits while the calendar, Review or the analysis cannot answer', async () => {
    await expect(harness({ localDate: null }).plan(INPUT)).resolves.toEqual({
      status: 'skipped',
      why: 'preparing',
    })
    await expect(
      harness({ populationStatus: 'policy_unavailable' }).plan(INPUT),
    ).resolves.toEqual({ status: 'skipped', why: 'preparing' })
    await expect(harness({ facts: null }).plan(INPUT)).resolves.toEqual({
      status: 'skipped',
      why: 'preparing',
    })
    await expect(
      harness({
        facts: {
          coverage: {
            settledAnalysisCount: 0,
            expectedAnalysisCount: 12,
            awaitingAnalysisCount: 12,
          },
        },
      }).plan(INPUT),
    ).resolves.toEqual({ status: 'skipped', why: 'preparing' })
  })

  it('sends nothing in a quiet week: Fix first held, no new issue, no Urgent review', async () => {
    const { plan } = harness()

    await expect(plan(INPUT)).resolves.toEqual({ status: 'quiet' })
  })
})

describe('planning a Guest voice summary: a week with something in it', () => {
  const lastWeek = (back: number) => before(WEEKLY_MONDAY, back)

  it('sends when a second issue entered Fix first, with the page’s three lines as facts', async () => {
    const { plan } = harness({
      specs: [
        ...olderReviews(WEEKLY_MONDAY),
        ...[1, 2, 3].map((back) => ({
          localDate: lastWeek(back),
          complaint: VIEW,
          rating: 2 as StarValue,
        })),
      ],
    })

    const planned = await plan(INPUT)

    expect(planned).toEqual(
      sent('weekly', [fixFirstLine(3, 15, 0.45), protectLine(5, 15)]),
    )
    // Topics, counts and links: no issue name, cause or quote anywhere in the plan.
    expect(JSON.stringify(planned)).not.toMatch(
      /air conditioning|front desk|not working|"view"/,
    )
  })

  it('sends when an issue is new to Watch', async () => {
    const { plan } = harness({
      specs: [
        ...olderReviews(WEEKLY_MONDAY),
        { localDate: lastWeek(2), complaint: VIEW, rating: 2 },
      ],
    })

    await expect(plan(INPUT)).resolves.toEqual(
      sent('weekly', [fixFirstLine(3, 13, 0.6), protectLine(5, 13)]),
    )
  })

  it('sends when a review was Urgent this week, though nothing else moved', async () => {
    const { plan } = harness({
      specs: [
        ...olderReviews(WEEKLY_MONDAY),
        { localDate: lastWeek(1), rating: 1, urgent: 'safety' },
      ],
    })

    await expect(plan(INPUT)).resolves.toEqual(
      sent('weekly', [fixFirstLine(3, 13, 0.6), protectLine(5, 13)]),
    )
  })

  it('does not call an Urgent review of last month this week’s news', async () => {
    const { plan } = harness({
      specs: [
        ...olderReviews(WEEKLY_MONDAY),
        { localDate: lastWeek(30), rating: 1, urgent: 'health' },
      ],
    })

    await expect(plan(INPUT)).resolves.toEqual({ status: 'quiet' })
  })

  it('does not send a weekly email with nothing to say', async () => {
    // A new issue to Watch (one complaint) in a hotel whose page has no Fix first, no
    // Guests love and no change: the week is not quiet, and there is no line to state.
    const { plan } = harness({
      specs: [
        ...Array.from({ length: 12 }, (_, index) => ({
          localDate: lastWeek(20 + index),
        })),
        { localDate: lastWeek(2), complaint: VIEW, rating: 2 },
      ],
    })

    await expect(plan(INPUT)).resolves.toEqual({ status: 'skipped', why: 'no_lines' })
  })
})

describe('planning a Guest voice summary: the first Monday of the month', () => {
  it('sends the roundup in a quiet week', async () => {
    const { plan } = harness({ monday: FIRST_MONDAY })

    await expect(plan(INPUT)).resolves.toEqual(
      sent('monthly', [fixFirstLine(3, 12, 0.75), protectLine(5, 12)]),
    )
  })

  it('sends the roundup even when the page has nothing to name', async () => {
    const { plan } = harness({
      monday: FIRST_MONDAY,
      specs: Array.from({ length: 12 }, (_, index) => ({
        localDate: before(FIRST_MONDAY, 20 + index),
      })),
    })

    await expect(plan(INPUT)).resolves.toEqual(sent('monthly', []))
  })

  it('still sends nothing for a Property that cannot show patterns yet', async () => {
    const { plan } = harness({
      monday: FIRST_MONDAY,
      specs: olderReviews(FIRST_MONDAY).slice(0, 5),
    })

    await expect(plan(INPUT)).resolves.toEqual({
      status: 'skipped',
      why: 'not_enough_reviews',
    })
  })
})

describe('planning a Guest voice summary: a Property too full to compare', () => {
  it('is never quiet, because there is no last week to compare with', async () => {
    const { plan } = harness({ populationStatus: 'limit_exceeded' })

    // The quarter it can read, with no year before it.
    await expect(plan(INPUT)).resolves.toEqual({
      ...sent('weekly', [fixFirstLine(3, 12, 0.75), protectLine(5, 12)]),
      window: '90d',
      startLocalDate: before(WEEKLY_MONDAY, 89),
    })
  })
})

describe('planning a Guest voice summary: what it reads', () => {
  it('reads the analysis once, back far enough for last week’s page as well as today’s', async () => {
    const { plan, facts } = harness()

    await plan(INPUT)

    expect(facts.readFacts).toHaveBeenCalledTimes(1)
    const [, period] = vi.mocked(facts.readFacts).mock.calls[0] ?? []
    // The window is a year (not enough reviews for a shorter one), its 12 months before it
    // start a week earlier for last week's page: 365 + 364 + 7 days before Monday.
    expect(period).toEqual({
      startLocalDate: before(WEEKLY_MONDAY, 364 + 365 + 7),
      endLocalDate: WEEKLY_MONDAY,
    })
  })

  it('keeps the weekly read: never the interactive read with its coverage', async () => {
    const { plan, facts } = harness({ monday: FIRST_MONDAY })

    await plan(INPUT)

    expect(facts.readInteractiveFacts).not.toHaveBeenCalled()
  })
})

// Each plan below is the one the planner made before this release from the same reads.
describe('planning a Guest voice summary: results that arrive late or move', () => {
  const lastWeek = (back: number) => before(WEEKLY_MONDAY, back)
  /** One praise moves to a rebuilt profile and one comment is finally excluded. */
  const profileMove = (monday: string): Spec[] =>
    olderReviews(monday).map((spec, index): Spec =>
      index === 3
        ? { ...spec, analysis: 'moving' }
        : index === 9
          ? { ...spec, analysis: 'excluded' }
          : spec,
    )

  it('counts what is in when some of this week’s results are still owed', async () => {
    const { plan } = harness({
      specs: [
        ...olderReviews(WEEKLY_MONDAY),
        { localDate: lastWeek(1), complaint: VIEW, rating: 2 },
        { localDate: lastWeek(2), complaint: VIEW, rating: 2, analysis: 'pending' },
        { localDate: lastWeek(3), complaint: VIEW, rating: 2, analysis: 'edited' },
      ],
    })

    await expect(plan(INPUT)).resolves.toEqual(
      sent('weekly', [fixFirstLine(3, 13, 0.45), protectLine(5, 13)]),
    )
  })

  it('stays quiet when older reviews’ results arrive this week', async () => {
    const { plan } = harness({
      specs: [
        ...olderReviews(WEEKLY_MONDAY),
        ...[10, 11, 12].map((back) => ({
          localDate: lastWeek(back),
          complaint: VIEW,
          rating: 2 as StarValue,
        })),
      ],
    })

    await expect(plan(INPUT)).resolves.toEqual({ status: 'quiet' })
  })

  it('decides through a staged profile move as it did before', async () => {
    await expect(
      harness({ specs: profileMove(WEEKLY_MONDAY) }).plan(INPUT),
    ).resolves.toEqual({ status: 'quiet' })
    await expect(
      harness({ monday: FIRST_MONDAY, specs: profileMove(FIRST_MONDAY) }).plan(INPUT),
    ).resolves.toEqual(sent('monthly', [fixFirstLine(3, 10, 0.75), protectLine(4, 10)]))
    await expect(
      harness({
        specs: [
          ...profileMove(WEEKLY_MONDAY),
          ...[1, 2, 3].map((back) => ({
            localDate: lastWeek(back),
            complaint: VIEW,
            rating: 2 as StarValue,
          })),
        ],
      }).plan(INPUT),
    ).resolves.toEqual(sent('weekly', [fixFirstLine(3, 13, 0.45), protectLine(4, 13)]))
  })

  it('stays quiet across the Watch tie: thirteen issues for twelve places', async () => {
    // checks/watch-ties.json: two issues tied at Watch's cut swap an older report for a
    // new one, and one's single cause becomes mixed. Internal titles keep the order.
    const things = [
      'air vent',
      'bath',
      'bed',
      'carpet',
      'desk',
      'door',
      'fan',
      'fridge',
      'kettle',
      'light',
      'pillow',
    ]
    const issues = [
      ...things.map((thing) => ({
        thing,
        topic: 'cleanliness' as const,
        causes: ['dirty', 'dirty'],
      })),
      { thing: 'room', topic: 'cleanliness' as const, causes: ['stained', 'unclean'] },
      {
        thing: 'room',
        topic: 'facilities_equipment' as const,
        causes: ['broken', 'drafty'],
      },
      {
        thing: 'towel',
        topic: 'cleanliness' as const,
        causes: ['clean', 'clean', 'clean'],
      },
    ]
    const issueId = (i: number) =>
      `a0000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`
    const groups = issues.map(({ thing, topic }, i) => ({
      id: issueId(i),
      topic,
      canonicalThing: thing,
      displayName: null,
      hidden: false,
    }))
    const specs = issues.flatMap(({ thing, topic, causes }, i): Spec[] => {
      const one = (cause: string, localDate: string): Spec => ({
        localDate,
        rating: 2,
        mentions: [
          {
            mentionOrdinal: 0,
            topic,
            polarity: thing === 'towel' ? 'positive' : 'negative',
            strength: 'clear',
            thing,
            cause,
            issueGroupId: issueId(i),
            namesPerson: null,
          },
        ],
      })
      const [first = '', second = ''] = causes
      return thing === 'room'
        ? [one(first, '2025-10-25'), one(first, '2026-10-15'), one(second, '2026-10-24')]
        : causes.map((cause) => one(cause, '2026-10-15'))
    })

    await expect(
      harness({ monday: '2026-10-26', specs, groups }).plan(INPUT),
    ).resolves.toEqual({ status: 'quiet' })
  })
})
