// The Older rule on PostgreSQL (ADR 0057, amended 2027-01-02): which open
// Reviews from before the day a Property's Inbox starts are listed under Older,
// which stay in Needs reply and All open, and that every other place that counts
// open work leaves out the same ones.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Pool } from 'pg'
import { createAttentionSignalsAdapter } from '#/contexts/reporting/property-overview/attention-signals.adapter.server'
import { createFleetOverviewProjectionAdapter } from '#/contexts/reporting/property-overview/fleet-overview-projection.adapter.server'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import {
  inboxItemId,
  organizationId,
  propertyId,
  userId,
  type ReviewId,
} from '#/shared/domain/ids'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  excludeCycle,
  seedOrdinaryItem,
  seedRestatedRevisionItem,
} from '#/shared/testing/restated-revision-fixtures'
import type { InboxItem } from '../domain/inbox-types'
import { inboxItemStatusChanged } from '../domain/inbox-events'
import { createResponseTargetStore } from '../response-targets/store.server'
import { getInboxItems } from './get-inbox-items.server'
import { getInboxPropertyCounts } from './get-inbox-property-counts.server'
import { getInboxQueueCounts } from './get-inbox-queue-counts.server'
import type { InboxFilters } from './inbox-repository.port.server'
import type { InboxQueue } from './inbox-queues.contracts'
import { createInboxNotificationLookup } from './notification-lookup.server'
import type { ReplyLookupPort } from './reply-lookup.port.server'
import { emptyReplyLookup } from './inbox-test-doubles.test-fixtures'
import { createAtomicInboxCommandStore } from './command-store.server'
import {
  buildFixtureItem,
  clearInboxOrganization,
  createInboxUseCaseDatabase,
  dropInboxOrganization,
  fixtureUuid,
  seedInboxOrganization,
  setInboxStart,
  setStoredManagerPriority,
} from './inbox-database.test-fixtures'

const SCOPE = 'older-reviews'
const ORG = organizationId('org-older-reviews-test')
const HOTEL = propertyId(fixtureUuid(SCOPE, 'hotel'))
const SECOND_HOTEL = propertyId(fixtureUuid(SCOPE, 'second-hotel'))
const VIEWER = userId('older-reviews-viewer')
const ISSUE = '94c10000-0000-4000-8000-000000000001'

const LINE = new Date('2026-12-11T22:00:00.000Z')
const BEFORE_LINE = new Date('2026-12-11T21:59:59.000Z')
const NOW = new Date('2027-01-02T12:00:00.000Z')

const MANAGER: AuthContext = {
  organizationId: ORG,
  userId: VIEWER,
  role: 'AccountAdmin',
}

let pool: Pool
let seed: ReturnType<typeof createInboxUseCaseDatabase>['seed']
let commandStore: ReturnType<typeof createInboxUseCaseDatabase>['commandStore']

beforeAll(async () => {
  pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 2 })
  ;({ seed, commandStore } = createInboxUseCaseDatabase(pool))
  await seedInboxOrganization(pool, ORG, [HOTEL, SECOND_HOTEL])
})

beforeEach(async () => {
  await clearInboxOrganization(pool, ORG)
  await setInboxStart(pool, HOTEL, LINE)
  await setInboxStart(pool, SECOND_HOTEL, null)
})

afterAll(async () => {
  await dropInboxOrganization(pool, ORG)
  await pool.end()
})

const everyProperty: StaffPublicApi = {
  getAccessiblePropertyIds: async () => null,
  getAssignedPortals: async () => [],
}

const ESCALATED = { isEscalated: true, escalatedAt: NOW, escalatedBy: VIEWER } as const

/** One open Review per name, dated one second before the line unless its fields say otherwise. */
async function seeded<Name extends string>(
  fields: Readonly<Record<Name, Partial<InboxItem>>>,
): Promise<Readonly<Record<Name, InboxItem>>> {
  const items = Object.entries<Partial<InboxItem>>(fields).map(([name, overrides]) => [
    name,
    buildFixtureItem({
      organizationId: ORG,
      scope: SCOPE,
      label: name,
      status: overrides.status ?? 'open',
      propertyId: overrides.propertyId ?? HOTEL,
      sourceType: overrides.sourceType ?? 'review',
      at: NOW,
      overrides: { sourceDate: BEFORE_LINE, ...overrides },
    }),
  ])
  const byName = Object.fromEntries(items) as Record<Name, InboxItem>
  await seed(...Object.values<InboxItem>(byName))
  return byName
}

type Lookups = Readonly<{
  awaiting?: InboxItem
  urgentByAi?: InboxItem
  mentioningIssue?: ReadonlyArray<InboxItem>
}>

const reviewIdsOf = (...items: ReadonlyArray<InboxItem | undefined>) =>
  items.flatMap((item) => (item ? [item.sourceId as ReviewId] : []))

const stagesOf = ({ awaiting }: Lookups): ReplyLookupPort => ({
  ...emptyReplyLookup,
  findReviewIdsByReplyStage: async () => ({
    awaiting: reviewIdsOf(awaiting),
    waiting: [],
  }),
})

/** A manager opens closed work again, which starts its second Handling Cycle. */
async function reopen(item: InboxItem): Promise<void> {
  await commandStore.reopenReviewCycle({
    item,
    expected: { cycleNumber: 1, sourceRevision: 1, stateRevision: 1 },
    reason: 'internal_follow_up_still_needed',
    explanation: null,
    fact: inboxItemStatusChanged({
      inboxItemId: item.id,
      organizationId: ORG,
      propertyId: item.propertyId,
      oldStatus: 'closed',
      newStatus: 'open',
      userId: VIEWER,
      occurredAt: NOW,
    }),
    now: NOW,
  })
}

/** Everything a removed member held, and what the urgent notice about it is told. */
async function releaseFromRemovedMember() {
  const store = createAtomicInboxCommandStore(getDb(), async () => ({
    allowed: false,
    reason: 'assignee_assignment_denied',
  }))
  const { released } = await store.releaseIneligibleAssignmentsForUser({
    organizationId: ORG,
    userId: VIEWER,
    actorId: null,
    releaseReason: 'member_offboarded',
    at: NOW,
  })
  const held = await pool.query(
    'SELECT 1 FROM inbox_items WHERE organization_id = $1 AND assigned_to IS NOT NULL',
    [ORG],
  )
  const facts = await pool.query<{ payload: { releases: unknown } }>(
    `SELECT payload FROM outbox_events
      WHERE organization_id = $1
        AND event_type = 'inbox.inbox_items.assignments_released'`,
    [ORG],
  )
  return {
    released,
    stillHeld: held.rows.length,
    toReassign: facts.rows.map((row) => row.payload.releases),
  }
}

/** Lists a queue through the use case, by the names the rows were seeded under. */
function inbox(items: Readonly<Record<string, InboxItem>>, lookups: Lookups = {}) {
  const nameOf = new Map(Object.entries(items).map(([name, item]) => [item.id, name]))
  const { repo } = createInboxUseCaseDatabase(pool, {
    readCurrentReviewAnalysis: async () => ({ status: 'none' }),
    findCurrentReviewIdsByAttention: async ({ attention }) =>
      attention.includes('urgent') ? reviewIdsOf(lookups.urgentByAi) : [],
    findCurrentReviewIdsByIssue: async () =>
      reviewIdsOf(...(lookups.mentioningIssue ?? [])),
  })
  const list = getInboxItems({
    repo,
    staffPublicApi: everyProperty,
    replyLookup: stagesOf(lookups),
    viewRepo: {
      getLastInboxView: async () => null,
      stampLastInboxView: async () => NOW,
    },
    clock: () => NOW,
  })
  return async (
    queue: InboxQueue | undefined,
    filters: InboxFilters = {},
    replyQueuesEnabled?: boolean,
  ) => {
    const page = await list({ queue, filters, replyQueuesEnabled }, MANAGER)
    // The list and its total are the same set, whichever side of the rule it shows.
    expect(page.totalCount).toBe(page.items.length)
    return page.items.map((row) => nameOf.get(row.id)).sort()
  }
}

const inboxCounts = (lookups: Lookups) => {
  const deps = {
    repo: createInboxUseCaseDatabase(pool).repo,
    staffPublicApi: everyProperty,
    replyLookup: stagesOf(lookups),
  }
  return {
    queues: () => getInboxQueueCounts(deps)({}, MANAGER),
    atHotel: async (queue: InboxQueue) =>
      (await getInboxPropertyCounts(deps)({ queue }, MANAGER)).byProperty[HOTEL] ?? 0,
  }
}

/**
 * What every place that counts the hotel's open work says, each through the
 * statement that place runs. None is derived from another.
 */
async function waitingByPlace(
  items: Readonly<Record<string, InboxItem>>,
  lookups: Lookups = {},
) {
  const db = getDb()
  const listed = inbox(items, lookups)
  const counts = inboxCounts(lookups)
  const queues = await counts.queues()
  const overview = await createAttentionSignalsAdapter(db, () => NOW).getAttentionCounts(
    ORG,
    HOTEL,
  )
  const propertyList = await createFleetOverviewProjectionAdapter(db).read({
    organizationId: ORG,
    accessiblePropertyIds: null,
    goalReadEnabled: false,
    cursor: null,
    now: NOW,
  })
  return {
    needsReply: queues.reply,
    needsReplyList: (await listed('reply')).length,
    allOpen: queues.open,
    allOpenList: (await listed('open')).length,
    allOpenAtHotel: await counts.atHotel('open'),
    overview: overview.itemsToTriage,
    propertyListRow: propertyList.rows.find((row) => row.propertyId === HOTEL)
      ?.needsAttention,
    propertyListTotal: propertyList.summary.totalAttention,
    importNotice: await createInboxNotificationLookup(db).countOpenReviewItemsForProperty(
      HOTEL,
      ORG,
    ),
    menu: await createInboxUseCaseDatabase(pool).repo.countOpenSince(ORG, null),
  }
}

/** The same number at every place, but for the ones named apart. */
const everywhere = (
  count: number,
  apart: Partial<Awaited<ReturnType<typeof waitingByPlace>>> = {},
) => ({
  needsReply: count,
  needsReplyList: count,
  allOpen: count,
  allOpenList: count,
  allOpenAtHotel: count,
  overview: count,
  propertyListRow: count,
  propertyListTotal: count,
  importNotice: count,
  menu: count,
  ...apart,
})

/** Seven open Reviews of the hotel, five of them work, and an older one elsewhere. */
async function seedBothSidesOfTheLine() {
  await setInboxStart(pool, SECOND_HOTEL, LINE)
  const items = await seeded({
    onTheLine: { sourceDate: LINE },
    afterIt: { sourceDate: NOW },
    older: {},
    olderAssignedToMe: { assignedTo: VIEWER },
    escalated: ESCALATED,
    setToUrgent: {},
    reopened: { status: 'closed', closedAt: NOW },
    olderAtSecondHotel: { propertyId: SECOND_HOTEL },
  })
  await setStoredManagerPriority(pool, items.setToUrgent.id, 'urgent', VIEWER, NOW)
  await reopen(items.reopened)
  return items
}

describe.sequential('Older rule: Reviews from before the day the Inbox starts', () => {
  it('draws the line at the moment the Inbox starts', async () => {
    const listed = inbox(await seeded({ before: {}, onTheLine: { sourceDate: LINE } }))

    expect(await listed('older')).toEqual(['before'])
    expect(await listed('reply')).toEqual(['onTheLine'])
    expect(await listed('open')).toEqual(['onTheLine'])
  })

  it('keeps a Review a person escalated or set to Urgent as work', async () => {
    const items = await seeded({
      escalated: ESCALATED,
      resolved: {
        ...ESCALATED,
        escalationResolvedAt: NOW,
        escalationResolvedBy: VIEWER,
      },
      setToUrgent: {},
      setToHigh: {},
    })
    await setStoredManagerPriority(pool, items.setToUrgent.id, 'urgent', VIEWER, NOW)
    await setStoredManagerPriority(pool, items.setToHigh.id, 'high', VIEWER, NOW)
    const listed = inbox(items)

    expect(await listed('reply')).toEqual(['escalated', 'setToUrgent'])
    expect(await listed('open')).toEqual(['escalated', 'setToUrgent'])
    expect(await listed('older')).toEqual(['resolved', 'setToHigh'])
  })

  it('does not read the level AI suggests', async () => {
    const items = await seeded({ urgentByAi: {} })
    const listed = inbox(items, { urgentByAi: items.urgentByAi })

    expect(await listed('older', { attention: ['urgent'] })).toEqual(['urgentByAi'])
    expect(await listed('reply', { attention: ['urgent'] })).toEqual([])
  })

  it('counts a later Handling Cycle as new work', async () => {
    const items = await seeded({
      firstCycle: {},
      reopened: { status: 'closed', closedAt: NOW },
    })
    await reopen(items.reopened)
    const listed = inbox(items)

    expect(await listed('reply')).toEqual(['reopened'])
    expect(await listed('older')).toEqual(['firstCycle'])
  })

  it('takes a second cycle nobody caused for no new work', async () => {
    const itemId = fixtureUuid(SCOPE, 'restated')
    const review = { organizationId: ORG, propertyId: HOTEL, itemId }
    await seedRestatedRevisionItem(pool, {
      ...review,
      reviewId: fixtureUuid(SCOPE, 'review:restated'),
      outcome: 'open',
    })
    const { atHotel } = inboxCounts({})

    // Unmarked, the cycle reads as a customer's edit.
    expect([await atHotel('reply'), await atHotel('older')]).toEqual([1, 0])

    await excludeCycle(pool, { ...review, cycleNumber: 2 })
    expect([await atHotel('reply'), await atHotel('older')]).toEqual([0, 1])
    expect(await waitingByPlace({})).toEqual(everywhere(0))
  })

  it('leaves private feedback of any age where it is', async () => {
    const listed = inbox(await seeded({ oldFeedback: { sourceType: 'feedback' } }))

    expect(await listed('feedback')).toEqual(['oldFeedback'])
    expect(await listed('open')).toEqual(['oldFeedback'])
    expect(await listed('older')).toEqual([])
  })

  it('has nothing older at a Property without a line', async () => {
    await setInboxStart(pool, HOTEL, null)
    const listed = inbox(await seeded({ old: {} }))

    expect(await listed('older')).toEqual([])
    expect(await listed('reply')).toEqual(['old'])
  })

  it('measures each Review against the line of its own Property', async () => {
    await setInboxStart(pool, SECOND_HOTEL, new Date('2026-01-01T00:00:00.000Z'))
    const listed = inbox(
      await seeded({ atHotel: {}, atSecondHotel: { propertyId: SECOND_HOTEL } }),
    )

    expect(await listed('older')).toEqual(['atHotel'])
    expect(await listed('reply')).toEqual(['atSecondHotel'])
  })

  it('shows an older Review with a reply in flight in its stage only', async () => {
    const items = await seeded({ awaiting: {}, unanswered: {} })
    const listed = inbox(items, { awaiting: items.awaiting })

    expect(await listed('approval')).toEqual(['awaiting'])
    expect(await listed('older')).toEqual(['unanswered'])
    expect(await listed('reply')).toEqual([])
    expect(await listed('open')).toEqual([])
  })

  it('keeps an older Review assigned to the viewer in Mine', async () => {
    const listed = inbox(
      await seeded({ assignedToMe: { assignedTo: VIEWER }, unassigned: {} }),
    )

    expect(await listed('mine')).toEqual(['assignedToMe'])
    expect(await listed('older')).toEqual(['assignedToMe', 'unassigned'])
  })

  it('lists every age in All open for a named period or topic, and still splits the other two', async () => {
    const items = await seeded({ before: {}, after: { sourceDate: NOW } })
    const listed = inbox(items, { mentioningIssue: [items.before, items.after] })
    const period = { sourceDateFrom: new Date('2026-12-01T00:00:00Z') }

    expect(await listed('open')).toEqual(['after'])
    expect(await listed('open', period)).toEqual(['after', 'before'])
    expect(await listed('open', { sourceDateTo: NOW })).toEqual(['after', 'before'])
    expect(await listed('open', { issueId: ISSUE })).toEqual(['after', 'before'])
    expect(await listed('reply', period)).toEqual(['after'])
    expect(await listed('older', period)).toEqual(['before'])
  })

  it('splits All open under every other filter, and never a list without a queue', async () => {
    const listed = inbox(await seeded({ before: {}, after: { sourceDate: NOW } }))

    expect(
      await listed('open', { platform: 'google', sourceType: 'review', sort: 'oldest' }),
    ).toEqual(['after'])
    expect(await listed(undefined, { status: 'open' })).toEqual(['after', 'before'])
  })

  it('answers Older without reply stages, holding every older Review', async () => {
    const items = await seeded({ awaiting: {}, unanswered: {}, new: { sourceDate: NOW } })
    const listed = inbox(items, { awaiting: items.awaiting })

    expect(await listed('older', {}, false)).toEqual(['awaiting', 'unanswered'])
    expect(await listed('reply', {}, false)).toEqual(['new'])
  })

  it('gives one number at every place that counts open work', async () => {
    const items = await seedBothSidesOfTheLine()
    const { atHotel } = inboxCounts({})

    expect(await waitingByPlace(items)).toEqual(everywhere(5))
    // Nothing is lost between the two lists: together they hold all seven.
    expect(await atHotel('older')).toBe(2)
    expect((await atHotel('reply')) + (await atHotel('older'))).toBe(7)

    await setInboxStart(pool, HOTEL, null)
    expect(await waitingByPlace(items)).toEqual(everywhere(7))
  })

  it('tells private feedback and a reply waiting for approval apart at every place', async () => {
    const before = await seedBothSidesOfTheLine()
    const added = await seeded({ feedback: { sourceType: 'feedback' }, awaiting: {} })
    const lookups = { awaiting: added.awaiting }

    // Private feedback is open work but no review that needs a reply. The older
    // Review whose reply waits for approval is in that stage only.
    expect(await waitingByPlace({ ...before, ...added }, lookups)).toEqual(
      everywhere(6, { needsReply: 5, needsReplyList: 5, importNotice: 5 }),
    )
    expect((await inboxCounts(lookups).queues()).approval).toBe(1)
  })

  it('releases every item of a removed member and asks only for the ones that are work', async () => {
    await setInboxStart(pool, SECOND_HOTEL, LINE)
    const held = { assignedTo: VIEWER }
    const items = await seeded({
      // First by id, and still not the item the notice is about.
      older: { ...held, id: inboxItemId('00000000-0000-4000-8000-000000000001') },
      anotherOlder: held,
      onTheLine: { ...held, sourceDate: LINE },
      olderAtSecondHotel: { ...held, propertyId: SECOND_HOTEL },
    })

    expect(await releaseFromRemovedMember()).toEqual({
      released: 4,
      stillHeld: 0,
      toReassign: [
        [{ propertyId: HOTEL, anchorInboxItemId: items.onTheLine.id, count: 1 }],
      ],
    })
  })

  it('asks for nothing when a removed member held older Reviews only', async () => {
    await seeded({ older: { assignedTo: VIEWER } })

    expect(await releaseFromRemovedMember()).toEqual({
      released: 1,
      stillHeld: 0,
      toReassign: [],
    })
  })

  it('lists and releases a Review whose stored Property key is no UUID', async () => {
    const items = await seeded({ retained: { assignedTo: VIEWER } })
    await pool.query('UPDATE inbox_items SET property_id = $2 WHERE id = $1', [
      items.retained.id,
      'retained-key',
    ])

    expect(await inbox(items)('open')).toEqual(['retained'])
    expect(await releaseFromRemovedMember()).toMatchObject({ released: 1, stillHeld: 0 })
  })

  it('counts no overdue Review that All open leaves out', async () => {
    for (const [label, startAt] of [
      ['overdue-older', BEFORE_LINE],
      ['overdue-on-the-line', LINE],
    ] as const) {
      await seedOrdinaryItem(pool, {
        organizationId: ORG,
        propertyId: HOTEL,
        reviewId: fixtureUuid(SCOPE, `review:${label}`),
        itemId: fixtureUuid(SCOPE, label),
        startAt,
        outcome: 'open',
      })
    }
    const overdue = await createResponseTargetStore(
      getDb(),
    ).getGoogleReviewTargetCountsByProperty({
      organizationId: ORG,
      propertyIds: [HOTEL],
      now: NOW,
    })

    expect(overdue.get(HOTEL)).toEqual({
      activeCount: 1,
      overdueCount: 1,
      oldestOverdueItemId: fixtureUuid(SCOPE, 'overdue-on-the-line'),
    })
    expect(await inboxCounts({}).atHotel('open')).toBe(1)
  })
})
