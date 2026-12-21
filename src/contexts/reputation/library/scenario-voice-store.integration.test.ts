import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import type {
  ScenarioChanges,
  ScenarioCommand,
  ScenarioPreview,
  ScenarioRowChange,
} from './scenario-voice.contracts'
import { createReplyLibraryRepository } from './reply-library-repository.server'

const org = organizationId('org-reply-scenario-store')
const first = propertyId('83000000-0000-4000-8000-000000000001')
const second = propertyId('83000000-0000-4000-8000-000000000002')
const actor = 'user-scenario-store'
const at = new Date('2026-12-01T12:00:00Z')
let now = at
const authorize = vi.fn(async () => true)
const repository = createReplyLibraryRepository(getDb(), () => now, {
  authorize,
  confirmationKey: Buffer.alloc(32, 7),
  readBrand: async () => null,
})
let pool: Pool
async function clean() {
  for (const table of [
    'reply_scenario_voices',
    'reply_voice_details',
    'property_reply_voices',
    'organization_reply_voices',
    'properties',
  ]) {
    await pool.query(`DELETE FROM ${table} WHERE organization_id = $1`, [org])
  }
  await deleteTestOrganizations(pool, [org])
}
async function addProperty(id: string) {
  await pool.query(
    `INSERT INTO properties (id,organization_id,name,slug,timezone,source_epoch,default_reply_language,created_at,updated_at)
 VALUES ($1,$2,'Pier House',$3,'UTC',0,'es-Latn-MX',$4,$4)`,
    [id, org, 'pier-' + id, at],
  )
}
beforeAll(() => {
  pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 2 })
})
beforeEach(async () => {
  now = at
  authorize.mockReset().mockResolvedValue(true)
  await clean()
  await pool.query(
    `INSERT INTO organization (id,name,slug,"createdAt") VALUES ($1,'Scenario settings','scenario-settings-store',$2)`,
    [org, at],
  )
  await addProperty(first)
})
afterAll(async () => {
  await clean()
  await pool.end()
})

const money: ScenarioRowChange = {
  scenario: 'money',
  language: 'all',
  topic: 'base',
  set: { signature: { action: 'use', value: 'new-gm' } },
  reset: [],
}
const changes: ScenarioChanges = {
  rows: [money, { ...money, scenario: 'complaint' }],
  details: [
    {
      action: 'create',
      kind: 'signer',
      localId: 'new-gm',
      confirmed: true,
      label: 'General manager',
      forms: { all: { title: 'Manager' }, 'es-Latn': { title: 'Gerente' } },
    },
  ],
}
const preview: ScenarioPreview = {
  kind: 'preview',
  propertyId: first,
  scope: 'property',
  expectedAccountVersion: 0,
  expectedPropertyVersion: 0,
  changes,
}
const run = (command: ScenarioCommand, actorId = actor) =>
  repository.scenarioCommand({
    organizationId: org,
    propertyId: propertyId(command.propertyId),
    actorId,
    command,
  })
const read = async (id = first) => repository.loadSnapshot(org, id, true)
async function approved(input: ScenarioPreview = preview) {
  const result = await run(input)
  if (result.status !== 'preview') throw new Error(JSON.stringify(result))
  return { ...input, kind: 'apply' as const, confirmation: result.confirmation }
}
async function configure() {
  expect(await run(await approved())).toEqual({ status: 'saved' })
  const detail = (await read())?.scenarioState?.details[0]
  if (!detail) throw new Error('Expected the new manager to be present')
  return detail
}
describe.sequential('property voice preview and apply in PostgreSQL', () => {
  it('refuses legacy property and account writes if the admin loses authority', async () => {
    authorize.mockResolvedValue(false)
    for (const scope of ['account', 'property'] as const) {
      await expect(
        repository.saveVoice({
          scope,
          actorId: actor,
          organizationId: org,
          propertyId: first,
          set: { useFirstName: false },
          reset: [],
          expectedVersion: 0,
        }),
      ).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect(await read()).toMatchObject({ accountVoice: null, propertyVoice: null })
  })
  it('cannot put details back onto a purged property', async () => {
    const apply = await approved()
    await pool.query("UPDATE properties SET lifecycle_state='purged' WHERE id=$1", [
      first,
    ])
    expect(await read()).toBeNull()
    await expect(run(preview)).rejects.toMatchObject({ code: 'property_not_found' })
    await expect(run(apply)).rejects.toMatchObject({ code: 'property_not_found' })
    expect(
      (
        await pool.query('SELECT id FROM reply_voice_details WHERE property_id=$1', [
          first,
        ])
      ).rows,
    ).toEqual([])
  })
  it('previews actual direct and inherited uses without touching a row, even when cancelled', async () => {
    const result = await run(preview)
    expect(result.status).toBe('preview')
    if (result.status !== 'preview') return
    expect(result.confirmation).not.toContain('Manager')
    expect(result.comparison.impacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rating: 5,
          scope: { scenario: 'money', language: 'es-Latn', topic: 'parking' },
          fields: expect.arrayContaining([
            expect.objectContaining({
              field: 'signature',
              after: expect.stringContaining('Gerente'),
            }),
          ]),
        }),
      ]),
    )
    expect(await read()).toMatchObject({
      accountVoice: null,
      propertyVoice: null,
      scenarioState: { rows: [], details: [] },
    })
  })
  it('serialises first writes and rejects a replay after the first commit', async () => {
    const command = await approved()
    const results = await Promise.all([run(command), run(command)])
    expect(results.map((x) => x.status).sort()).toEqual(['conflict', 'saved'])
    expect(await read()).toMatchObject({
      accountVoice: null,
      propertyVoice: { version: 1 },
      scenarioState: { details: [{ revision: 1 }], rows: [{}, {}] },
    })
    expect((await run(command)).status).toBe('conflict')
  })
  it('binds the actor, patch, property, clock and locked public details', async () => {
    const apply = await approved()
    await addProperty(second)
    for (const attempt of [
      run(apply, 'other-admin'),
      run({ ...apply, propertyId: second }),
      run({ ...apply, changes: { ...changes, splitHigh: true } }),
    ]) {
      expect((await attempt).status).toBe('conflict')
    }
    await pool.query("UPDATE properties SET name='New Pier House' WHERE id=$1", [first])
    expect((await run(apply)).status).toBe('conflict')
    const fresh = await approved()
    now = new Date(at.getTime() + 600000)
    expect((await run(fresh)).status).toBe('conflict')
    expect((await read())?.propertyVoice).toBeNull()
    expect((await read(second))?.propertyVoice).toBeNull()
  })
  it('rechecks authority at apply and aborts even a first write', async () => {
    const apply = await approved()
    authorize.mockResolvedValue(false)
    await expect(run(apply)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(run(preview)).rejects.toMatchObject({ code: 'forbidden' })
    expect((await read())?.propertyVoice).toBeNull()
  })
  it('keeps an intervening omission on a fresh two-admin replacement', async () => {
    const detail = await configure()
    const update: ScenarioPreview = {
      ...preview,
      expectedPropertyVersion: 1,
      changes: {
        rows: [],
        details: [
          {
            action: 'replace',
            kind: 'signer',
            id: detail.id,
            expectedRevision: 1,
            label: 'Director',
            forms: { all: { title: 'Director' } },
            confirmed: true,
          },
        ],
      },
    }
    const stale = await approved(update)
    const omit: ScenarioRowChange = {
      ...money,
      language: 'es-Latn',
      topic: 'parking',
      set: { signature: { action: 'omit' } },
    }
    await run(
      await approved({ ...update, changes: { rows: [omit], details: [] } }),
      'user-scenario-store',
    )
    expect((await run(stale)).status).toBe('conflict')
    const next = { ...update, expectedPropertyVersion: 2 }
    const comparison = await run(next)
    if (comparison.status !== 'preview') throw new Error('Expected a new preview')
    expect(
      comparison.comparison.impacts.some(
        ({ scope }) =>
          scope.topic === 'parking' &&
          scope.language === 'es-Latn' &&
          scope.scenario === 'money',
      ),
    ).toBe(false)
    await run(await approved(next))
    const snapshot = await read()
    expect(snapshot?.scenarioState?.details).toMatchObject([
      { revision: 2, label: 'Director' },
    ])
    expect(snapshot?.scenarioState?.rows).toContainEqual({
      scenario: 'money',
      language: 'es-Latn',
      topic: 'parking',
      settings: omit.set,
    })
    expect(snapshot?.propertyVoice?.version).toBe(3)
  })
  it('withholds confirmation on a provisional rating change without blocking the split or a written choice', async () => {
    const pending = {
      ...money,
      scenario: 'star_2' as const,
      set: { register: 'formal' as const },
    }
    const splitLow = {
      ...preview,
      changes: { ...changes, splitLow: true, rows: [...changes.rows, pending] },
    }
    expect(await run(splitLow)).toMatchObject({
      status: 'invalid',
      message: expect.stringContaining('Bulgarian'),
    })
    expect((await read())?.propertyVoice).toBeNull()
    await run(await approved({ ...splitLow, changes: { ...changes, splitLow: true } }))
    expect((await read())?.scenarioState).toMatchObject({
      splitLow: true,
      rows: [{}, {}],
    })
  })
  it('keeps version and timestamps on a no-op, preserves splits through a legacy property save and reclaims only merged children', async () => {
    const split = {
      ...preview,
      changes: {
        splitLow: true,
        splitHigh: true,
        details: [],
        rows: [
          {
            ...money,
            scenario: 'star_1' as const,
            language: 'en-Latn' as const,
            set: { signature: { action: 'omit' as const } },
          },
        ],
      },
    }
    await run(await approved(split))
    now = new Date(at.getTime() + 1000)
    expect(await run(await approved({ ...split, expectedPropertyVersion: 1 }))).toEqual({
      status: 'unchanged',
    })
    const saved = await pool.query(
      'SELECT version,updated_at FROM property_reply_voices WHERE property_id=$1',
      [first],
    )
    expect(saved.rows[0]).toMatchObject({ version: 1, updated_at: at })
    await repository.saveVoice({
      organizationId: org,
      propertyId: first,
      scope: 'property',
      expectedVersion: 1,
      set: { useFirstName: false },
      reset: [],
      actorId: actor,
    })
    expect((await read())?.scenarioState).toMatchObject({
      splitLow: true,
      splitHigh: true,
      rows: [{ scenario: 'star_1' }],
    })
    const merge = await approved({
      ...preview,
      expectedPropertyVersion: 2,
      changes: { rows: [], details: [], splitLow: false },
    })
    expect(await run(merge)).toEqual({ status: 'saved' })
    expect(await read()).toMatchObject({
      scenarioState: { splitLow: false, splitHigh: true, rows: [] },
      propertyVoice: { version: 3, useFirstName: false },
    })
  })
  it('refuses a second property and a contact slot referring to the first property’s manager', async () => {
    const entry = await configure()
    await addProperty(second)
    const use = { action: 'use' as const, value: entry.id }
    expect(
      (
        await run({
          ...preview,
          propertyId: second,
          changes: { rows: [{ ...money, set: { signature: use } }], details: [] },
        })
      ).status,
    ).toBe('invalid')
    expect(
      (
        await run({
          ...preview,
          expectedPropertyVersion: 1,
          changes: { rows: [{ ...money, set: { contact: use } }], details: [] },
        })
      ).status,
    ).toBe('invalid')
    expect((await read(second))?.propertyVoice).toBeNull()
  })
})
