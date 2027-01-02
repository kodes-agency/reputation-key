import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId } from '#/shared/domain/ids'
import type {
  PropertySetupFacts,
  PropertySetupRepository,
} from './property-setup-repository.port.server'
import { listPropertySetupSummaries } from './list-property-setup-summaries.server'

const ORG = organizationId('org-property-setup-summaries')
const CONFIGURED = propertyId('10000000-0000-4000-8000-00000000c001')
const DEFERRED = propertyId('10000000-0000-4000-8000-00000000c002')

const FACTS: readonly PropertySetupFacts[] = [
  {
    propertyId: CONFIGURED,
    googleBindingActive: true,
    reviewsSyncedForCurrentSource: true,
    replyLanguageChosen: true,
    merchantAiState: 'enabled',
    aiDecisionDeferred: false,
    responsibleManagerAssigned: true,
    portalPublished: true,
    propertyActive: true,
    googleReviewCount: null,
    ratingGoalSet: false,
    ratingGoalDeferred: false,
  },
  {
    propertyId: DEFERRED,
    googleBindingActive: false,
    reviewsSyncedForCurrentSource: false,
    replyLanguageChosen: true,
    merchantAiState: 'disabled',
    aiDecisionDeferred: true,
    responsibleManagerAssigned: false,
    portalPublished: false,
    propertyActive: true,
    googleReviewCount: null,
    ratingGoalSet: false,
    ratingGoalDeferred: false,
  },
]

const LINK_GOOGLE = {
  key: 'google_linked',
  status: 'pending',
  asked: false,
  section: 'google',
}
const CHOOSE_MANAGER = {
  key: 'responsible_manager',
  status: 'pending',
  asked: true,
  section: 'people',
}

function repository(facts: readonly PropertySetupFacts[] = FACTS) {
  return {
    readPropertyFacts: vi.fn(async () => null),
    listPropertyFacts: vi.fn(async () => facts),
  } satisfies PropertySetupRepository
}

describe('listPropertySetupSummaries', () => {
  it('summarises every accessible Property with its attention count', async () => {
    const repo = repository()

    await expect(
      listPropertySetupSummaries({ repository: repo })({
        organizationId: ORG,
        role: 'AccountAdmin',
        accessiblePropertyIds: null,
        ratingGoalsEnabled: false,
      }),
    ).resolves.toEqual([
      {
        propertyId: CONFIGURED,
        attentionCount: 0,
        completedCount: 7,
        stepCount: 7,
        nextStep: null,
        nextRequiredStep: null,
      },
      // Google, first sync, manager, portal; the deferral counts as decided.
      {
        propertyId: DEFERRED,
        attentionCount: 4,
        completedCount: 3,
        stepCount: 7,
        nextStep: LINK_GOOGLE,
        nextRequiredStep: LINK_GOOGLE,
      },
    ])
    expect(repo.listPropertyFacts).toHaveBeenCalledWith({
      organizationId: ORG,
      accessiblePropertyIds: null,
    })
  })

  it('passes a PropertyManager grant set through as the exact read scope', async () => {
    const repo = repository([FACTS[1]!])

    await expect(
      listPropertySetupSummaries({ repository: repo })({
        organizationId: ORG,
        role: 'PropertyManager',
        accessiblePropertyIds: [DEFERRED],
        ratingGoalsEnabled: false,
      }),
    ).resolves.toEqual([
      {
        propertyId: DEFERRED,
        attentionCount: 4,
        completedCount: 3,
        stepCount: 7,
        // Google is an AccountAdmin's; the first sync has no section to open.
        nextStep: CHOOSE_MANAGER,
        nextRequiredStep: CHOOSE_MANAGER,
      },
    ])
    expect(repo.listPropertyFacts).toHaveBeenCalledWith({
      organizationId: ORG,
      accessiblePropertyIds: [DEFERRED],
    })
  })

  it('returns nothing for a manager without grants and skips the tenant read', async () => {
    const repo = repository()

    await expect(
      listPropertySetupSummaries({ repository: repo })({
        organizationId: ORG,
        role: 'PropertyManager',
        accessiblePropertyIds: [],
        ratingGoalsEnabled: false,
      }),
    ).resolves.toEqual([])
    expect(repo.listPropertyFacts).not.toHaveBeenCalled()
  })

  it('rejects the beta-dark Member role', async () => {
    const repo = repository()

    await expect(
      listPropertySetupSummaries({ repository: repo })({
        organizationId: ORG,
        role: 'Member',
        accessiblePropertyIds: null,
        ratingGoalsEnabled: false,
      }),
    ).rejects.toMatchObject({ _tag: 'DashboardError', code: 'forbidden' })
    expect(repo.listPropertyFacts).not.toHaveBeenCalled()
  })

  it('has no next step for a Property that only follows the account’s reply voice', async () => {
    const summaries = await listPropertySetupSummaries({
      repository: repository([FACTS[0]!]),
    })({
      organizationId: ORG,
      role: 'PropertyManager',
      accessiblePropertyIds: [CONFIGURED],
      ratingGoalsEnabled: false,
    })

    expect(summaries).toMatchObject([{ attentionCount: 0, nextStep: null }])
  })

  it.each([
    [
      'the manager, ahead of an optional step that stands before it',
      'AccountAdmin',
      {
        merchantAiState: 'disabled',
        responsibleManagerAssigned: false,
      },
      { nextStep: { key: 'ai_decision' }, nextRequiredStep: CHOOSE_MANAGER },
    ],
    [
      'the Google link only an account admin can make',
      'PropertyManager',
      { googleBindingActive: false },
      { nextRequiredStep: { key: 'google_linked', status: 'needs_admin' } },
    ],
    [
      'nothing once the required four are done',
      'AccountAdmin',
      { portalPublished: false },
      { nextStep: { key: 'portal_published' }, nextRequiredStep: null },
    ],
    [
      'the first sync while it runs',
      'PropertyManager',
      { reviewsSyncedForCurrentSource: false },
      { nextRequiredStep: { key: 'reviews_synced', status: 'waiting' } },
    ],
  ] as const)('names as the required step %s', async (_what, role, missing, expected) => {
    const repo = repository([{ ...FACTS[0]!, ...missing }])

    const summaries = await listPropertySetupSummaries({ repository: repo })({
      organizationId: ORG,
      role,
      accessiblePropertyIds: null,
      ratingGoalsEnabled: false,
    })

    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject(expected)
  })
})
