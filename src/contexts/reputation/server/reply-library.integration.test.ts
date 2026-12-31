import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { waitForDatabaseCondition } from '#/shared/db/testing/lock-gate'
import {
  setupServerFunctionHarness,
  type TestMember,
} from '#/shared/testing/server-function-harness'
import type { SaveReplyVoiceCommand } from '../library/contracts'
import type { ScenarioPreview } from '../library/scenario-voice.contracts'
import {
  getAccountReplyVoiceFn,
  saveAccountReplyVoiceFn,
  getReplyLibraryFn,
  saveReplyVoiceFn,
} from './reply-library'

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)

const pilot = vi.hoisted(() => ({
  scope: null as Readonly<{ organizationId: string; propertyId: string }> | null,
  dispose: undefined as (() => void) | undefined,
}))

// Install settings for the synthetic Property without enabling provider drafting.
vi.mock(import('../library/reply-library-repository.server'), async (original) => {
  const { createReplyLibraryRepository } = await original()
  const { randomBytes } = await import('node:crypto')
  const { createReplyWebCredentials } =
    await import('#/shared/reply/reply-web-credential.server')
  return {
    createReplyLibraryRepository: (db, clock, authority) => {
      if (!authority) throw new Error('Expected the settings authority from composition')
      const settingsCredentials = createReplyWebCredentials({
        now: clock,
        hmacKeys: `h1:${randomBytes(32).toString('hex')}`,
        sealKeys: `s1:${randomBytes(32).toString('hex')}`,
      })
      pilot.dispose = () => settingsCredentials.dispose()
      return createReplyLibraryRepository(db, clock, {
        ...authority,
        settingsCredentials,
        appliesTo: ({ organizationId, propertyId }) =>
          pilot.scope?.organizationId === organizationId &&
          pilot.scope.propertyId === propertyId,
      })
    },
  }
})

const harness = setupServerFunctionHarness({
  cleanupTables: [
    'reply_scenario_voices',
    'reply_voice_details',
    'property_reply_voices',
    'organization_reply_voices',
    'property_portal_brand_profiles',
  ],
})
afterEach(() => {
  pilot.scope = null
})
afterAll(() => pilot.dispose?.())

async function setup() {
  const org = await harness.seedOrganization()
  const admin = await harness.seedMember(org, 'AccountAdmin')
  const property = await harness.seedProperty(org, { defaultReplyLanguage: 'es-Latn-MX' })
  const propertyId = property.id
  pilot.scope = { organizationId: org.id, propertyId }
  const manager = await harness.seedMember(org, 'PropertyManager')
  await harness.grantProperty(manager, property)
  const preview: ScenarioPreview = {
    kind: 'preview',
    propertyId,
    scope: 'property',
    expectedAccountVersion: 0,
    expectedPropertyVersion: 0,
    changes: {
      rows: [
        {
          scenario: 'money',
          language: 'all',
          topic: 'base',
          set: { signature: { action: 'use', value: 'new-duty' } },
          reset: [],
        },
      ],
      details: [
        {
          action: 'create',
          kind: 'signer',
          localId: 'new-duty',
          confirmed: true,
          label: 'Front desk supervisor',
          forms: { all: { title: 'Manager' }, 'es-Latn': { title: 'Gerente' } },
        },
        {
          action: 'create',
          kind: 'contact',
          localId: 'new-office',
          confirmed: true,
          label: 'Unassigned',
          forms: { all: 'office@example.com' },
        },
      ],
    },
  }
  return { org, admin, property, manager, preview }
}
function save(caller: TestMember, data: SaveReplyVoiceCommand) {
  return harness.callAs(caller, () => saveReplyVoiceFn({ data }))
}
function read(caller: TestMember, propertyId: string) {
  return harness.callAs(caller, () => getReplyLibraryFn({ data: { propertyId } }))
}
async function approve(caller: TestMember, data: ScenarioPreview) {
  const response = await save(caller, data)
  const preview = response.scenarioResult
  if (preview?.status !== 'preview') throw new Error('Review was unavailable')
  expect(preview.confirmation).toMatch(/^rv1\.settings-v1\./u)
  return { ...data, kind: 'apply' as const, confirmation: preview.confirmation }
}

describe('property reply settings through the signed-in functions', () => {
  it.each([
    [
      'formal',
      'We’re sorry to hear of your concern about the deposit. We can check its current status for you.',
    ],
    [
      'conversational',
      'We’re sorry for the uncertainty about your deposit. We can check on it for you.',
    ],
  ] as const)(
    'previews and saves the %s five-star billing choice without treating it as praise',
    async (register, body) => {
      const { admin, manager, property, preview } = await setup()
      const scope = { scenario: 'money', language: 'en-Latn', topic: 'base' } as const
      const request: ScenarioPreview = {
        ...preview,
        changes: {
          ...preview.changes,
          rows: [
            {
              ...scope,
              set: {
                register,
                greeting: { action: 'omit' },
                contact: { action: 'use', value: 'new-office' },
                signature: { action: 'use', value: 'new-duty' },
              },
              reset: [],
            },
          ],
        },
      }
      const result = (await save(admin, request)).scenarioResult
      if (result?.status !== 'preview') throw new Error('Review was unavailable')
      const first = result.comparison.examples[0]
      expect(first).toMatchObject({
        scope,
        rating: 5,
        guest: 'I liked the room, but the deposit still shows on my card.',
      })
      expect(first?.reply?.startsWith(body)).toBe(true)
      expect(first?.reply).not.toMatch(/\?|thank|refund|Gerente/iu)
      expect(first?.reply?.match(/office@example\.com/gu)).toHaveLength(1)
      expect(first?.reply?.match(/Manager/gu)).toHaveLength(1)
      expect((await read(admin, property.id)).voiceVersion.property).toBe(0)
      const saved = await save(admin, {
        ...request,
        kind: 'apply',
        confirmation: result.confirmation,
      })
      expect(saved).toMatchObject({
        scenarioResult: { status: 'saved' },
        voiceVersion: { account: 0, property: 1 },
      })
      const visible = await read(manager, property.id)
      expect(visible.effectiveScenarios).toContainEqual(
        expect.objectContaining({
          scope,
          rating: 5,
          style: expect.objectContaining({
            register,
            opening: 'regret',
            order: 'issue_first',
          }),
          parts: expect.objectContaining({
            greeting: null,
            contact: expect.stringContaining('office@example.com'),
            signature: expect.stringContaining('Manager'),
          }),
        }),
      )
    },
  )

  it('keeps approval and unused details private and scopes a first property save', async () => {
    const { org, admin, property, manager, preview } = await setup()
    const apply = await approve(admin, preview)
    expect((await read(admin, property.id)).voiceVersion).toEqual({
      account: 0,
      property: 0,
    })
    await expect(save(manager, preview)).rejects.toMatchObject({ status: 403 })
    await expect(save(manager, apply)).rejects.toMatchObject({ status: 403 })
    const result = await save(admin, apply)
    expect(result).toMatchObject({
      voiceVersion: { account: 0, property: 1 },
      scenarioResult: { status: 'saved' },
      canManage: true,
    })
    const publicView = await read(manager, property.id)
    expect(publicView.canManage).toBe(false)
    expect(publicView.scenarioState).toBeUndefined()
    expect(publicView.accountVoice).toBeUndefined()
    expect(JSON.stringify(publicView)).not.toContain('office@example.com')
    expect(JSON.stringify(publicView)).not.toContain('Front desk supervisor')
    expect(publicView.effectiveScenarios).toContainEqual(
      expect.objectContaining({
        rating: 5,
        scope: { scenario: 'money', topic: 'base', language: 'es-Latn' },
        parts: expect.objectContaining({ signature: expect.stringContaining('Gerente') }),
      }),
    )
    const second = await harness.seedProperty(org, { defaultReplyLanguage: 'en-Latn' })
    await expect(
      save(admin, { ...preview, propertyId: second.id }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(save(admin, { ...apply, propertyId: second.id })).rejects.toMatchObject({
      status: 400,
    })
    expect(await read(admin, second.id)).toMatchObject({
      voiceVersion: { account: 0, property: 0 },
    })
    const legacy = await read(admin, second.id)
    expect(legacy.reviewedReplies).toBeUndefined()
    expect(legacy.scenarioFacts).toBeUndefined()
    expect(legacy.scenarioState).toBeUndefined()
  })
  it('uses the account page for defaults and keeps ordinary property saves available outside the pilot', async () => {
    const { org, admin, property } = await setup()
    const legacy = await harness.seedProperty(org)

    const accountSave = await changeDefaults(admin, await readDefaults(admin), {
      set: { visitWordKey: 'stay' },
    })
    expect(accountSave.version).toBe(1)

    const propertySave = await save(admin, {
      propertyId: legacy.id,
      scope: 'property',
      set: { useFirstName: false },
      reset: [],
      expectedVersion: 0,
    })
    expect(propertySave).toMatchObject({
      voice: { useFirstName: { value: false }, visitWordKey: { value: 'stay' } },
      voiceVersion: { account: 1, property: 1 },
    })
    expect(propertySave.accountVoice).toBeUndefined()
    expect(await read(admin, property.id)).toMatchObject({
      reviewedReplies: true,
      voice: { useFirstName: { value: true } },
      voiceVersion: { account: 1, property: 0 },
    })
  })
  it('rejects a reviewed change if the public name or default region changes before applying', async () => {
    const { org, admin, property, preview } = await setup()
    const apply = await approve(admin, preview)
    await harness.pool().query(
      `INSERT INTO property_portal_brand_profiles
      (id,organization_id,property_id,display_name,primary_color,background_color,text_color,version,look_version,updated_by,created_at,updated_at)
      VALUES ($1,$2,$3,'Pier Hotel','#2563EB','#FFFFFF','#111827',1,1,$4,now(),now())`,
      [crypto.randomUUID(), org.id, property.id, admin.userId],
    )
    const refused = await save(admin, apply)
    expect(refused).toMatchObject({
      scenarioResult: { status: 'conflict' },
      voiceVersion: { property: 0 },
    })
    const renamed = await approve(admin, preview)
    await harness
      .pool()
      .query("UPDATE properties SET default_reply_language='es-Latn-ES' WHERE id=$1", [
        property.id,
      ])
    expect((await save(admin, renamed)).scenarioResult?.status).toBe('conflict')
    const ready = await approve(admin, preview)
    expect(await save(admin, ready)).toMatchObject({
      scenarioResult: { status: 'saved' },
      voiceVersion: { account: 0, property: 1 },
    })
  })
  it('requires explicit account selection, then changes property three to four with account seven untouched', async () => {
    const { org, admin, property, preview } = await setup()
    const defaults = {
      scope: 'account' as const,
      propertyId: property.id,
      set: { signerName: 'Mira' },
      reset: [],
      expectedVersion: 0,
    }
    await expect(save(admin, defaults)).rejects.toThrow(/Reopen Reply settings/u)
    expect(
      (await save(admin, { ...defaults, confirmAccountDefaults: true })).voiceVersion
        .account,
    ).toBe(1)
    await harness
      .pool()
      .query('UPDATE organization_reply_voices SET version=7 WHERE organization_id=$1', [
        org.id,
      ])
    await harness
      .pool()
      .query(
        'INSERT INTO property_reply_voices (organization_id,property_id,version,updated_by) VALUES($1,$2,3,$3)',
        [org.id, property.id, admin.userId],
      )
    const apply = await approve(admin, {
      ...preview,
      expectedAccountVersion: 7,
      expectedPropertyVersion: 3,
    })
    expect(await save(admin, apply)).toMatchObject({
      voiceVersion: { account: 7, property: 4 },
      scenarioResult: { status: 'saved' },
    })
    expect(
      await save(admin, {
        scope: 'property',
        propertyId: property.id,
        expectedVersion: 4,
        set: { useFirstName: false },
        reset: [],
      }),
    ).toMatchObject({
      voiceVersion: { account: 7, property: 5 },
      scenarioState: { rows: [{ scenario: 'money' }] },
    })
  })
})

const readDefaults = (caller: TestMember) =>
  harness.callAs(caller, () => getAccountReplyVoiceFn({ data: {} }))

const changeDefaults = (
  caller: TestMember,
  current: { version: number; propertiesRevision: string },
  overrides: Record<string, unknown> = {},
) =>
  harness.callAs(caller, () =>
    saveAccountReplyVoiceFn({
      data: {
        expectedVersion: current.version,
        expectedPropertiesRevision: current.propertiesRevision,
        confirmAccountDefaults: true,
        set: { useFirstName: false, visitWordKey: 'stay' },
        ...overrides,
      },
    }),
  )

describe('Reply voice across properties', () => {
  it('keeps a removed legacy signer and contact out of the next import while preserving a later confirmed default', async () => {
    const org = await harness.seedOrganization()
    const admin = await harness.seedMember(org, 'AccountAdmin')
    const first = await harness.seedProperty(org)
    // A prior single-property account after its public settings moved to the property.
    await harness.pool().query(
      `INSERT INTO organization_reply_voices
        (organization_id, signer_name, contact, overridden_fields, version, updated_by)
       VALUES ($1, 'Mira', 'former@example.test', '{}', 2, 'admin')`,
      [org.id],
    )
    await harness.pool().query(
      `INSERT INTO property_reply_voices
        (organization_id, property_id, signer_name, contact, overridden_fields, updated_by)
       VALUES ($1, $2, 'Mira', 'former@example.test', '{signerName,contact}', 'admin')`,
      [org.id, first.id],
    )
    await save(admin, {
      propertyId: first.id,
      scope: 'property',
      expectedVersion: 1,
      set: { signerName: null, contact: null },
      reset: [],
    })
    const second = await harness.seedProperty(org)
    expect(await read(admin, second.id)).toMatchObject({
      voiceVersion: { property: 0, account: 2 },
      hasAccountDefaults: false,
      voice: { signerName: { value: null }, contact: { value: null } },
    })
    pilot.scope = { organizationId: org.id, propertyId: first.id }
    await save(admin, {
      propertyId: first.id,
      scope: 'account',
      expectedVersion: 2,
      confirmAccountDefaults: true,
      set: { signerName: 'Nina' },
      reset: [],
    })
    expect((await read(admin, first.id)).voice.signerName.value).toBeNull()
    expect(await read(admin, second.id)).toMatchObject({
      hasAccountDefaults: true,
      voice: { signerName: { value: 'Nina' }, contact: { value: null } },
    })
  })

  it('edits the first imported property after setup without passing its settings to the next property', async () => {
    const org = await harness.seedOrganization()
    const admin = await harness.seedMember(org, 'AccountAdmin')
    const first = await harness.seedProperty(org)
    const local = {
      propertyId: first.id,
      scope: 'property' as const,
      reset: [],
    }
    await save(admin, {
      ...local,
      expectedVersion: 0,
      set: { useFirstName: true, signerName: 'Mira', emojiMode: 'off' },
    })
    const afterSetup = await read(admin, first.id)
    expect(afterSetup.reviewedReplies).toBeUndefined()
    expect(afterSetup.voiceVersion).toEqual({ account: 0, property: 1 })

    const set = { useFirstName: false, signerName: 'Elena' }
    // A tab opened before the change would still send the account version.
    await expect(
      save(admin, {
        ...local,
        scope: 'account',
        expectedVersion: afterSetup.voiceVersion.account,
        set,
      }),
    ).rejects.toMatchObject({ status: 400 })
    await save(admin, {
      ...local,
      expectedVersion: afterSetup.voiceVersion.property,
      set,
    })
    const reloaded = await read(admin, first.id)
    expect(reloaded).toMatchObject({
      voiceVersion: { account: 0, property: 2 },
      voice: {
        useFirstName: { value: false, source: 'property' },
        signerName: { value: 'Elena', source: 'property' },
      },
    })
    const second = await harness.seedProperty(org)
    expect(await read(admin, second.id)).toMatchObject({
      voiceVersion: { account: 0, property: 0 },
      voice: { useFirstName: { value: true }, signerName: { value: null } },
    })
  })

  it.each(['account page', 'pilot editor', 'ordinary property editor'])(
    'refuses a save from the %s queued behind the actor’s demotion',
    async (source) => {
      const { org, admin, property } = await setup()
      if (source === 'ordinary property editor') pilot.scope = null
      const remaining = await harness.seedMember(org, 'AccountAdmin')
      const current = await readDefaults(admin)
      const demotion = await harness.pool().connect()
      let pending: Promise<unknown> | undefined
      let open = false
      try {
        await demotion.query('BEGIN')
        open = true
        await demotion.query('SELECT id FROM organization WHERE id=$1 FOR UPDATE', [
          org.id,
        ])
        pending =
          source === 'account page'
            ? changeDefaults(admin, current)
            : save(admin, {
                propertyId: property.id,
                ...(source === 'pilot editor'
                  ? { scope: 'account' as const, confirmAccountDefaults: true as const }
                  : { scope: 'property' as const }),
                expectedVersion: 0,
                set: { useFirstName: false },
                reset: [],
              })
        void pending.catch(() => undefined)
        await waitForDatabaseCondition(
          'the save to wait for the organization',
          async () => {
            const blocked = await demotion.query(
              'SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))',
            )
            return blocked.rows.length > 0
          },
        )
        await demotion.query("UPDATE member SET role='admin' WHERE id=$1", [
          admin.memberId,
        ])
        await demotion.query('COMMIT')
        open = false
        await expect(pending).rejects.toMatchObject({ status: 403 })
        expect(await readDefaults(remaining)).toEqual(current)
      } finally {
        if (open) await demotion.query('ROLLBACK')
        demotion.release()
        await pending?.catch(() => undefined)
      }
    },
  )

  it('saves before the first property exists, then a new property follows the same defaults', async () => {
    const org = await harness.seedOrganization()
    const admin = await harness.seedMember(org, 'AccountAdmin')
    const before = await readDefaults(admin)
    expect(before).toMatchObject({ version: 0, properties: [] })
    const after = await changeDefaults(admin, before)
    expect(after).toMatchObject({
      version: 1,
      voice: { useFirstName: { value: false, source: 'account' } },
    })
    const first = await harness.seedProperty(org)
    expect((await read(admin, first.id)).voice.visitWordKey).toEqual({
      value: 'stay',
      source: 'account',
    })
    await expect(changeDefaults(admin, before)).rejects.toThrow(
      /Reply settings or properties changed/u,
    )
  })

  it('covers an ordinary and a pilot property without changing local settings, contacts, signers or the pilot boundary', async () => {
    const { org, admin, property, preview } = await setup()
    const ordinary = await harness.seedProperty(org)
    const otherOrg = await harness.seedOrganization()
    const outsider = await harness.seedMember(otherOrg, 'AccountAdmin')
    const other = await harness.seedProperty(otherOrg)
    const pilotChoice = await approve(admin, preview)
    await save(admin, pilotChoice)
    await save(admin, {
      propertyId: ordinary.id,
      scope: 'property',
      expectedVersion: 0,
      set: {
        visitWordKey: 'meal',
        signerName: 'Private signer',
        contact: 'private@example.test',
      },
      localized: { 'es-Latn': { closings: { negative: ['Un mensaje privado'] } } },
      reset: [],
    })
    const current = await readDefaults(admin)
    expect(new Set(current.properties.map(({ id }) => id))).toEqual(
      new Set([property.id, ordinary.id]),
    )
    expect(current.properties.find(({ id }) => id === ordinary.id)).toMatchObject({
      fields: ['visitWordKey'],
      languages: ['es-Latn'],
    })
    expect(JSON.stringify(current)).not.toMatch(
      /Private signer|private@example.test|Un mensaje privado|Front desk supervisor|office@example.com/u,
    )
    const changed = await changeDefaults(admin, current, {
      localized: { 'es-Latn': { closings: { negative: ['Gracias por avisarnos.'] } } },
    })
    expect(changed.version).toBe(1)
    const pilotAfter = await read(admin, property.id)
    expect(pilotAfter).toMatchObject({
      reviewedReplies: true,
      voiceVersion: { account: 1, property: 1 },
      voice: { visitWordKey: { value: 'stay', source: 'account' } },
    })
    expect(pilotAfter.voice.localized['es-Latn'].closings.negative.value).toEqual([
      'Gracias por avisarnos.',
    ])
    const ordinaryAfter = await read(admin, ordinary.id)
    expect(ordinaryAfter.reviewedReplies).toBeUndefined()
    expect(ordinaryAfter.voice).toMatchObject({
      visitWordKey: { value: 'meal', source: 'property' },
      useFirstName: { value: false, source: 'account' },
      signerName: { value: 'Private signer' },
      contact: { value: 'private@example.test' },
    })
    expect(ordinaryAfter.voice.localized['es-Latn'].closings.negative.value).toEqual([
      'Un mensaje privado',
    ])
    const reset = {
      scope: 'property' as const,
      propertyId: ordinary.id,
      expectedVersion: 1,
      set: {},
      reset: [],
      inheritStyleFromVersion: 0,
    }
    await expect(save(admin, reset)).rejects.toThrow(/Reply voice changed/u)
    const inherited = await save(admin, { ...reset, inheritStyleFromVersion: 1 })
    expect(inherited.voice).toMatchObject({
      visitWordKey: { value: 'stay', source: 'account' },
      signerName: { value: 'Private signer', source: 'property' },
      contact: { value: 'private@example.test', source: 'property' },
    })
    expect(inherited.voice.localized['es-Latn'].closings.negative.source).toBe('account')
    expect(
      (await readDefaults(admin)).properties.find(({ id }) => id === ordinary.id),
    ).toMatchObject({ fields: [], languages: [] })
    expect((await read(outsider, other.id)).voiceVersion.account).toBe(0)
    await expect(changeDefaults(admin, current)).rejects.toThrow(
      /Reply settings or properties changed/u,
    )
  })

  it('refuses stale impact, unconfirmed edits, property-specific fields and readers outside account management', async () => {
    const { org, admin, manager, property } = await setup()
    const before = await readDefaults(admin)
    await expect(readDefaults(manager)).rejects.toMatchObject({ status: 403 })
    await expect(changeDefaults(manager, before)).rejects.toMatchObject({ status: 403 })
    for (const patch of [
      { confirmAccountDefaults: false },
      { propertyId: property.id },
      { set: { contact: 'manager@example.com' } },
      { set: { signerName: 'A signer' } },
      { set: { businessNameShort: 'A single property' } },
      { set: {} },
    ])
      await expect(changeDefaults(admin, before, patch)).rejects.toThrow(
        /invalid_value|unrecognized_keys|Choose at least one change/u,
      )
    await harness.seedProperty(org)
    await expect(changeDefaults(admin, before)).rejects.toThrow(
      /Reply settings or properties changed/u,
    )
    const withTwo = await readDefaults(admin)
    await save(admin, {
      propertyId: property.id,
      scope: 'property',
      set: { useFirstName: false },
      reset: [],
      expectedVersion: 0,
    })
    await expect(changeDefaults(admin, withTwo)).rejects.toThrow(
      /Reply settings or properties changed/u,
    )
    expect((await readDefaults(admin)).version).toBe(0)
  })
})
