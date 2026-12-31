import { describe, expect, it, vi } from 'vitest'
import '#/shared/auth/permissions'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import { organizationId, propertyId, userId } from '#/shared/domain/ids'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { ReplyLibraryRepository } from './reply-library-repository.port.server'
import {
  getReplyLibrary,
  saveReplyTemplate,
  saveReplyVoice,
} from './reply-library-layer-operations.server'
import { accountReplyVoice } from './account-reply-voice.server'
import type {
  SaveAccountReplyVoice,
  SaveReplyTemplateInput,
  SaveReplyVoiceInput,
} from './contracts'
import type { ScenarioPreview } from './scenario-voice.contracts'

const ORGANIZATION = organizationId('org-1')
const PROPERTY = propertyId('10000000-0000-4000-8000-000000000001')
const PILOT = propertyId('10000000-0000-4000-8000-000000000002')
const USER = userId('user-1')
const ADMIN: AuthContext = {
  organizationId: ORGANIZATION,
  userId: USER,
  role: 'AccountAdmin',
}
const MANAGER: AuthContext = { ...ADMIN, role: 'PropertyManager' }

function deps() {
  const repository: ReplyLibraryRepository = {
    scenarioCommand: vi.fn(),
    templateLoadGuard: vi.fn(),
    loadSnapshot: vi.fn(async () => ({
      propertyName: 'Harbor House',
      defaultReplyLanguage: 'en-Latn-US',
      accountVoice: null,
      propertyVoice: null,
      accountTemplates: [],
      propertyTemplates: [],
      visibility: [],
    })),
    loadAccountVoice: vi.fn(),
    saveVoice: vi.fn(),
    saveTemplate: vi.fn(),
    setHidden: vi.fn(),
    archiveCustomization: vi.fn(),
    loadVoiceOverridesForShare: vi.fn(),
    reserveAiFrame: vi.fn(),
    findPublishedUsage: vi.fn(async () => []),
    findRecentLiveReplyTexts: vi.fn(async () => []),
  }
  const staffPublicApi = {
    getAccessiblePropertyIds: vi.fn(async () => [PROPERTY]),
    getAssignedPortals: vi.fn(async () => []),
  } as StaffPublicApi
  return { repository, staffPublicApi }
}

describe('reply library layer operations', () => {
  it('returns the built-in library and resolved default voice for an AccountAdmin', async () => {
    const result = await getReplyLibrary(deps())({ propertyId: PROPERTY }, ADMIN)
    expect(result.templates).toHaveLength(34)
    expect(result.templates.filter(({ essential }) => essential)).toHaveLength(9)
    expect(result.voice.useFirstName.value).toBe(true)
    expect(result.supportedLanguages).toContain('ar-Arab')
    expect(result.supportedLanguages).toContain('bg-Cyrl')
    expect(result.canManage).toBe(true)
  })

  it('lets a PropertyManager read the library and keeps changes AccountAdmin-only', async () => {
    const read = await getReplyLibrary(deps())({ propertyId: PROPERTY }, MANAGER)
    expect(read.canManage).toBe(false)
    await expect(
      saveReplyVoice(deps())(
        {
          propertyId: PROPERTY,
          scope: 'account',
          set: {},
          reset: [],
          expectedVersion: 0,
        },
        MANAGER,
      ),
    ).rejects.toMatchObject({
      code: 'unauthorized',
    })
  })

  it('only serves scenario settings on the enrolled Property in the actor’s organization', async () => {
    const dependencies = deps()
    const repository = {
      ...dependencies.repository,
      usesReviewedReplies: (org: string, property: string) =>
        org === ORGANIZATION && property === PILOT,
    }
    const read = getReplyLibrary({ ...dependencies, repository })
    expect(await read({ propertyId: PILOT }, ADMIN)).toMatchObject({
      canManage: true,
      reviewedReplies: true,
      scenarioFacts: { propertyName: 'Harbor House', languageTag: 'en-Latn-US' },
    })
    for (const [propertyId, actor] of [
      [PROPERTY, ADMIN],
      [PILOT, { ...ADMIN, organizationId: organizationId('org-2') }],
    ] as const) {
      const library = await read({ propertyId }, actor)
      expect(library.canManage).toBe(true)
      for (const field of [
        'reviewedReplies',
        'scenarioFacts',
        'scenarioState',
        'effectiveScenarios',
        'accountVoice',
      ])
        expect(library).not.toHaveProperty(field)
    }
  })

  it('refuses scenario previews and applies for an unlisted Property', async () => {
    const dependencies = deps()
    const preview: ScenarioPreview = {
      kind: 'preview',
      propertyId: PROPERTY,
      scope: 'property',
      expectedAccountVersion: 0,
      expectedPropertyVersion: 0,
      changes: { rows: [], details: [], splitHigh: true },
    }
    const save = saveReplyVoice(dependencies)
    await expect(save(preview, ADMIN)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(
      save(
        { ...preview, kind: 'apply', confirmation: `v1.1800000000000.${'0'.repeat(64)}` },
        ADMIN,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    expect(dependencies.repository.scenarioCommand).not.toHaveBeenCalled()
  })

  it('keeps the pilot account editor unavailable from an ordinary property', async () => {
    const dependencies = deps()
    const input: SaveReplyVoiceInput = {
      propertyId: PROPERTY,
      scope: 'account',
      set: { useFirstName: false },
      reset: [],
      expectedVersion: 0,
    }
    const save = saveReplyVoice(dependencies)
    await expect(save(input, ADMIN)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(
      save({ ...input, confirmAccountDefaults: true }, ADMIN),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    expect(dependencies.repository.saveVoice).not.toHaveBeenCalled()
  })

  it('preserves ordinary rating-only template edits', async () => {
    const dependencies = deps()
    const template: SaveReplyTemplateInput = {
      propertyId: PROPERTY,
      scope: 'property',
      title: 'Positive rating',
      starsMin: 5,
      starsMax: 5,
      reviewKind: 'rating_only',
      topic: null,
      wordings: [
        { key: '1', languageGroup: 'en-Latn', body: 'We appreciate your five stars.' },
      ],
    }
    await expect(
      saveReplyTemplate(dependencies)(template, ADMIN),
    ).resolves.toHaveProperty('templates')
    expect(dependencies.repository.saveTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        reviewKind: 'rating_only',
        wordings: template.wordings,
      }),
    )
  })

  it('returns a typed block-code refusal before saving an unsafe body', async () => {
    const dependencies = deps()
    await expect(
      saveReplyTemplate(dependencies)(
        {
          propertyId: PROPERTY,
          scope: 'account',
          title: 'Unsafe',
          starsMin: 5,
          starsMax: 5,
          reviewKind: 'text',
          topic: null,
          wordings: [
            { key: '1', languageGroup: 'en-Latn', body: 'Book now for 20% off.' },
          ],
        },
        ADMIN,
      ),
    ).rejects.toMatchObject({
      code: 'invalid_input',
      context: { findingCodes: expect.arrayContaining(['offer_or_solicitation']) },
    })
    expect(dependencies.repository.saveTemplate).not.toHaveBeenCalled()
  })
})

describe('account-only reply voice boundary', () => {
  const changes: SaveAccountReplyVoice = {
    expectedVersion: 1,
    expectedPropertiesRevision: 'a'.repeat(64),
    confirmAccountDefaults: true,
    set: { useFirstName: false },
  }
  const assigned: AuthContext = {
    ...ADMIN,
    scopeByPermission: new Map([['reply_library.manage', 'assigned-properties']]),
  }
  const revoked: AuthContext = { ...ADMIN, effectivePermissions: new Set() }
  const forged: AuthContext = {
    ...MANAGER,
    effectivePermissions: new Set(['reply_library.manage']),
    scopeByPermission: new Map([['reply_library.manage', 'organization']]),
  }
  it.each([assigned, revoked, forged])(
    'requires an administrator with a current organization-wide grant for both entry points %#',
    async (ctx) => {
      const dependencies = deps()
      const { repository } = dependencies
      const api = accountReplyVoice(repository)
      expect(() => api.getAccountVoice(ctx)).toThrow(/Only account administrators/u)
      await expect(api.saveAccountVoice(changes, ctx)).rejects.toMatchObject({
        code: 'forbidden',
      })
      await expect(
        saveReplyVoice(dependencies)(
          {
            scope: 'account',
            propertyId: PROPERTY,
            expectedVersion: 1,
            set: changes.set,
            reset: [],
          },
          ctx,
        ),
      ).rejects.toThrow(
        /Only account administrators|Only AccountAdmins|No access to this property/u,
      )
      expect(repository.loadAccountVoice).not.toHaveBeenCalled()
      expect(repository.saveVoice).not.toHaveBeenCalled()
    },
  )
  it.each([
    { propertyId: PROPERTY },
    { organizationId: ORGANIZATION },
    { confirmAccountDefaults: false },
    { set: { contact: 'hello@example.test' } },
    { set: { signerName: 'Front desk' } },
    { set: { businessNameShort: 'Harbor' } },
    { set: {}, localized: { 'es-Latn': {} } },
    { expectedPropertiesRevision: '' },
  ])(
    'refuses scope, local-only and incomplete input before writing %#',
    async (patch) => {
      const { repository } = deps()
      await expect(
        accountReplyVoice(repository).saveAccountVoice(
          { ...changes, ...patch } as SaveAccountReplyVoice,
          ADMIN,
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' })
      expect(repository.saveVoice).not.toHaveBeenCalled()
    },
  )
  it('refuses to combine a property reset with another edit', async () => {
    const dependencies = deps()
    await expect(
      saveReplyVoice(dependencies)(
        {
          scope: 'property',
          propertyId: PROPERTY,
          expectedVersion: 1,
          inheritStyleFromVersion: 3,
          set: changes.set,
          reset: [],
        },
        ADMIN,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    expect(dependencies.repository.saveVoice).not.toHaveBeenCalled()
  })
})
