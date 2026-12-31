// The Guest Voice server functions over the real page and detail reads, with the reader's
// side stood in for: the tenant context and the session behind it, the execution policy,
// Identity's grants, the Inbox and Review. Every built-in role holds `dashboard.read`,
// `inbox.read` and `review.read` together, so a reader refused the Inbox or Review alone
// is a context with its own permissions and scopes.
import { aroundEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withStartContext } from '#/shared/testing/tanstack-start-als'
import type * as AuthModule from '#/shared/auth/auth'
import type * as ExecutionPolicyModule from '#/shared/auth/execution-policy'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import type { AuthContext } from '#/shared/domain/auth-context'
import { propertyId } from '#/shared/domain/ids'
import type { DataScope } from '#/shared/domain/data-scope'
import type { Permission } from '#/shared/domain/permissions'
import type { Role } from '#/shared/domain/roles'
import { getLogger } from '#/shared/observability/logger'

const mocks = vi.hoisted(() => ({
  readGuestVoiceV2: vi.fn(),
  readGuestVoiceDetail: vi.fn(),
  readGuestVoiceMatches: vi.fn(),
  getInboxItems: vi.fn(),
  headersFromContext: vi.fn(),
  resolveTenantContext: vi.fn(),
  requireExecutionAllowed: vi.fn(),
  decide: vi.fn(),
  getAccessiblePropertyIds: vi.fn(),
  getReviewInboxItemIds: vi.fn(),
  readCurrentSourceMembers: vi.fn(),
  resolveSessionOrganization: vi.fn(),
  getActiveMember: vi.fn(),
}))

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)
vi.mock('#/composition', () => ({
  getContainer: () => ({
    clock: () => new Date('2026-08-20T03:00:00.000Z'),
    aiPublicApi: {
      readGuestVoiceV2: mocks.readGuestVoiceV2,
      readGuestVoiceDetail: mocks.readGuestVoiceDetail,
      readGuestVoiceMatches: mocks.readGuestVoiceMatches,
    },
    identityPublicApi: {
      people: { getAccessiblePropertyIds: mocks.getAccessiblePropertyIds },
    },
    inboxPublicApi: {
      getReviewInboxItemIds: mocks.getReviewInboxItemIds,
      getInboxItems: mocks.getInboxItems,
    },
    reviewPublicApi: { readCurrentSourceMembers: mocks.readCurrentSourceMembers },
  }),
}))
vi.mock('#/shared/auth/headers', () => ({ headersFromContext: mocks.headersFromContext }))
vi.mock('#/shared/auth/middleware', () => ({
  resolveTenantContext: mocks.resolveTenantContext,
}))
vi.mock('#/shared/auth/session-organization', () => ({
  resolveSessionOrganization: mocks.resolveSessionOrganization,
}))
vi.mock('#/shared/auth/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthModule>()),
  getAuth: () => ({ api: { getActiveMember: mocks.getActiveMember } }),
}))
vi.mock('#/shared/auth/execution-policy', async (importOriginal) => {
  const actual = await importOriginal<typeof ExecutionPolicyModule>()
  return {
    ...actual,
    requireExecutionAllowed: mocks.requireExecutionAllowed,
    getExecutionPolicy: () => ({ decide: mocks.decide }),
  }
})

import {
  createReadGuestVoiceDetail,
  createReadGuestVoiceMatches,
} from '#/contexts/ai/guest-voice/get-detail.server'
import { createReadGuestVoiceV2 } from '#/contexts/ai/guest-voice/get-guest-voice.server'
import {
  AC,
  ADMIN,
  analysed,
  counted,
  END,
  GROUP,
  harness,
  id,
  itemOf,
  MANAGER,
  ORGANIZATION_ID,
  PROPERTY_ID,
} from '#/contexts/ai/guest-voice/read.test-fixtures'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceDetailTarget,
  type GuestVoicePageRead,
} from '../guest-voice/contracts'
import { getGuestVoiceDetailFn, getGuestVoiceInboxFn } from './guest-voice-details'
import { guestVoiceLinkAccess } from './guest-voice-evidence.server'
import { getGuestVoiceV2Fn } from './guest-voice-v2'

const HEADERS = new Headers({ cookie: 'better-auth.session_token=reader' })
const DATES = { startLocalDate: '2026-07-22', endLocalDate: END }
const STAFF = 'a0000000-0000-4000-8000-000000000003'
const HEALTH: GuestVoiceDetailTarget = {
  kind: 'concern',
  issueId: null,
  reason: 'health',
}
const BETTER_AUTH_ROLE: Readonly<Record<Role, string>> = {
  AccountAdmin: 'owner',
  PropertyManager: 'admin',
  Member: 'member',
}

/** A reader whose permissions and scopes are stated rather than a built-in role's. */
function reader(
  scopes: Readonly<Partial<Record<Permission, DataScope>>>,
  role: Role = 'PropertyManager',
): AuthContext {
  const granted = Object.entries(scopes) as [Permission, DataScope][]
  return {
    ...ADMIN,
    role,
    effectivePermissions: new Set(granted.map(([permission]) => permission)),
    scopeByPermission: new Map(granted),
  }
}

/** Reads every dashboard; searches the Inbox and Review only where assigned. */
const ASSIGNED_SEARCH = reader({
  'dashboard.read': 'organization',
  'inbox.read': 'assigned-properties',
  'review.read': 'assigned-properties',
})
/** May open the Inbox, but holds no `review.read`. */
const NO_REVIEW = reader({
  'dashboard.read': 'organization',
  'inbox.read': 'organization',
})

/** The request's tenant context, and the live session and member behind it. */
function signIn(context: AuthContext) {
  mocks.resolveTenantContext.mockResolvedValue(context)
  mocks.resolveSessionOrganization.mockResolvedValue({
    session: { user: { id: context.userId } },
    activeOrgId: context.organizationId,
  })
  mocks.getActiveMember.mockResolvedValue({
    id: 'member-1',
    userId: context.userId,
    organizationId: context.organizationId,
    role: BETTER_AUTH_ROLE[context.role],
  })
}

/** The real reads over one Property's doubles, behind the server functions. */
function property(options: Parameters<typeof harness>[0]) {
  const h = harness(options)
  mocks.readGuestVoiceV2.mockImplementation(createReadGuestVoiceV2(h.deps))
  mocks.readGuestVoiceDetail.mockImplementation(createReadGuestVoiceDetail(h.deps))
  mocks.readGuestVoiceMatches.mockImplementation(createReadGuestVoiceMatches(h.deps))
  mocks.getReviewInboxItemIds.mockImplementation(
    ({ reviewIds }: { reviewIds: string[] }) => h.inboxItemIds(reviewIds),
  )
  mocks.readCurrentSourceMembers.mockImplementation(h.currentSourceMembers)
  return h
}

/** Three comments and one rating without one, the year too small for patterns. */
const small = () => ({
  population: [
    counted(1, '2026-08-10'),
    counted(2, '2026-08-12', { rating: 1 }),
    counted(3, '2026-08-12'),
    counted(4, '2026-07-30', { hasText: false }),
  ],
  analysed: [
    analysed(1, '2026-08-10'),
    analysed(2, '2026-08-12', [], { urgentReason: 'health', rating: 1 }),
    analysed(3, '2026-08-12'),
  ],
})

/** Ten assessed comments, two of them praising a team member by name. */
const busy = () => {
  const days = Array.from(
    { length: 10 },
    (_, n) => `2026-08-${String(n + 1).padStart(2, '0')}`,
  )
  const staff = {
    topic: 'staff_service',
    polarity: 'positive',
    issueGroupId: STAFF,
    namesPerson: 'team_member',
    cause: null,
  } as const
  return {
    population: days.map((day, n) => counted(n + 1, day)),
    analysed: days.map((day, n) =>
      analysed(n + 1, day, n < 2 ? [staff] : [{ issueGroupId: AC }]),
    ),
    groups: [
      GROUP,
      {
        id: STAFF,
        topic: 'staff_service',
        canonicalThing: null,
        displayName: null,
        hidden: false,
      },
    ],
  } as const
}

const contract = { propertyId: PROPERTY_ID, contract: GUEST_VOICE_CONTRACT } as const
const readPage = () => getGuestVoiceV2Fn({ data: { ...contract, range: '90d' } })
const detailRequest = { ...contract, range: '30d' } as const
const readDetail = (target: GuestVoiceDetailTarget = HEALTH, dates = DATES) =>
  getGuestVoiceDetailFn({ data: { ...detailRequest, ...dates, target } })

const TOPIC: GuestVoiceDetailTarget = { kind: 'topic', topic: 'facilities_equipment' }

function fullPage(page: GuestVoicePageRead) {
  if (page.status !== 'ready')
    throw new Error(`expected the full page, got ${page.status}`)
  return page
}

/** The Inbox decision permits these many asks in turn, then refuses every later one. */
function permitsFirst(asks: number) {
  for (let ask = 0; ask < asks; ask += 1)
    mocks.decide.mockResolvedValueOnce({ allowed: true })
  mocks.decide.mockResolvedValue({ allowed: false })
}

const REVIEW_ID = /^0{8}-0{4}-4000-8000-\d{12}$/u
const HIDDEN_KEYS = new Set([
  'reviewId',
  'quote',
  'quotes',
  'snippet',
  'excerpt',
  'sentences',
  'sentenceNumbers',
  'sentenceRanges',
  'start',
  'end',
  'offset',
  'offsets',
])

/**
 * Every place an answer shows an internal review id, an offset or a review's words: a row
 * that links a review carries its text only as null. Labels and lines are the product's.
 */
function exposures(value: unknown, path = '$'): readonly string[] {
  if (typeof value === 'string')
    return REVIEW_ID.test(value) ? [`${path} (review id)`] : []
  if (Array.isArray(value))
    return value.flatMap((item, index) => exposures(item, `${path}[${index}]`))
  if (value === null || typeof value !== 'object') return []
  const words =
    'inboxItemId' in value && 'text' in value && value.text !== null
      ? [`${path}.text (words)`]
      : []
  return Object.entries(value)
    .flatMap(([key, item]) => [
      ...(HIDDEN_KEYS.has(key) ? [`${path}.${key}`] : []),
      ...exposures(item, `${path}.${key}`),
    ])
    .concat(words)
}

/** Every place an answer leads somewhere: an Inbox item or an Inbox search. */
function destinations(value: unknown, path = '$'): readonly string[] {
  if (typeof value === 'string')
    return value.startsWith('b0000000-') || value.includes('/inbox') ? [path] : []
  if (Array.isArray(value))
    return value.flatMap((item, index) => destinations(item, `${path}[${index}]`))
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, item]) =>
    destinations(item, `${path}.${key}`),
  )
}

/** What a page counts, whoever reads it. */
function figures(page: GuestVoicePageRead) {
  if (!('coverage' in page)) throw new Error(`expected a period page, got ${page.status}`)
  const { inboxSearch: _search, ...rest } = page
  if (!('latestReviews' in rest)) return rest
  const { latestReviews: _rows, latestReviewCount: _count, ...counts } = rest
  return counts
}

aroundEach((run) => withStartContext(run))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.headersFromContext.mockResolvedValue(HEADERS)
  mocks.requireExecutionAllowed.mockResolvedValue(undefined)
  mocks.decide.mockResolvedValue({ allowed: true })
  mocks.getAccessiblePropertyIds.mockResolvedValue([PROPERTY_ID])
  signIn(ADMIN)
})

describe('a request from before the marker', () => {
  it.each([
    [
      'page',
      () =>
        getGuestVoiceV2Fn({ data: { propertyId: PROPERTY_ID, range: '90d' } } as never),
    ],
    [
      'detail',
      () =>
        getGuestVoiceDetailFn({
          data: { propertyId: PROPERTY_ID, range: '30d', ...DATES, target: HEALTH },
        } as never),
    ],
  ])('is told to reload before any reader or read runs (%s)', async (_, call) => {
    const h = property(small())

    await expect(call()).rejects.toMatchObject({
      _tag: 'StaleClient',
      code: 'stale_client',
      status: 409,
    })
    expect(mocks.resolveTenantContext).not.toHaveBeenCalled()
    expect(mocks.readGuestVoiceV2).not.toHaveBeenCalled()
    expect(mocks.readGuestVoiceDetail).not.toHaveBeenCalled()
    expect(h.dataReads()).toEqual([])
  })
})

describe('the Inbox search decision', () => {
  it('links the recent rows of a small Property for a reader who may search', async () => {
    property(small())

    const page = await readPage()

    expect(page).toMatchObject({
      status: 'not_enough_reviews',
      inboxSearch: 'permitted',
      allReviewCount: 4,
      latestReviewCount: 3,
    })
    expect(mocks.decide).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'inbox.read',
        propertyId: PROPERTY_ID,
        executionKind: 'interactive',
      }),
    )
    expect(exposures(page)).toEqual([])
  })

  it('tells a permitted empty search apart from a refusal, with the same counts', async () => {
    property(small())
    const permitted = await readPage()
    mocks.getReviewInboxItemIds.mockResolvedValue(new Map())
    const empty = await readPage()
    mocks.decide.mockResolvedValue({ allowed: false })
    const refused = await readPage()

    expect(empty).toMatchObject({ inboxSearch: 'permitted', latestReviewCount: 0 })
    expect(refused).toMatchObject({ inboxSearch: 'denied', latestReviewCount: 0 })
    expect(figures(empty)).toEqual(figures(permitted))
    expect(figures(refused)).toEqual(figures(permitted))
    expect(destinations(empty)).toEqual([])
    expect(destinations(refused)).toEqual([])
  })

  it('looks nothing up for a reader refused the Inbox', async () => {
    property(small())
    mocks.decide.mockResolvedValue({ allowed: false })

    const page = await readPage()

    expect(page).toMatchObject({ inboxSearch: 'denied', latestReviews: [] })
    expect(mocks.getReviewInboxItemIds).not.toHaveBeenCalled()
    expect(mocks.readCurrentSourceMembers).not.toHaveBeenCalled()
  })

  it('looks nothing up for a reader without review.read', async () => {
    property(small())
    signIn(NO_REVIEW)

    const page = await readPage()

    expect(page).toMatchObject({ inboxSearch: 'denied', latestReviews: [] })
    expect(mocks.getReviewInboxItemIds).not.toHaveBeenCalled()
  })

  it('asks Identity for an assigned reader’s grants, and an unanswered set grants nothing', async () => {
    property(small())
    signIn(ASSIGNED_SEARCH)
    mocks.getAccessiblePropertyIds.mockResolvedValue(null)

    const page = await readPage()

    expect(mocks.getAccessiblePropertyIds).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      ASSIGNED_SEARCH.userId,
      false,
    )
    expect(page).toMatchObject({ inboxSearch: 'denied', latestReviews: [] })
  })

  it('withholds links when the decision cannot be read, and reports it', async () => {
    property(small())
    mocks.decide.mockRejectedValue(new Error('policy store down'))
    const warn = vi.spyOn(getLogger(), 'warn').mockImplementation(() => undefined)

    const page = await readPage()

    expect(page).toMatchObject({ inboxSearch: 'denied', allReviewCount: 4 })
    expect(warn).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      'Guest voice Inbox search check failed; links withheld',
    )
    warn.mockRestore()
  })

  it.each([
    ['with item ids found', new Map([[id(3), itemOf(id(3))]])],
    ['with none found', new Map<string, string>()],
  ])(
    'refuses the links of an assignment that went during the lookup (%s)',
    async (_, items) => {
      property(small())
      signIn(ASSIGNED_SEARCH)
      mocks.getAccessiblePropertyIds
        .mockResolvedValueOnce([PROPERTY_ID])
        .mockResolvedValueOnce([])
      mocks.getReviewInboxItemIds.mockResolvedValue(items)

      const page = await readPage()

      expect(mocks.getReviewInboxItemIds).toHaveBeenCalledTimes(1)
      expect(page).toMatchObject({
        inboxSearch: 'denied',
        allReviewCount: 4,
        latestReviewCount: 0,
      })
      expect(destinations(page)).toEqual([])
    },
  )
})

describe('the detail', () => {
  it('opens a serious report with its own item for a reader who may search', async () => {
    property(small())

    const detail = await readDetail()

    expect(detail).toMatchObject({
      status: 'ready',
      drawer: {
        kind: 'concern',
        reviewCount: 1,
        evidence: {
          access: 'permitted',
          examples: [{ inboxItemId: itemOf(id(2)), localDate: '2026-08-12', rating: 1 }],
        },
      },
    })
    expect(detail).not.toHaveProperty('inboxSearch')
    expect(exposures(detail)).toEqual([])
  })

  it.each([
    ['refused the Inbox', () => mocks.decide.mockResolvedValue({ allowed: false })],
    ['without review.read', () => signIn(NO_REVIEW)],
  ])('refuses the evidence, and keeps the count, for a reader %s', async (_, refuse) => {
    property(small())
    refuse()

    const detail = await readDetail()

    expect(detail).toMatchObject({
      status: 'ready',
      inboxSearch: 'denied',
      drawer: { reviewCount: 1, evidence: { access: 'refused' } },
    })
    expect(destinations(detail)).toEqual([])
    expect(mocks.getReviewInboxItemIds).not.toHaveBeenCalled()
  })

  it.each([
    ['with item ids found', true],
    ['with none found', false],
  ])(
    'refuses the evidence of an assignment that went during the lookup (%s)',
    async (_, found) => {
      property(small())
      signIn(ASSIGNED_SEARCH)
      mocks.getAccessiblePropertyIds
        .mockResolvedValueOnce([PROPERTY_ID])
        .mockResolvedValueOnce([])
      if (!found) mocks.getReviewInboxItemIds.mockResolvedValue(new Map())

      const detail = await readDetail()

      expect(mocks.getReviewInboxItemIds).toHaveBeenCalledTimes(1)
      expect(detail).toMatchObject({
        status: 'ready',
        inboxSearch: 'denied',
        drawer: { reviewCount: 1, evidence: { access: 'refused' } },
      })
      expect(destinations(detail)).toEqual([])
    },
  )
})

describe('the full page and its staff praise', () => {
  it('reads no example and shows no words, offsets or review ids', async () => {
    property(busy())

    const page = await readPage()

    expect(page).toMatchObject({
      status: 'ready',
      inboxSearch: 'permitted',
      staffPraise: {
        reviewCount: 2,
        inboxHref: `/inbox?propertyId=${PROPERTY_ID}&since=2026-05-23&until=${END}`,
      },
    })
    expect(mocks.getReviewInboxItemIds).not.toHaveBeenCalled()
    expect(mocks.readCurrentSourceMembers).not.toHaveBeenCalled()
    expect(exposures(page)).toEqual([])
    expect(destinations(page)).toEqual(['$.staffPraise.inboxHref'])
  })

  it('keeps the staff count and drops its search for a reader refused the Inbox', async () => {
    property(busy())
    mocks.decide.mockResolvedValue({ allowed: false })

    const page = await readPage()

    expect(page).toMatchObject({
      inboxSearch: 'denied',
      staffPraise: { reviewCount: 2, inboxHref: null },
    })
    expect(destinations(page)).toEqual([])
  })
})

describe('matching reviews', () => {
  const failure = { _tag: 'AuthError', code: 'policy_unavailable', status: 403 }
  const denied = { ...failure, code: 'scope_denied' }
  const unavailable = { _tag: 'AiError', code: 'source_unavailable', status: 503 }
  it.each([1, 2])(
    'distinguishes an outage from revoked access on recheck %i',
    async (checks) => {
      signIn(MANAGER)
      const h = property(small())
      const detail = await readDetail()
      if (detail.status !== 'ready' || !detail.drawer.reviewSet)
        throw new Error('Expected a matching review link')
      const { revision } = detail.drawer.reviewSet
      const data = { ...detailRequest, ...DATES, target: HEALTH, revision, limit: 10 }
      const read = () => getGuestVoiceInboxFn({ data })
      const item = { sourceId: id(2), reviewSourceRevision: 1 }
      const page = { items: [item], totalCount: 1 }
      mocks.getInboxItems.mockResolvedValue(page)
      permitsFirst(checks)
      mocks.decide.mockResolvedValueOnce({ allowed: false, reason: 'policy_unavailable' })

      await expect(read()).rejects.toMatchObject(failure)
      expect(mocks.getInboxItems).toHaveBeenCalledTimes(checks - 1)
      mocks.decide.mockResolvedValue({ allowed: true })
      const grants = mocks.getAccessiblePropertyIds
      grants.mockRejectedValueOnce(new Error('grants unavailable'))
      await expect(read()).rejects.toMatchObject(failure)
      h.readTrendPopulation.mockResolvedValueOnce({ status: 'policy_unavailable' })
      await expect(read()).rejects.toMatchObject(unavailable)
      h.currentSourceMembers.mockResolvedValueOnce({ status: 'read_failed' })
      await expect(read()).rejects.toMatchObject(unavailable)
      await expect(read()).resolves.toEqual(page)
      // The Inbox checks its own visible properties between the two gates.
      const refusal = { _tag: 'InboxError', code: 'forbidden', message: 'Denied' }
      mocks.getInboxItems.mockRejectedValueOnce(refusal)
      await expect(read()).rejects.toMatchObject({ code: 'forbidden', status: 403 })
      for (let i = 0; i < checks; i++) grants.mockResolvedValueOnce([PROPERTY_ID])
      grants.mockResolvedValueOnce([])
      await expect(read()).rejects.toMatchObject(denied)
      permitsFirst(checks)
      mocks.decide.mockResolvedValueOnce({ allowed: false, reason: 'scope_denied' })
      await expect(read()).rejects.toMatchObject(denied)
    },
  )
})

describe('one request’s Inbox side', () => {
  const links = () => guestVoiceLinkAccess(ADMIN, propertyId(PROPERTY_ID))

  it('asks again while the decision permits', async () => {
    const access = links()

    await expect(access.inboxSearch()).resolves.toBe('permitted')
    await expect(access.inboxSearch()).resolves.toBe('permitted')
    expect(mocks.decide).toHaveBeenCalledTimes(2)
  })

  it('holds a refusal: a later permission brings nothing back and is not asked for', async () => {
    const access = links()
    mocks.decide.mockResolvedValueOnce({ allowed: false })

    await expect(access.inboxSearch()).resolves.toBe('denied')
    await expect(access.inboxSearch()).resolves.toBe('denied')
    expect(mocks.decide).toHaveBeenCalledTimes(1)
  })

  it('lets a refusal found meanwhile stand over a slower permission', async () => {
    const access = links()
    let permit: (decision: Readonly<{ allowed: boolean }>) => void = () => undefined
    mocks.decide
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            permit = resolve
          }),
      )
      .mockResolvedValueOnce({ allowed: false })

    const slow = access.inboxSearch()
    await expect(access.inboxSearch()).resolves.toBe('denied')
    permit({ allowed: true })

    await expect(slow).resolves.toBe('denied')
  })
})

describe('the Inbox search, decided a last time before anything leaves', () => {
  it('withdraws the staff search of a full page refused at the last check, counts kept', async () => {
    property(busy())
    const permitted = fullPage(await readPage())
    permitsFirst(1)

    const refused = fullPage(await readPage())

    expect(refused).toMatchObject({
      inboxSearch: 'denied',
      staffPraise: { reviewCount: 2, inboxHref: null },
    })
    expect({
      ...refused,
      inboxSearch: 'permitted',
      staffPraise: permitted.staffPraise,
    }).toEqual(permitted)
    expect(destinations(refused)).toEqual([])
  })

  it.each([
    ['with its links', true],
    ['with nothing to link', false],
  ])('withdraws a small page refused at the last check (%s)', async (_, found) => {
    property(small())
    if (!found) mocks.getReviewInboxItemIds.mockResolvedValue(new Map())
    // The read's own two asks permit; the last one refuses.
    permitsFirst(2)

    const page = await readPage()

    expect(mocks.decide).toHaveBeenCalledTimes(3)
    expect(page).toMatchObject({
      status: 'not_enough_reviews',
      inboxSearch: 'denied',
      allReviewCount: 4,
      latestReviewCount: 0,
      latestReviews: [],
    })
    expect(destinations(page)).toEqual([])
  })

  it('withdraws the links of a detail refused at the last check, and says so', async () => {
    property(small())
    permitsFirst(2)

    const detail = await readDetail()

    expect(mocks.getReviewInboxItemIds).toHaveBeenCalledTimes(1)
    expect(detail).toMatchObject({
      status: 'ready',
      inboxSearch: 'denied',
      drawer: { reviewCount: 1, evidence: { access: 'refused' } },
    })
    expect(destinations(detail)).toEqual([])
  })

  it('clears links, dates and the staff search when the last check fails, counts kept', async () => {
    property(busy())
    mocks.decide
      .mockResolvedValueOnce({ allowed: true })
      .mockRejectedValueOnce(new Error('policy store down'))
    const warn = vi.spyOn(getLogger(), 'warn').mockImplementation(() => undefined)

    const page = await readPage()

    expect(page).toMatchObject({
      inboxSearch: 'denied',
      staffPraise: { reviewCount: 2, inboxHref: null },
    })
    expect(destinations(page)).toEqual([])
    expect(warn).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      'Guest voice Inbox search check failed; links withheld',
    )
    warn.mockRestore()
  })

  it.each([
    ['page', () => readPage()],
    ['detail', () => readDetail()],
  ])(
    'holds a refusal for the rest of the request, asking nothing more (%s)',
    async (_, read) => {
      property(small())
      // Refused at the first ask; every later ask would permit.
      mocks.decide.mockResolvedValueOnce({ allowed: false })

      const answer = await read()

      expect(mocks.decide).toHaveBeenCalledTimes(1)
      expect(answer).toMatchObject({ inboxSearch: 'denied' })
      expect(destinations(answer)).toEqual([])
      expect(mocks.getReviewInboxItemIds).not.toHaveBeenCalled()
      expect(mocks.readCurrentSourceMembers).not.toHaveBeenCalled()
    },
  )

  it('says a refusal at the top of a topic, found first or last', async () => {
    property(busy())
    const permitted = await readDetail(TOPIC)
    mocks.decide.mockResolvedValueOnce({ allowed: false })
    const refusedFirst = await readDetail(TOPIC)
    permitsFirst(1)
    const refusedLast = await readDetail(TOPIC)
    if (permitted.status !== 'ready') throw new Error('Missing topic')
    const { reviewSet, ...drawer } = permitted.drawer
    expect(reviewSet).toBeDefined()
    expect(refusedFirst).toEqual({ ...permitted, drawer, inboxSearch: 'denied' })
    expect(refusedLast).toEqual(refusedFirst)
  })

  it.each([
    ['not_found', {}, { kind: 'concern', issueId: AC, reason: 'health' } as const, DATES],
    ['refresh_required', {}, HEALTH, { ...DATES, startLocalDate: '2026-07-21' }],
    ['preparing', { head: 'missing_aggregate' } as const, HEALTH, DATES],
    [
      'failed',
      { populationFor: () => ({ status: 'policy_unavailable' }) },
      HEALTH,
      DATES,
    ],
    [
      'unknown_total',
      { populationFor: () => ({ status: 'limit_exceeded' }) },
      HEALTH,
      DATES,
    ],
  ])('says a refusal on a detail answered %s', async (status, options, target, dates) => {
    property({ ...small(), ...options })
    const permitted = await readDetail(target, dates)
    mocks.decide.mockResolvedValue({ allowed: false })

    const refused = await readDetail(target, dates)

    expect(permitted).toMatchObject({ contract: GUEST_VOICE_CONTRACT, status })
    expect(permitted).not.toHaveProperty('inboxSearch')
    expect(refused).toEqual({ ...permitted, inboxSearch: 'denied' })
  })

  it('asks the Inbox nothing for a disabled read, nor a page without a period', async () => {
    property({ ...small(), consent: null })
    const disabled = { contract: GUEST_VOICE_CONTRACT, status: 'disabled' }

    await expect(readPage()).resolves.toEqual(disabled)
    await expect(readDetail()).resolves.toEqual(disabled)
    property({ ...small(), populationFor: () => ({ status: 'limit_exceeded' }) })
    await expect(readPage()).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'unknown_total',
    })
    expect(mocks.decide).not.toHaveBeenCalled()
    expect(mocks.getAccessiblePropertyIds).not.toHaveBeenCalled()
  })
})

describe('the reader, checked again before anything leaves', () => {
  it('asks the live session and member with the request’s own headers', async () => {
    property(small())

    await readPage()

    expect(mocks.resolveTenantContext).toHaveBeenCalledWith(HEADERS)
    expect(mocks.resolveSessionOrganization).toHaveBeenCalledWith(HEADERS)
    expect(mocks.getActiveMember).toHaveBeenCalledWith({ headers: HEADERS })
    // Admission, then the same reader's dashboard read once more after the read.
    expect(mocks.requireExecutionAllowed).toHaveBeenCalledTimes(2)
    expect(mocks.requireExecutionAllowed).toHaveBeenLastCalledWith({
      actor: ADMIN,
      action: 'dashboard.read',
      propertyId: PROPERTY_ID,
    })
  })

  const FORBIDDEN = { _tag: 'AuthError', code: 'forbidden', status: 403 }
  const AI_FORBIDDEN = { _tag: 'AiError', code: 'forbidden', status: 403 }
  const authRefusal = (code: string) =>
    new ServerFunctionError('AuthError', code, code, 403)
  const changes = [
    [
      'a role changed',
      () =>
        mocks.getActiveMember.mockResolvedValue({
          userId: ADMIN.userId,
          organizationId: ORGANIZATION_ID,
          role: 'admin',
        }),
    ],
    ['a membership gone', () => mocks.getActiveMember.mockResolvedValue(null)],
    [
      'another user signed in',
      () =>
        mocks.resolveSessionOrganization.mockResolvedValue({
          session: { user: { id: 'someone-else' } },
          activeOrgId: ORGANIZATION_ID,
        }),
    ],
    [
      'another Organization chosen',
      () =>
        mocks.resolveSessionOrganization.mockResolvedValue({
          session: { user: { id: ADMIN.userId } },
          activeOrgId: '99999999-9999-4999-8999-999999999999',
        }),
    ],
  ] as const

  // A read that looks links up is checked below with the reader changing mid-lookup.
  it.each(changes)('releases no disabled read after %s', async (_change, change) => {
    property({ ...small(), consent: null })
    change()

    await expect(readPage()).rejects.toMatchObject(FORBIDDEN)
    await expect(readDetail()).rejects.toMatchObject(FORBIDDEN)
    // The reads ran: it is their answers that are withheld.
    expect(mocks.readGuestVoiceV2).toHaveBeenCalledTimes(1)
    expect(mocks.readGuestVoiceDetail).toHaveBeenCalledTimes(1)
  })

  /** The Inbox lookup lets `change` land before it answers: the reader changes mid-lookup. */
  function changeDuringLookup(change: () => unknown) {
    mocks.getReviewInboxItemIds.mockImplementation(
      async (request: Readonly<{ reviewIds: readonly string[] }>) => {
        change()
        return new Map(request.reviewIds.map((review) => [review, itemOf(review)]))
      },
    )
  }

  const reads = [
    ['page', () => readPage()],
    ['detail', () => readDetail()],
  ] as const

  describe.each(reads)('of a %s whose links were being looked up', (_, read) => {
    it.each(changes)('releases nothing after %s', async (_change, change) => {
      property(small())
      changeDuringLookup(change)

      await expect(read()).rejects.toMatchObject(FORBIDDEN)
      // The links were looked up, the reader changing meanwhile, before the refusal.
      expect(mocks.getReviewInboxItemIds).toHaveBeenCalledTimes(1)
    })

    it('releases nothing once the grant went', async () => {
      signIn(MANAGER)
      const h = property(small())
      changeDuringLookup(() => {
        h.propertyAccess.mockResolvedValue([])
        mocks.getAccessiblePropertyIds.mockResolvedValue([])
      })

      await expect(read()).rejects.toMatchObject(AI_FORBIDDEN)
      expect(mocks.getReviewInboxItemIds).toHaveBeenCalledTimes(1)
      // The read's own final gate, after the lookup, refused it first.
      expect(mocks.getActiveMember).not.toHaveBeenCalled()
    })

    it('releases nothing for a grant that went during the last Inbox check', async () => {
      property(small())
      // Asked first, again after the lookups, and a last time: the grant goes then.
      permitsFirst(2)
      mocks.decide.mockImplementationOnce(async () => {
        mocks.requireExecutionAllowed.mockRejectedValue(authRefusal('scope_denied'))
        return { allowed: false }
      })

      await expect(read()).rejects.toMatchObject({ code: 'scope_denied', status: 403 })
      expect(mocks.decide).toHaveBeenCalledTimes(3)
    })
  })

  it('answers disabled to the same reader', async () => {
    property({ ...small(), consent: null })

    await expect(readPage()).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'disabled',
    })
  })

  it('releases nothing when the policy refuses the same reader after the read', async () => {
    property(small())
    mocks.requireExecutionAllowed
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(authRefusal('capability_suspended'))

    await expect(readPage()).rejects.toMatchObject({ code: 'capability_suspended' })
  })

  it('propagates a session the check finds gone', async () => {
    property(small())
    mocks.resolveSessionOrganization.mockRejectedValue(
      new ServerFunctionError('AuthError', 'Valid session required', 'unauthorized', 401),
    )

    await expect(readDetail()).rejects.toMatchObject({ code: 'unauthorized' })
    expect(mocks.getActiveMember).not.toHaveBeenCalled()
  })
})
