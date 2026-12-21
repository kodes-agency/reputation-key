import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { organizationId, propertyId } from '#/shared/domain/ids'
import {
  createReplyWebCredentials,
  type ReplyWebCredentials,
} from '#/shared/reply/reply-web-credential.server'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  voiceDetailSchema,
} from '#/shared/reply-library/scenario-settings'
import type { ScenarioActor } from './reply-library-repository.port.server'
import { prepareScenarioCommand } from './scenario-confirmation.server'
import {
  scenarioCommandSchema,
  type ScenarioCommand,
  type ScenarioPreview,
} from './scenario-voice.contracts'

// Invented key material, fresh for each test process.
const hex = () => randomBytes(32).toString('hex')
const HMAC_V1 = `v1:${hex()}`
const HMAC_V2 = `v2:${hex()}`
const SEAL_V1 = `s1:${hex()}`
const SEAL_V2 = `s2:${hex()}`
const T0 = Date.parse('2026-12-16T10:00:00.000Z')
const MINUTE = 60_000

const actor: ScenarioActor = Object.freeze({
  organizationId: organizationId('org-settings-receipt'),
  propertyId: propertyId('83000000-0000-4000-8000-0000000000a1'),
  actorId: 'user-settings-admin',
})
const LEGACY_KEY = Buffer.alloc(32, 7)

const signer = voiceDetailSchema.parse({
  id: '83000000-0000-4000-8000-0000000000d1',
  kind: 'signer',
  revision: 1,
  label: 'Duty manager',
  forms: { all: { title: 'Manager' } },
})
const baseCurrent = {
  state: { ...EMPTY_SCENARIO_STATE, details: [signer] },
  facts: { propertyName: 'Pier House', languageTag: 'en-Latn' },
  voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
  propertyVersion: 3,
  accountVersion: 2,
}
type Current = typeof baseCurrent

const preview: ScenarioPreview = scenarioCommandSchema.parse({
  kind: 'preview',
  scope: 'property',
  propertyId: actor.propertyId,
  expectedAccountVersion: 2,
  expectedPropertyVersion: 3,
  changes: {
    rows: [
      {
        scenario: 'money',
        language: 'en-Latn',
        set: {
          register: 'conversational',
          signature: { action: 'use', value: signer.id },
        },
        reset: [],
      },
    ],
    details: [],
  },
}) as ScenarioPreview

function replica(
  input: Partial<{ hmacKeys: string; sealKeys: string; at: number }> = {},
): ReplyWebCredentials {
  return createReplyWebCredentials({
    hmacKeys: input.hmacKeys ?? HMAC_V1,
    sealKeys: input.sealKeys ?? SEAL_V1,
    now: () => new Date(input.at ?? T0),
  })
}

function run(
  command: ScenarioCommand,
  options: Partial<{
    credentials: ReplyWebCredentials | null
    now: number
    current: Current
    actor: ScenarioActor
  }> = {},
) {
  return prepareScenarioCommand({
    actor: options.actor ?? actor,
    command,
    current: options.current ?? baseCurrent,
    key: LEGACY_KEY,
    now: options.now ?? T0,
    ...('credentials' in options ? { settingsCredentials: options.credentials } : {}),
  })
}

function confirmationFrom(result: ReturnType<typeof run>): string {
  if (result.result.status !== 'preview') throw new Error(result.result.status)
  return result.result.confirmation
}

const apply = (confirmation: string, base: ScenarioCommand = preview): ScenarioCommand =>
  scenarioCommandSchema.parse({ ...base, kind: 'apply', confirmation })

const isConflict = (result: ReturnType<typeof run>) =>
  result.result.status === 'conflict' && result.state === undefined

describe('pre-release manual confirmation (no web credential service passed)', () => {
  it('still issues and accepts the v1 receipt under the context key', () => {
    const confirmation = confirmationFrom(run(preview))
    expect(confirmation).toMatch(/^v1\.[0-9]{13}\.[a-f0-9]{64}$/u)
    expect(run(apply(confirmation)).result).toEqual({ status: 'saved' })
  })

  it('refuses a sealed settings-v1 credential', () => {
    const sealed = confirmationFrom(run(preview, { credentials: replica() }))
    expect(isConflict(run(apply(sealed)))).toBe(true)
  })
})

describe('sealed settings-v1 confirmation', () => {
  it('is issued on one web replica and redeemed on another holding the same keys', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    expect(issued.startsWith('rv1.settings-v1.v1.s1.')).toBe(true)
    expect(scenarioCommandSchema.safeParse(apply(issued)).success).toBe(true)

    const other = replica({ at: T0 + 9 * MINUTE })
    const saved = run(apply(issued), { credentials: other, now: T0 + 9 * MINUTE })
    expect(saved.result).toEqual({ status: 'saved' })
    expect(saved.state?.rows).toHaveLength(1)
  })

  it('carries no property, actor, tenant, detail or wording value in readable form', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    const decoded = issued
      .split('.')
      .slice(4)
      .map((field) => Buffer.from(field, 'base64url').toString('latin1'))
      .join('')
    for (const value of [
      'Pier House',
      'Duty manager',
      'Manager',
      'conversational',
      actor.actorId,
      actor.organizationId,
      actor.propertyId,
      signer.id,
    ]) {
      expect(issued).not.toContain(value)
      expect(decoded).not.toContain(value)
    }
  })

  it('refuses a pre-release v1 receipt once the sealed service is active', () => {
    const legacy = confirmationFrom(run(preview))
    expect(isConflict(run(apply(legacy), { credentials: replica() }))).toBe(true)
  })

  it('refuses a tampered credential', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    const fields = issued.split('.')
    for (const index of [4, 5, 6]) {
      const bytes = Buffer.from(fields[index]!, 'base64url')
      bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0x01
      const altered = [...fields]
      altered[index] = bytes.toString('base64url')
      expect(isConflict(run(apply(altered.join('.')), { credentials: replica() }))).toBe(
        true,
      )
    }
  })

  it('refuses another actor, another tenant and another property', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    for (const other of [
      { ...actor, actorId: 'user-other-admin' },
      { ...actor, organizationId: organizationId('org-other-tenant') },
      { ...actor, propertyId: propertyId('83000000-0000-4000-8000-0000000000a2') },
    ]) {
      expect(
        isConflict(run(apply(issued), { credentials: replica(), actor: other })),
      ).toBe(true)
    }
  })

  it('refuses a replay after the settings, a detail or the public facts changed', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    const advanced = { ...baseCurrent, propertyVersion: 4 }
    const replay = apply(issued, { ...preview, expectedPropertyVersion: 4 })
    expect(isConflict(run(replay, { credentials: replica(), current: advanced }))).toBe(
      true,
    )

    const relabelled = {
      ...baseCurrent,
      state: { ...baseCurrent.state, details: [{ ...signer, label: 'Front office' }] },
    }
    expect(
      isConflict(run(apply(issued), { credentials: replica(), current: relabelled })),
    ).toBe(true)

    const renamed = {
      ...baseCurrent,
      facts: { ...baseCurrent.facts, propertyName: 'Quay' },
    }
    expect(
      isConflict(run(apply(issued), { credentials: replica(), current: renamed })),
    ).toBe(true)
  })

  it('refuses a different proposal', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    const other = scenarioCommandSchema.parse({
      ...preview,
      kind: 'apply',
      confirmation: issued,
      changes: {
        rows: [{ ...preview.changes.rows[0]!, set: { register: 'formal' } }],
        details: [],
      },
    })
    expect(isConflict(run(other, { credentials: replica() }))).toBe(true)
  })

  it('expires within ten minutes', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    const at = (ms: number) =>
      run(apply(issued), { credentials: replica({ at: T0 + ms }), now: T0 + ms })
    expect(at(10 * MINUTE - 1).result).toEqual({ status: 'saved' })
    expect(isConflict(at(10 * MINUTE))).toBe(true)
  })

  it('survives a rotation while the old key is retained and fails once it retires', () => {
    const issued = confirmationFrom(run(preview, { credentials: replica() }))
    const switched = replica({
      hmacKeys: `${HMAC_V2},${HMAC_V1}`,
      sealKeys: `${SEAL_V2},${SEAL_V1}`,
    })
    expect(run(apply(issued), { credentials: switched }).result).toEqual({
      status: 'saved',
    })
    const renewed = confirmationFrom(run(preview, { credentials: switched }))
    expect(renewed.startsWith('rv1.settings-v1.v2.s2.')).toBe(true)

    const retired = replica({ hmacKeys: HMAC_V2, sealKeys: SEAL_V2 })
    expect(isConflict(run(apply(issued), { credentials: retired }))).toBe(true)
    expect(run(apply(renewed), { credentials: retired }).result).toEqual({
      status: 'saved',
    })
  })
})

describe('after cutover without web keys', () => {
  it('issues nothing and redeems nothing', () => {
    const offline = run(preview, { credentials: null })
    expect(isConflict(offline)).toBe(true)
    expect(offline.result).not.toHaveProperty('confirmation')

    const sealed = confirmationFrom(run(preview, { credentials: replica() }))
    const legacy = confirmationFrom(run(preview))
    expect(isConflict(run(apply(sealed), { credentials: null }))).toBe(true)
    expect(isConflict(run(apply(legacy), { credentials: null }))).toBe(true)
  })

  it('fails safe when the service was disposed at shutdown', () => {
    const credentials = replica()
    const sealed = confirmationFrom(run(preview, { credentials }))
    credentials.dispose()
    expect(isConflict(run(preview, { credentials }))).toBe(true)
    expect(isConflict(run(apply(sealed), { credentials }))).toBe(true)
  })
})
