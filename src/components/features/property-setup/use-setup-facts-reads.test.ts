import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import {
  QueryClient,
  QueryClientProvider,
  environmentManager,
} from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createKeys,
  portalKeys,
  propertyKeys,
  reviewKeys,
} from '#/shared/queries/query-keys'
import { replyLibraryFixture } from '#/contexts/reputation/library/ui/reply-library.stories.fixtures'
import { EMPTY_SCENARIO_STATE } from '#/shared/reply-library/scenario-settings'
import type { PropertySetupFns } from './property-setup-contract'
import {
  buildSetupPlan,
  initialSetupAnswers,
  propertiesAskedReplyVoice,
} from './setup-plan'
import { useSetupFacts, type SetupFactsState } from './use-setup-facts'

const scope = { userId: 'user-1', organizationId: 'org-1' }
const { identityKeys } = createKeys(scope)

vi.mock('#/shared/hooks/useTenantScope', () => ({ useTenantScope: () => scope }))

const imported = [
  { propertyId: 'p1', propertyName: 'First' },
  { propertyId: 'p2', propertyName: 'Second' },
]

let client: QueryClient

beforeEach(() => {
  environmentManager.setIsServer(() => false)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  client.clear()
  environmentManager.setIsServer(() => typeof window === 'undefined')
})

function render(fns: PropertySetupFns): SetupFactsState {
  let state: SetupFactsState | undefined
  function Harness() {
    state = useSetupFacts(imported, fns)
    return null
  }
  renderToString(createElement(QueryClientProvider, { client }, createElement(Harness)))
  if (!state) throw new Error('the hook did not render')
  return state
}

const asFns = (partial: Record<string, unknown>) => partial as unknown as PropertySetupFns

const managers = (userId: string) => ({
  assignments: [{ userId }],
  eligibleManagers: [{ userId }, { userId: 'spare' }],
})
const experience = (displayName: string | null) => ({
  profile: displayName ? { displayName } : null,
  publicDisplayNameConfirmed: displayName !== null,
})
const setup = (voiceComplete: boolean) => ({
  steps: [{ key: 'reply_voice', status: voiceComplete ? 'complete' : 'todo' }],
})

/** Put every read into the cache the way the hook's own queries would fill it. */
async function seed(options: { skip?: string; fail?: string } = {}) {
  const entries: Array<[readonly unknown[], unknown]> = [
    [
      propertyKeys.list(),
      {
        properties: [
          { id: 'p1', name: 'First', countryCode: 'US', defaultReplyLanguage: 'en' },
          { id: 'p2', name: 'Second' },
        ],
      },
    ],
    [identityKeys.merchantAiOverview(), { properties: [] }],
    [identityKeys.merchantAiNotice(), { version: 3, digest: 'd' }],
    [
      identityKeys.members(),
      { members: [{ userId: 'm1', name: 'Mo', email: 'mo@example.com' }] },
    ],
    [propertyKeys.responsibleManagers('p1'), managers('m1')],
    [propertyKeys.responsibleManagers('p2'), managers('m2')],
    [portalKeys.propertyExperience('p1'), experience('First Hotel')],
    [portalKeys.propertyExperience('p2'), experience(null)],
    [propertyKeys.setup('p1'), setup(true)],
    [propertyKeys.setup('p2'), setup(false)],
    [
      reviewKeys.replyLibrary('p1'),
      replyLibraryFixture({ voiceVersion: { account: 0, property: 2 } }),
    ],
    [reviewKeys.replyLibrary('p2'), replyLibraryFixture()],
  ]
  for (const [key, data] of entries) {
    const id = JSON.stringify(key)
    if (id === options.skip) continue
    if (id === options.fail) {
      await client
        .fetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error('x')) })
        .catch(() => {})
      continue
    }
    client.setQueryData(key, data)
  }
}

describe('useSetupFacts', () => {
  it('plans the existing property-scoped voice write for an imported property on the legacy contract', async () => {
    await seed()
    const { voice, voiceVersion, templates, supportedLanguages } = replyLibraryFixture()
    client.setQueryData(reviewKeys.replyLibrary('p2'), {
      voice,
      voiceVersion,
      templates,
      supportedLanguages,
      canManage: true,
    })

    const state = render(asFns({}))

    if (state.status !== 'ready') throw new Error('expected ready')
    expect(
      propertiesAskedReplyVoice(state.facts).map(({ propertyId }) => propertyId),
    ).toEqual(['p2'])
    const answers = initialSetupAnswers(state.facts, scope.userId)
    const second = buildSetupPlan(state.facts, answers).properties.find(
      ({ propertyId }) => propertyId === 'p2',
    )
    expect(second).toMatchObject({
      replyVoice: { useFirstName: true, signerName: '', emojiMode: 'off' },
      replyVoiceScope: 'property',
      replyVoiceExpectedVersion: 0,
    })
  })

  it('preserves reviewed settings when a property is relinked', async () => {
    await seed()
    client.setQueryData(
      reviewKeys.replyLibrary('p2'),
      replyLibraryFixture({
        voiceVersion: { account: 0, property: 3 },
        scenarioState: EMPTY_SCENARIO_STATE,
        scenarioFacts: { propertyName: 'Second', languageTag: null },
      }),
    )

    const state = render(asFns({}))

    if (state.status !== 'ready') throw new Error('expected ready')
    expect(
      propertiesAskedReplyVoice(state.facts).map(({ propertyId }) => propertyId),
    ).toEqual([])
    const second = buildSetupPlan(state.facts, {
      ...initialSetupAnswers(state.facts, scope.userId),
      replyVoice: {
        p2: {
          useFirstName: true,
          signerName: 'Manager',
          signerTitle: '',
          contact: '',
          emojiMode: 'off',
        },
      },
    }).properties.find(({ propertyId }) => propertyId === 'p2')
    expect(second).toBeDefined()
    expect(second?.replyVoice).toBeUndefined()
  })

  it('asks a newly imported pilot and keeps its first save property-scoped', async () => {
    await seed()
    client.setQueryData(propertyKeys.list(), { properties: [{ id: 'p2', name: 'New' }] })
    const state = render(asFns({}))
    if (state.status !== 'ready') throw new Error('expected ready')
    const answers = initialSetupAnswers(state.facts, scope.userId)
    expect(buildSetupPlan(state.facts, answers).properties[0]).toMatchObject({
      propertyId: 'p2',
      replyVoiceScope: 'property',
      replyVoiceExpectedVersion: 0,
    })
  })

  it.each([
    replyLibraryFixture({ canManage: false }),
    replyLibraryFixture({ voiceVersion: { account: 5, property: 0 } }),
  ])(
    'does not replace an inherited voice or write without management access',
    async (library) => {
      await seed()
      client.setQueryData(reviewKeys.replyLibrary('p2'), library)
      const state = render(asFns({}))
      if (state.status !== 'ready') throw new Error('expected ready')
      expect(propertiesAskedReplyVoice(state.facts)).toEqual([])
      expect(
        buildSetupPlan(state.facts, initialSetupAnswers(state.facts, scope.userId))
          .properties[1]?.replyVoice,
      ).toBeUndefined()
    },
  )

  it('asks the next property when only an empty account revision remains', async () => {
    await seed()
    client.setQueryData(reviewKeys.replyLibrary('p2'), {
      ...replyLibraryFixture({ voiceVersion: { account: 2, property: 0 } }),
      hasAccountDefaults: false,
    })
    const state = render(asFns({}))
    if (state.status !== 'ready') throw new Error('expected ready')
    expect(propertiesAskedReplyVoice(state.facts).map((fact) => fact.propertyId)).toEqual(
      ['p2'],
    )
  })

  it('reads each fact from its own property, by position', async () => {
    await seed()

    const state = render(asFns({}))

    if (state.status !== 'ready') throw new Error('expected ready')
    expect(state.facts.map((fact) => fact.propertyId)).toEqual(['p1', 'p2'])
    expect(state.facts[0]).toMatchObject({
      publicDisplayName: 'First Hotel',
      publicDisplayNameConfirmed: true,
      countryCode: 'US',
      managerIds: ['m1'],
      replyVoiceConfigured: true,
      replyVoiceVersion: { account: 0, property: 2 },
    })
    expect(state.facts[1]).toMatchObject({
      publicDisplayName: null,
      managerIds: ['m2'],
      eligibleManagerIds: ['m2', 'spare'],
      replyVoiceConfigured: false,
      countryCode: null,
    })
    expect(state.members.get('m1')).toEqual({
      userId: 'm1',
      name: 'Mo',
      email: 'mo@example.com',
    })
    expect(state.notice).toEqual({ version: 3, digest: 'd' })
  })

  it('reads an Inbox start nobody answered from the list of properties', async () => {
    await seed()
    client.setQueryData(propertyKeys.list(), {
      properties: [
        { id: 'p1', name: 'First', inboxHistory: null },
        { id: 'p2', name: 'Second', inboxHistory: '30_days' },
      ],
    })
    const chosen = () => {
      const state = render(asFns({}))
      if (state.status !== 'ready') throw new Error('expected ready')
      return state.facts.map((fact) => fact.inboxHistoryChosen)
    }

    expect(chosen()).toEqual([false, true])

    // A list read before the field existed asks nothing.
    await seed()
    expect(chosen()).toEqual([true, true])
  })

  it('is loading while one per-property read has no data and nothing failed', async () => {
    await seed({ skip: JSON.stringify(reviewKeys.replyLibrary('p2')) })

    expect(render(asFns({})).status).toBe('loading')
  })

  it('reports an error when a read failed before everything loaded', async () => {
    await seed({ fail: JSON.stringify(propertyKeys.setup('p2')) })

    expect(render(asFns({})).status).toBe('error')
  })

  it('leaves out a property removed since the import finished', async () => {
    await seed()
    client.setQueryData(propertyKeys.list(), {
      properties: [{ id: 'p1', name: 'First' }],
    })

    const state = render(asFns({}))

    if (state.status !== 'ready') throw new Error('expected ready')
    expect(state.facts.map((fact) => fact.propertyId)).toEqual(['p1'])
    expect(propertiesAskedReplyVoice(state.facts)).toEqual([])
  })
})
