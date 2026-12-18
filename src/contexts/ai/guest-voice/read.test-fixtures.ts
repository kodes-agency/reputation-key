// One Property's interactive Guest Voice read, with every boundary doubled and each one
// varied on its own: the reader's grants, the merchant's authorization, Review's
// population (each row with its size decision stated), the facts read (its head, each
// review's settlement, its failure) and the reader's Inbox side. The ports answer only
// what the interactive read may ask: any other member read at the boundary fails the test.
import { vi } from 'vitest'
import type {
  AiTrendPopulationRequest,
  AiTrendPopulationReview,
} from '#/contexts/reputation/public-api'
import { createReadGuestVoiceDetail } from '#/contexts/ai/guest-voice/get-detail.server'
import {
  createReadGuestVoiceV2,
  type ReadGuestVoiceV2Dependencies,
} from '#/contexts/ai/guest-voice/get-guest-voice.server'
import type {
  GuestVoiceCandidateOutcome,
  GuestVoiceDatedUnavailableReview,
  GuestVoiceFactsCandidate,
  GuestVoiceFactsPeriod,
  GuestVoiceInteractiveFactsRead,
} from '#/contexts/ai/guest-voice/ai-guest-voice-facts.port.server'
import type {
  GuestVoiceDetailTarget,
  GuestVoiceInboxSearch,
} from '#/contexts/ai/guest-voice/contracts'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceMention,
  GuestVoiceReview,
  StarValue,
} from '#/contexts/ai/guest-voice/guest-voice-v2-facts.contracts'
import type { ExampleSourceCheck } from '#/contexts/ai/guest-voice/guest-voice-v2-resolve.server'
import type { PopulationRange } from '#/contexts/ai/guest-voice/guest-voice-v2-population.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import {
  MERCHANT_AI_NOTICE_DIGEST,
  MERCHANT_AI_NOTICE_VERSION,
} from '#/shared/merchant-ai-notice-contract'
import { getAiRuntimeCapability } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { buildTestAuthContext } from '#/shared/testing/fixtures'

export const ORGANIZATION_ID = organizationId('11111111-1111-4111-8111-111111111111')
export const PROPERTY_ID = propertyId('22222222-2222-4222-8222-222222222222')
export const ADMIN = buildTestAuthContext({
  organizationId: ORGANIZATION_ID,
  userId: userId('33333333-3333-4333-8333-333333333333'),
  role: 'AccountAdmin',
})
/** A reader whose `dashboard.read` reaches only the Properties assigned to them. */
export const MANAGER = buildTestAuthContext({
  organizationId: ORGANIZATION_ID,
  userId: userId('44444444-4444-4444-8444-444444444444'),
  role: 'PropertyManager',
})
const NOW = Date.UTC(2026, 7, 20, 3, 0, 0)
export const END = '2026-08-20'
export const AC = 'a0000000-0000-4000-8000-000000000001'
export const GROUP: GuestVoiceIssueGroup = {
  id: AC,
  topic: 'facilities_equipment',
  canonicalThing: 'air conditioning',
  displayName: null,
  hidden: false,
}

export function id(sequence: number) {
  return reviewId(`00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`)
}

/** The Inbox item a permitted reader opens for a review: an item id, never the review's. */
export function itemOf(review: string): string {
  return `b0000000-0000-4000-8000-${review.slice(-12)}`
}

/**
 * A review as Review counts it. Its size decision is always stated: within the limits
 * unless `size` says it was refused (`false`) or never decided (`null`).
 */
export function counted(
  sequence: number,
  localDate: string,
  over: Readonly<{
    hasText?: boolean
    rating?: StarValue
    size?: boolean | null
    sourceRevision?: number
  }> = {},
): AiTrendPopulationReview {
  return Object.freeze({
    reviewId: id(sequence),
    sourceRevision: over.sourceRevision ?? 1,
    analysisSequence: sequence,
    localDate,
    hasText: over.hasText ?? true,
    rating: over.rating ?? (5 as StarValue),
    analysisSizeEligible: over.size === undefined ? true : over.size,
  })
}

/** The same review as the analysis counts it: a ready v3 result. */
export function analysed(
  sequence: number,
  localDate: string,
  mentions: readonly Partial<GuestVoiceMention>[] = [],
  over: Partial<GuestVoiceReview> = {},
): GuestVoiceReview {
  return {
    reviewId: id(sequence),
    sourceEpoch: 7,
    sourceRevision: 1,
    analysisSequence: sequence,
    localDate,
    rating: 5,
    urgentReason: null,
    namesAPerson: mentions.some((mention) => (mention.namesPerson ?? null) !== null),
    mentions: mentions.map((mention, index) => ({
      mentionOrdinal: index,
      topic: 'facilities_equipment',
      polarity: 'negative',
      strength: 'clear',
      thing: null,
      cause: 'not working',
      issueGroupId: AC,
      namesPerson: null,
      ...mention,
    })),
    ...over,
  }
}

/** A final unavailable result of the active profile, dated like its review. */
export function excluded(
  sequence: number,
  localDate: string,
): GuestVoiceDatedUnavailableReview {
  return {
    reviewId: id(sequence),
    sourceRevision: 1,
    analysisSequence: sequence,
    localDate,
  }
}

/** The merchant's authorization as the read gate reads it. */
export function consent(over: Readonly<Record<string, unknown>> = {}) {
  return {
    state: 'enabled',
    authorizationLineageId: 'lineage-1',
    capabilities: ['review_analysis'],
    authorizedSourceEpoch: 7,
    capabilityEpochs: { review_analysis: { epoch: 4 }, property_trends: { epoch: 9 } },
    noticeVersion: MERCHANT_AI_NOTICE_VERSION,
    noticeDigest: MERCHANT_AI_NOTICE_DIGEST,
    providerDeploymentProfileVersion:
      getAiRuntimeCapability('review_analysis').providerDeploymentProfileVersion,
    ...over,
  }
}

/** What the locked facts read answers before any review is counted. */
export type FactsHead = Exclude<GuestVoiceInteractiveFactsRead['status'], 'readable'>

type Options = Readonly<{
  /** The merchant's authorization; each call may differ (`mockResolvedValueOnce`). */
  consent?: Readonly<Record<string, unknown>> | null
  /** Identity's assigned Properties for an assigned-scope reader; null is "no set". */
  grants?: readonly string[] | null
  localDate?: string | null
  population?: readonly AiTrendPopulationReview[]
  /** Replaces Review's answer, for overflow and refusals. */
  populationFor?: (request: AiTrendPopulationRequest) => unknown
  /** A head that stops the facts read; readable when absent. */
  head?: FactsHead
  /** Ready v3 results of the active profile. */
  analysed?: readonly GuestVoiceReview[]
  /** Final unavailable results of the active profile. */
  excluded?: readonly GuestVoiceDatedUnavailableReview[]
  /** A review's settlement, where it is not `recorded` for a result and `pending` otherwise. */
  outcomes?: Readonly<Record<string, GuestVoiceCandidateOutcome>>
  /** The facts read fails. */
  factsError?: unknown
  groups?: readonly GuestVoiceIssueGroup[]
  /** The reader's Inbox search decision; each call may differ. */
  inboxSearch?: GuestVoiceInboxSearch
}>

const INSPECTION_KEYS = new Set([
  'then',
  'toJSON',
  'asymmetricMatch',
  '$$typeof',
  'nodeType',
])

/** A port double that fails on any member it was not given. */
export function strictPort<T extends object>(name: string, members: T): T {
  return new Proxy(members, {
    get(target, property, receiver) {
      if (
        typeof property === 'string' &&
        !(property in target) &&
        !INSPECTION_KEYS.has(property)
      )
        throw new Error(`Unexpected read at the query boundary: ${name}.${property}`)
      return Reflect.get(target, property, receiver)
    },
  })
}

function within(localDate: string | null, period: GuestVoiceFactsPeriod): boolean {
  return (
    localDate !== null &&
    localDate >= period.startLocalDate &&
    localDate <= period.endLocalDate
  )
}

function factsReader(options: Options) {
  const analysedReviews = options.analysed ?? []
  const excludedReviews = options.excluded ?? []
  const results = new Set([...analysedReviews, ...excludedReviews].map((r) => r.reviewId))
  return vi.fn(
    async (
      _scope: unknown,
      period: GuestVoiceFactsPeriod,
      candidates: readonly GuestVoiceFactsCandidate[],
    ): Promise<GuestVoiceInteractiveFactsRead> => {
      if (options.factsError !== undefined) throw options.factsError
      if (options.head !== undefined) return { status: options.head }
      return {
        status: 'readable',
        coverage: {
          settledAnalysisCount: results.size,
          expectedAnalysisCount: candidates.length,
          awaitingAnalysisCount: 0,
        },
        reviews: analysedReviews.filter((review) => within(review.localDate, period)),
        unavailable: excludedReviews.filter((review) => within(review.localDate, period)),
        groups: options.groups ?? [GROUP],
        outcomes: new Map(
          candidates.map((candidate) => [
            candidate.reviewId,
            options.outcomes?.[candidate.reviewId] ??
              (results.has(candidate.reviewId) ? 'recorded' : 'pending'),
          ]),
        ),
        retryRead: 'not_needed',
      }
    },
  )
}

function populationReader(options: Options) {
  return vi.fn(async (request: AiTrendPopulationRequest) => {
    if (options.populationFor !== undefined) return options.populationFor(request)
    return {
      status: 'complete' as const,
      reviews: (options.population ?? []).filter(
        (row) =>
          row.localDate >= request.startLocalDate &&
          row.localDate <= request.endLocalDate,
      ),
      hasEvidenceBeforeStart: false,
    }
  })
}

/** The reader's Inbox side: every requested review opens, every source still current. */
function linkAccess(options: Options) {
  const inboxSearch = vi.fn(async (): Promise<GuestVoiceInboxSearch> => {
    return options.inboxSearch ?? 'permitted'
  })
  const inboxItemIds = vi.fn(
    async (ids: readonly string[]): Promise<ReadonlyMap<string, string>> =>
      new Map(ids.map((review) => [review, itemOf(review)])),
  )
  const currentSourceMembers = vi.fn(
    async (
      request: Readonly<{ candidates: readonly Readonly<{ reviewId: string }>[] }>,
    ): Promise<ExampleSourceCheck> => ({
      status: 'checked',
      members: new Set(request.candidates.map((candidate) => candidate.reviewId)),
    }),
  )
  return {
    inboxSearch,
    inboxItemIds,
    currentSourceMembers,
    links: {
      inboxSearch,
      readers: strictPort('readers', { inboxItemIds, currentSourceMembers }),
    },
  }
}

export function harness(options: Options = {}) {
  const readMerchantAuthorization = vi.fn(async () =>
    options.consent === null ? null : consent(options.consent),
  )
  const readForAi = vi.fn(async () => ({
    status: 'available',
    profile: { profileVersion: 11, timezone: 'Asia/Tokyo', sourceEpoch: 7 },
  }))
  const propertyAccess = vi.fn(async () =>
    options.grants === undefined ? [PROPERTY_ID] : options.grants,
  )
  const resolveLocalDate = vi.fn(async () =>
    options.localDate === undefined ? END : options.localDate,
  )
  const readInteractiveFacts = factsReader(options)
  const readTrendPopulation = populationReader(options)
  const warn = vi.fn()
  const deps: ReadGuestVoiceV2Dependencies = {
    propertyAccess:
      propertyAccess as unknown as ReadGuestVoiceV2Dependencies['propertyAccess'],
    authorization: strictPort('authorization', {
      readMerchantAuthorization,
    }) as unknown as ReadGuestVoiceV2Dependencies['authorization'],
    processingProfiles: strictPort('processingProfiles', {
      readForAi,
    }) as unknown as ReadGuestVoiceV2Dependencies['processingProfiles'],
    calendar: strictPort('calendar', {
      resolveLocalDate,
    }) as unknown as ReadGuestVoiceV2Dependencies['calendar'],
    facts: strictPort('facts', { readInteractiveFacts }),
    reviewSources: strictPort('reviewSources', {
      readTrendPopulation,
    }) as unknown as ReadGuestVoiceV2Dependencies['reviewSources'],
    nowEpochMillis: () => NOW,
    logger: { warn },
  }
  const access = linkAccess(options)
  const page = createReadGuestVoiceV2(deps)
  const detail = createReadGuestVoiceDetail(deps)
  return {
    deps,
    ...access,
    propertyAccess,
    readMerchantAuthorization,
    readForAi,
    resolveLocalDate,
    readInteractiveFacts,
    readTrendPopulation,
    warn,
    /** The page as the reader asks for it. */
    read: (over: Partial<PageRequest> = {}) =>
      page({ ...input, links: access.links, ...over }),
    /** One detail of the page's dates. */
    detail: (
      target: GuestVoiceDetailTarget,
      dates: Readonly<{ startLocalDate: string; endLocalDate: string }>,
      over: Partial<PageRequest> = {},
    ) => detail({ ...input, links: access.links, ...dates, target, ...over }),
    /** Every read made at a data boundary, in order. */
    dataReads: () => [
      ...readTrendPopulation.mock.calls.map(() => 'population'),
      ...readInteractiveFacts.mock.calls.map(() => 'facts'),
      ...access.inboxItemIds.mock.calls.map(() => 'inbox'),
      ...access.currentSourceMembers.mock.calls.map(() => 'review'),
    ],
  }
}

type PageRequest = Readonly<{
  organizationId: typeof ORGANIZATION_ID
  propertyId: typeof PROPERTY_ID
  actor: AuthContext
  range: PopulationRange
}>

export const input: PageRequest = {
  organizationId: ORGANIZATION_ID,
  propertyId: PROPERTY_ID,
  actor: ADMIN,
  range: 'auto',
}
