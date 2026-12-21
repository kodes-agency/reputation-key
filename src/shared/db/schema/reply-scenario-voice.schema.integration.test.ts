// Migration 0166 against PostgreSQL: property split flags, confirmed details,
// scenario settings with same-property typed references, and library order.

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'

const ORG = 'org-reply-scenario-voice-schema-01'
const OTHER_ORG = 'org-reply-scenario-voice-schema-02'
const PROPERTY = '81660000-0000-4000-8000-000000000001'
const SECOND_PROPERTY = '81660000-0000-4000-8000-000000000002'
const OTHER_PROPERTY = '81660000-0000-4000-8000-000000000003'
const ACTOR = 'user-reply-scenario-voice-schema'
const NOW = new Date('2026-12-16T08:00:00.000Z')
const SET_KEY = 'a'.repeat(64)

let lease: TestLease

const checkViolation = (constraint: string) => ({ code: '23514', constraint })
const foreignKeyViolation = (constraint: string) => ({ code: '23503', constraint })
const uniqueViolation = (constraint: string) => ({ code: '23505', constraint })

async function clean(): Promise<void> {
  const orgs = [ORG, OTHER_ORG]
  for (const table of [
    'reply_scenario_voices',
    'reply_voice_details',
    'reply_library_rotation',
    'property_reply_voices',
    'properties',
  ]) {
    await lease.pool.query(`DELETE FROM ${table} WHERE organization_id = ANY($1)`, [orgs])
  }
  await deleteTestOrganizations(lease.pool, orgs)
}

async function seedProperty(organizationId: string, propertyId: string): Promise<void> {
  await lease.pool.query(
    `INSERT INTO properties (
       id, organization_id, name, slug, timezone, source_epoch,
       default_reply_language, created_at, updated_at
     ) VALUES ($1, $2, 'Harbor House', $3, 'UTC', 0, 'en-Latn', $4, $4)`,
    [propertyId, organizationId, `scenario-voice-${propertyId.slice(-4)}`, NOW],
  )
}

async function seedVoice(organizationId: string, propertyId: string): Promise<void> {
  await lease.pool.query(
    `INSERT INTO property_reply_voices (organization_id, property_id, updated_by)
     VALUES ($1, $2, $3)`,
    [organizationId, propertyId, ACTOR],
  )
}

async function seed(): Promise<void> {
  for (const [id, slug] of [
    [ORG, 'reply-scenario-voice-schema-01'],
    [OTHER_ORG, 'reply-scenario-voice-schema-02'],
  ] as const) {
    await lease.pool.query(
      `INSERT INTO organization (id, name, slug, "createdAt") VALUES ($1, $2, $2, $3)`,
      [id, slug, NOW],
    )
  }
  await seedProperty(ORG, PROPERTY)
  await seedProperty(ORG, SECOND_PROPERTY)
  await seedProperty(OTHER_ORG, OTHER_PROPERTY)
  await seedVoice(ORG, PROPERTY)
  await seedVoice(ORG, SECOND_PROPERTY)
  await seedVoice(OTHER_ORG, OTHER_PROPERTY)
}

type DetailInput = Readonly<{
  organizationId?: string
  propertyId?: string
  id?: string
  kind?: string
  label?: string
  forms?: string
  revision?: number
  confirmedBy?: string
}>

async function insertDetail(input: DetailInput = {}): Promise<string> {
  const id = input.id ?? randomUUID()
  await lease.pool.query(
    `INSERT INTO reply_voice_details (
       organization_id, property_id, id, kind, label, forms, revision,
       confirmed_by, confirmed_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
    [
      input.organizationId ?? ORG,
      input.propertyId ?? PROPERTY,
      id,
      input.kind ?? 'signer',
      input.label ?? 'Front desk manager',
      input.forms ?? '{"all":{"name":"Maya Ruiz","title":"Manager"}}',
      input.revision ?? 1,
      input.confirmedBy ?? ACTOR,
      NOW,
    ],
  )
  return id
}

type ScenarioInput = Readonly<{
  organizationId?: string
  propertyId?: string
  scenario?: string
  language?: string | null
  topic?: string
  settings?: string
  contactId?: string | null
  signerId?: string | null
}>

async function insertScenario(input: ScenarioInput = {}): Promise<void> {
  await lease.pool.query(
    `INSERT INTO reply_scenario_voices (
       organization_id, property_id, scenario, language, topic, settings,
       contact_id, signer_id
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
    [
      input.organizationId ?? ORG,
      input.propertyId ?? PROPERTY,
      input.scenario ?? 'money',
      input.language === undefined ? 'es-Latn' : input.language,
      input.topic ?? 'base',
      input.settings ?? '{"register":"formal"}',
      input.contactId ?? null,
      input.signerId ?? null,
    ],
  )
}

async function insertRotation(keys: ReadonlyArray<string | null>, setKey = SET_KEY) {
  return lease.pool.query(
    `INSERT INTO reply_library_rotation (organization_id, property_id, set_key, ordered_keys)
     VALUES ($1, $2, $3, $4::text[])`,
    [ORG, PROPERTY, setKey, keys],
  )
}

beforeAll(async () => {
  lease = await acquireTestLease(getEnv().DATABASE_URL)
})

beforeEach(async () => {
  await clean()
  await seed()
})

afterAll(async () => {
  await clean()
  await lease.release()
})

describe('property split flags', () => {
  it('starts both star groups joined, and keeps the flags with the property voice', async () => {
    const saved = await lease.pool.query(
      `SELECT split_low, split_high, version FROM property_reply_voices
       WHERE organization_id = $1 AND property_id = $2`,
      [ORG, PROPERTY],
    )
    expect(saved.rows).toEqual([{ split_low: false, split_high: false, version: 1 }])

    await lease.pool.query(
      `UPDATE property_reply_voices SET split_low = true
       WHERE organization_id = $1 AND property_id = $2`,
      [ORG, PROPERTY],
    )
    await expect(
      lease.pool.query(
        `UPDATE property_reply_voices SET split_high = NULL
         WHERE organization_id = $1 AND property_id = $2`,
        [ORG, PROPERTY],
      ),
    ).rejects.toMatchObject({ code: '23502' })
  })
})

describe('confirmed details', () => {
  it('accepts a confirmed signer and a confirmed contact at one property', async () => {
    await insertDetail()
    await insertDetail({
      kind: 'contact',
      label: 'Guest relations',
      forms: '{"all":{"email":"care@example.test"}}',
    })
    const count = await lease.pool.query(
      'SELECT count(*)::int AS count FROM reply_voice_details WHERE organization_id = $1',
      [ORG],
    )
    expect(count.rows[0]?.count).toBe(2)
  })

  it('refuses an unknown kind, a blank or long label, empty forms and revision zero', async () => {
    await expect(insertDetail({ kind: 'manager' })).rejects.toMatchObject(
      checkViolation('reply_voice_details_kind_valid'),
    )
    await expect(insertDetail({ label: '  ' })).rejects.toMatchObject(
      checkViolation('reply_voice_details_label_valid'),
    )
    await expect(insertDetail({ label: ' Manager' })).rejects.toMatchObject(
      checkViolation('reply_voice_details_label_valid'),
    )
    await expect(insertDetail({ label: 'x'.repeat(81) })).rejects.toMatchObject({
      code: '22001',
    })
    for (const forms of ['{}', '[]', '"Maya"']) {
      await expect(insertDetail({ forms })).rejects.toMatchObject(
        checkViolation('reply_voice_details_forms_valid'),
      )
    }
    await expect(insertDetail({ revision: 0 })).rejects.toMatchObject(
      checkViolation('reply_voice_details_revision_positive'),
    )
    await expect(insertDetail({ confirmedBy: '' })).rejects.toMatchObject(
      checkViolation('reply_voice_details_confirmed_by_valid'),
    )
  })

  it('refuses an unconfirmed detail', async () => {
    await expect(
      lease.pool.query(
        `INSERT INTO reply_voice_details (organization_id, property_id, kind, label, forms)
         VALUES ($1, $2, 'signer', 'Team', '{"all":{"team":"The team"}}'::jsonb)`,
        [ORG, PROPERTY],
      ),
    ).rejects.toMatchObject({ code: '23502' })
  })

  it('refuses a detail for another account’s property', async () => {
    await expect(insertDetail({ propertyId: OTHER_PROPERTY })).rejects.toMatchObject(
      foreignKeyViolation('reply_voice_details_property_tenant_fk'),
    )
  })

  it('keeps one id per account and property', async () => {
    const id = await insertDetail()
    await expect(insertDetail({ id })).rejects.toMatchObject(
      uniqueViolation('reply_voice_details_pk'),
    )
  })
})

describe('scenario settings', () => {
  it('accepts every case, language and topic the settings allow', async () => {
    await insertScenario({ scenario: 'money', language: 'all', topic: 'parking' })
    await insertScenario({ scenario: 'praise_with_issue', language: 'bg-Cyrl' })
    await insertScenario({ scenario: 'stars_1_2', language: 'en-Latn' })
    await insertScenario({ scenario: 'star_5', language: 'all' })
  })

  it('refuses unknown codes, a missing language and a topic on a star case', async () => {
    await expect(insertScenario({ scenario: 'billing' })).rejects.toMatchObject(
      checkViolation('reply_scenario_voices_scenario_valid'),
    )
    await expect(insertScenario({ scenario: 'star_3' })).rejects.toMatchObject(
      checkViolation('reply_scenario_voices_scenario_valid'),
    )
    await expect(insertScenario({ language: 'es-Latn-MX' })).rejects.toMatchObject(
      checkViolation('reply_scenario_voices_language_valid'),
    )
    await expect(insertScenario({ language: 'und' })).rejects.toMatchObject(
      checkViolation('reply_scenario_voices_language_valid'),
    )
    await expect(insertScenario({ language: null })).rejects.toMatchObject({
      code: '23502',
    })
    await expect(insertScenario({ topic: 'breakfast' })).rejects.toMatchObject(
      checkViolation('reply_scenario_voices_topic_valid'),
    )
    await expect(
      insertScenario({ scenario: 'stars_4_5', topic: 'parking' }),
    ).rejects.toMatchObject(checkViolation('reply_scenario_voices_topic_valid'))
  })

  it('treats an omitted topic as the base setting and keeps one row per key', async () => {
    await lease.pool.query(
      `INSERT INTO reply_scenario_voices (organization_id, property_id, scenario, language, settings)
       VALUES ($1, $2, 'complaint', 'all', '{"detail":"brief"}'::jsonb)`,
      [ORG, PROPERTY],
    )
    await expect(
      insertScenario({ scenario: 'complaint', language: 'all', topic: 'base' }),
    ).rejects.toMatchObject(uniqueViolation('reply_scenario_voices_pk'))
    await insertScenario({ scenario: 'complaint', language: 'es-Latn', topic: 'base' })
  })

  it('stores only explicit choices: no empty row and no non-object settings', async () => {
    await expect(insertScenario({ settings: '{}' })).rejects.toMatchObject(
      checkViolation('reply_scenario_voices_explicit'),
    )
    await expect(insertScenario({ settings: '[]' })).rejects.toMatchObject(
      checkViolation('reply_scenario_voices_settings_valid'),
    )
    const signerId = await insertDetail()
    await insertScenario({ settings: '{}', signerId })
  })

  it('needs a saved property voice for the same account', async () => {
    await lease.pool.query(
      `DELETE FROM property_reply_voices WHERE organization_id = $1 AND property_id = $2`,
      [ORG, SECOND_PROPERTY],
    )
    await expect(insertScenario({ propertyId: SECOND_PROPERTY })).rejects.toMatchObject(
      foreignKeyViolation('reply_scenario_voices_property_voice_fk'),
    )
    await expect(
      insertScenario({ organizationId: OTHER_ORG, propertyId: PROPERTY }),
    ).rejects.toMatchObject(
      foreignKeyViolation('reply_scenario_voices_property_voice_fk'),
    )
  })

  it('uses a contact only as a contact and a signer only as a signer', async () => {
    const contactId = await insertDetail({
      kind: 'contact',
      forms: '{"all":{"phone":"+1 555 0100"}}',
    })
    const signerId = await insertDetail({ kind: 'signer' })

    await insertScenario({ contactId, signerId })
    await expect(
      insertScenario({ scenario: 'complaint', contactId: signerId }),
    ).rejects.toMatchObject(foreignKeyViolation('reply_scenario_voices_contact_fk'))
    await expect(
      insertScenario({ scenario: 'complaint', signerId: contactId }),
    ).rejects.toMatchObject(foreignKeyViolation('reply_scenario_voices_signer_fk'))
    await expect(
      lease.pool.query(
        `UPDATE reply_scenario_voices SET contact_kind = 'signer', contact_id = $3
         WHERE organization_id = $1 AND property_id = $2`,
        [ORG, PROPERTY, signerId],
      ),
    ).rejects.toMatchObject(checkViolation('reply_scenario_voices_reference_kinds_valid'))
  })

  it('refuses a detail from another property of the same account', async () => {
    const signerId = await insertDetail({ propertyId: SECOND_PROPERTY })
    await expect(insertScenario({ signerId })).rejects.toMatchObject(
      foreignKeyViolation('reply_scenario_voices_signer_fk'),
    )
  })

  it('keeps a detail in use until every setting stops using it', async () => {
    const signerId = await insertDetail()
    await insertScenario({ signerId })
    await expect(
      lease.pool.query(`DELETE FROM reply_voice_details WHERE id = $1`, [signerId]),
    ).rejects.toMatchObject(foreignKeyViolation('reply_scenario_voices_signer_fk'))
    await expect(
      lease.pool.query(`UPDATE reply_voice_details SET kind = 'contact' WHERE id = $1`, [
        signerId,
      ]),
    ).rejects.toMatchObject(foreignKeyViolation('reply_scenario_voices_signer_fk'))
  })
})

describe('library rotation', () => {
  it('keeps one ordered list per option set', async () => {
    await insertRotation(['builtin:thanks-1', 'builtin:thanks-2'])
    await expect(insertRotation(['builtin:thanks-1'])).rejects.toMatchObject(
      uniqueViolation('reply_library_rotation_pk'),
    )
    await insertRotation(['builtin:thanks-1'], 'b'.repeat(64))
  })

  it('refuses a malformed set key and an empty, oversized or blank key list', async () => {
    await expect(insertRotation(['a'], 'A'.repeat(64))).rejects.toMatchObject(
      checkViolation('reply_library_rotation_set_key_valid'),
    )
    await expect(insertRotation(['a'], 'a'.repeat(63))).rejects.toMatchObject(
      checkViolation('reply_library_rotation_set_key_valid'),
    )
    for (const keys of [
      [],
      Array.from({ length: 257 }, (_, index) => `key-${index}`),
      ['builtin:thanks-1', ''],
      ['builtin:thanks-1', null],
    ]) {
      await expect(insertRotation(keys)).rejects.toMatchObject(
        checkViolation('reply_library_rotation_keys_valid'),
      )
    }
    await insertRotation(Array.from({ length: 256 }, (_, index) => `key-${index}`))
  })

  it('refuses a property of another account', async () => {
    await expect(
      lease.pool.query(
        `INSERT INTO reply_library_rotation (organization_id, property_id, set_key, ordered_keys)
         VALUES ($1, $2, $3, ARRAY['a'])`,
        [ORG, OTHER_PROPERTY, SET_KEY],
      ),
    ).rejects.toMatchObject(
      foreignKeyViolation('reply_library_rotation_property_tenant_fk'),
    )
  })
})

describe('property deletion', () => {
  it('waits until the property’s reply settings are erased', async () => {
    await insertDetail({ propertyId: SECOND_PROPERTY })
    await lease.pool.query(
      `DELETE FROM property_reply_voices WHERE organization_id = $1 AND property_id = $2`,
      [ORG, SECOND_PROPERTY],
    )
    await expect(
      lease.pool.query(`DELETE FROM properties WHERE id = $1`, [SECOND_PROPERTY]),
    ).rejects.toMatchObject(foreignKeyViolation('reply_voice_details_property_tenant_fk'))
  })
})
