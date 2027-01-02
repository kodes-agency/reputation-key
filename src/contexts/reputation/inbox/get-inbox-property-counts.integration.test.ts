import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { Pool } from 'pg'
import { getInboxPropertyCounts } from './get-inbox-property-counts.server'
import { getInboxQueueCounts } from './get-inbox-queue-counts.server'
import { getEnv } from '#/shared/config/env'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { ReplyLookupPort } from './reply-lookup.port.server'
import type { InboxItem } from '../domain/inbox-types'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  feedbackId,
  inboxItemId,
  organizationId,
  propertyId,
  reviewId,
  userId,
} from '#/shared/domain/ids'
import {
  clearInboxOrganization,
  createInboxUseCaseDatabase,
  dropInboxOrganization,
  seedInboxOrganization,
  setInboxStart,
} from './inbox-database.test-fixtures'

const ORG_ID = organizationId('org-inbox-property-counts-test')
const VIEWER = userId('user-1')
const ELEGANCE = propertyId('94a40000-0000-4000-8000-0000000000a1')
const RILA = propertyId('94a40000-0000-4000-8000-0000000000a2')
const BLACK_SEA = propertyId('94a40000-0000-4000-8000-0000000000a3')
const AWAITING = reviewId('94a41000-0000-4000-8000-000000000001')

const allAccessStaffApi: StaffPublicApi = {
  getAccessiblePropertyIds: async () => null,
  getAssignedPortals: async () => [],
}

const scopedStaffApi = (ids: ReadonlyArray<string>): StaffPublicApi => ({
  getAccessiblePropertyIds: async () => ids.map(propertyId),
  getAssignedPortals: async () => [],
})

const makeItem = ({
  id,
  ...overrides
}: Partial<Omit<InboxItem, 'id'>> & { id: string }): InboxItem => ({
  id: inboxItemId(`94a44000-0000-4000-8000-${id.padStart(12, '0')}`),
  organizationId: ORG_ID,
  propertyId: ELEGANCE,
  sourceType: 'review',
  sourceId: reviewId(`94a42000-0000-4000-8000-${id.padStart(12, '0')}`),
  status: 'open',
  rating: null,
  sourceDate: new Date('2026-09-01T10:00:00Z'),
  platform: null,
  snippet: null,
  assignedTo: null,
  reviewerName: null,
  propertyName: null,
  isEscalated: false,
  escalatedAt: null,
  escalatedBy: null,
  escalationResolvedAt: null,
  escalationResolvedBy: null,
  closedAt: null,
  firstReplySubmittedAt: null,
  firstReplyPublishedAt: null,
  commandRevision: 1,
  createdAt: new Date('2026-09-01T10:00:00Z'),
  updatedAt: new Date('2026-09-01T10:00:00Z'),
  ...overrides,
})

function replyLookup(
  findStages = vi.fn(async () => ({ awaiting: [AWAITING], waiting: [] })),
): ReplyLookupPort {
  return {
    getEffectiveReplyByReviewId: async () => null,
    getReplyMilestonesByReviewIds: async () => new Map(),
    getGoogleReplyHeadsByReviewIds: async () => new Map(),
    getReplyStatesByReviewIds: async () => new Map(),
    findReviewIdsByReplyStage: findStages,
  }
}

let pool: Pool
let repo: ReturnType<typeof createInboxUseCaseDatabase>['repo']
let seed: ReturnType<typeof createInboxUseCaseDatabase>['seed']

beforeAll(async () => {
  pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 2 })
  ;({ repo, seed } = createInboxUseCaseDatabase(pool))
  await seedInboxOrganization(pool, ORG_ID, [ELEGANCE, RILA, BLACK_SEA])
})

beforeEach(async () => {
  await clearInboxOrganization(pool, ORG_ID)
  await setInboxStart(pool, ELEGANCE, null)
  await setInboxStart(pool, RILA, null)
})

afterEach(() => vi.restoreAllMocks())

afterAll(async () => {
  await dropInboxOrganization(pool, ORG_ID)
  await pool.end()
})

const accountAdmin: AuthContext = {
  organizationId: ORG_ID,
  userId: VIEWER,
  role: 'AccountAdmin',
}

const member: AuthContext = {
  organizationId: ORG_ID,
  userId: VIEWER,
  role: 'PropertyManager',
  effectivePermissions: new Set(['inbox.read', 'review.read']),
  scopeByPermission: new Map([
    ['inbox.read', 'assigned-properties'],
    ['review.read', 'assigned-properties'],
  ]),
}

/** Needs reply: Elegance 2, Rila 1. Awaiting approval: Elegance 1. Feedback: Black Sea 1. */
async function seedPortfolio() {
  await seed(
    makeItem({ id: '1' }),
    makeItem({ id: '2' }),
    makeItem({ id: '3', sourceId: AWAITING }),
    makeItem({ id: '4', propertyId: RILA }),
    makeItem({ id: '5', propertyId: RILA, status: 'closed' }),
    makeItem({
      id: '6',
      propertyId: BLACK_SEA,
      sourceType: 'feedback',
      sourceId: feedbackId('94a43000-0000-4000-8000-000000000006'),
    }),
  )
}

describe.sequential('getInboxPropertyCounts', () => {
  it('counts one queue per property, with the organization total', async () => {
    await seedPortfolio()
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(),
    })

    await expect(useCase({ queue: 'reply' }, accountAdmin)).resolves.toEqual({
      queue: 'reply',
      total: 3,
      byProperty: { [ELEGANCE]: 2, [RILA]: 1 },
      replyStages: true,
    })
    await expect(useCase({ queue: 'approval' }, accountAdmin)).resolves.toEqual({
      queue: 'approval',
      total: 1,
      byProperty: { [ELEGANCE]: 1 },
      replyStages: true,
    })
  })

  it('agrees with the queue rail: the total is the queue count at organization scope', async () => {
    await seedPortfolio()
    const deps = {
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(),
    }

    const [byProperty, queues] = await Promise.all([
      getInboxPropertyCounts(deps)({ queue: 'open' }, accountAdmin),
      getInboxQueueCounts(deps)({}, accountAdmin),
    ])

    expect(byProperty.total).toBe(queues.open)
    expect(byProperty.replyStages).toBe(queues.replyStages)
  })

  it('reads the reply stages only for a reply-stage queue', async () => {
    await seedPortfolio()
    const findStages = vi.fn(async () => ({ awaiting: [AWAITING], waiting: [] }))
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(findStages),
    })

    await useCase({ queue: 'feedback' }, accountAdmin)
    expect(findStages).not.toHaveBeenCalled()

    await useCase({ queue: 'waiting' }, accountAdmin)
    expect(findStages).toHaveBeenCalledOnce()
    expect(findStages).toHaveBeenCalledWith(ORG_ID, undefined)
  })

  it('counts only the properties an assigned viewer can see', async () => {
    await seed(
      makeItem({ id: '1', propertyId: ELEGANCE }),
      makeItem({ id: '2', propertyId: RILA }),
      makeItem({ id: '3', propertyId: BLACK_SEA }),
    )
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: scopedStaffApi([RILA, BLACK_SEA]),
      replyLookup: replyLookup(),
    })

    await expect(useCase({ queue: 'open' }, member)).resolves.toEqual({
      queue: 'open',
      total: 2,
      byProperty: { [RILA]: 1, [BLACK_SEA]: 1 },
      replyStages: false,
    })
  })

  it('is empty for an assigned viewer with no properties', async () => {
    await seedPortfolio()
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: scopedStaffApi([]),
      replyLookup: replyLookup(),
    })

    await expect(useCase({ queue: 'open' }, member)).resolves.toEqual({
      queue: 'open',
      total: 0,
      byProperty: {},
      replyStages: false,
    })
  })

  it.each(['approval', 'waiting'] as const)(
    'refuses the %s queue without reply.manage, before reading anything',
    async (queue) => {
      const findStages = vi.fn(async () => ({ awaiting: [], waiting: [] }))
      const getAccessiblePropertyIds = vi.fn(async () => null)
      const useCase = getInboxPropertyCounts({
        repo,
        staffPublicApi: { getAccessiblePropertyIds, getAssignedPortals: async () => [] },
        replyLookup: replyLookup(findStages),
      })

      await expect(useCase({ queue }, member)).rejects.toMatchObject({
        _tag: 'InboxError',
        code: 'forbidden',
      })
      expect(getAccessiblePropertyIds).not.toHaveBeenCalled()
      expect(findStages).not.toHaveBeenCalled()
    },
  )

  it('counts the reply queue as every open Review without reply stages, reading none', async () => {
    await seedPortfolio()
    const findStages = vi.fn(async () => ({ awaiting: [AWAITING], waiting: [] }))
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(findStages),
    })

    // Open Reviews: Elegance 3 (one is awaiting approval, which this view does
    // not tell apart), Rila 1. Feedback and the closed Review are not counted.
    const expected = {
      queue: 'reply',
      total: 4,
      byProperty: { [ELEGANCE]: 3, [RILA]: 1 },
      replyStages: false,
    }
    await expect(useCase({ queue: 'reply' }, member)).resolves.toEqual(expected)
    await expect(
      useCase({ queue: 'reply', replyQueuesEnabled: false }, accountAdmin),
    ).resolves.toEqual(expected)
    expect(findStages).not.toHaveBeenCalled()
  })

  it('Older rule: counts Older per property, with and without reply stages', async () => {
    const before = new Date('2026-08-01T10:00:00Z')
    await seedPortfolio()
    await seed(
      makeItem({ id: '8', sourceDate: before }),
      makeItem({ id: '9', propertyId: RILA, sourceDate: before }),
    )
    for (const property of [ELEGANCE, RILA]) {
      await setInboxStart(pool, property, new Date('2026-09-01T00:00:00Z'))
    }
    const older = await repo.findFilteredPaginated({ olderReviews: 'only' }, ORG_ID)
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(),
    })

    const expected = {
      queue: 'older',
      total: older.items.length,
      byProperty: { [ELEGANCE]: 1, [RILA]: 1 },
    }
    expect(expected.total).toBe(2)
    await expect(useCase({ queue: 'older' }, accountAdmin)).resolves.toEqual({
      ...expected,
      replyStages: true,
    })
    await expect(
      useCase({ queue: 'older', replyQueuesEnabled: false }, accountAdmin),
    ).resolves.toEqual({ ...expected, replyStages: false })
  })

  it('refuses the approval queue when the boundary says the stages are off', async () => {
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(),
    })

    await expect(
      useCase({ queue: 'approval', replyQueuesEnabled: false }, accountAdmin),
    ).rejects.toMatchObject({ _tag: 'InboxError', code: 'forbidden' })
  })

  it('counts the closed folders by kind, as their lists total them', async () => {
    await seedPortfolio()
    await seed(
      makeItem({
        id: '7',
        propertyId: BLACK_SEA,
        status: 'closed',
        sourceType: 'feedback',
        sourceId: feedbackId('94a43000-0000-4000-8000-000000000007'),
      }),
    )
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(),
    })

    await expect(useCase({ queue: 'replied' }, accountAdmin)).resolves.toEqual({
      queue: 'replied',
      total: 1,
      byProperty: { [RILA]: 1 },
      replyStages: true,
    })
    await expect(useCase({ queue: 'handled' }, accountAdmin)).resolves.toEqual({
      queue: 'handled',
      total: 1,
      byProperty: { [BLACK_SEA]: 1 },
      replyStages: true,
    })
  })

  it('rejects a caller without inbox.read', async () => {
    const useCase = getInboxPropertyCounts({
      repo,
      staffPublicApi: allAccessStaffApi,
      replyLookup: replyLookup(),
    })

    await expect(
      useCase({ queue: 'open' }, { ...member, effectivePermissions: new Set() }),
    ).rejects.toMatchObject({ _tag: 'InboxError', code: 'forbidden' })
  })
})
