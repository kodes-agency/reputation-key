import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { orderLibraryOptions } from '#/shared/reply-library/reply-rotation'
import {
  advanceLibraryRotation,
  findLibraryOrder,
  pruneTemplateOrders,
  pruneFrameOrders,
  wordingOptions,
  frameOptions,
  type LibraryOptionSet,
} from './library-rotation.server'

const db = getDb()
const tenant = organizationId('org-library-order')
const other = organizationId('org-library-order-other')
const first = {
  organizationId: tenant,
  propertyId: propertyId('92000000-0000-4000-8000-000000000001'),
}
const second = {
  organizationId: tenant,
  propertyId: propertyId('92000000-0000-4000-8000-000000000002'),
}
const foreign = {
  organizationId: other,
  propertyId: propertyId('92000000-0000-4000-8000-000000000003'),
}
const identity = {
  layer: 'property',
  ref: 'builtin:RO3',
  revision: 1,
  templateId: 'a',
  revisionId: 'revision-a',
} as const
const alternatives = ['front desk wording', 'other wording']
const set = wordingOptions(identity, alternatives)
const signOff = frameOptions(
  { account: 0, property: 1 },
  'stars_3',
  'en-Latn',
  'signOff',
  2,
)
const read = (options: LibraryOptionSet = set, scope = first) =>
  findLibraryOrder(db, { ...scope, set: options })
const confirm = (option: string, scope = first, options = set) =>
  db.transaction((tx) => advanceLibraryRotation(tx, scope, [{ set: options, option }]))
let pool: Pool
async function clean() {
  for (const table of ['reply_library_rotation', 'properties']) {
    await pool.query('DELETE FROM ' + table + ' WHERE organization_id = ANY ($1)', [
      [tenant, other],
    ])
  }
  await deleteTestOrganizations(pool, [tenant, other])
}
beforeAll(() => {
  pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 2 })
})
beforeEach(async () => {
  await clean()
  for (const org of [tenant, other])
    await pool.query(
      'INSERT INTO organization (id,name,slug,"createdAt") VALUES ($1,$1,$1,now())',
      [org],
    )
  for (const { propertyId, organizationId } of [first, second, foreign])
    await pool.query(
      "INSERT INTO properties (id,organization_id,name,slug,timezone,source_epoch,created_at,updated_at) VALUES ($1,$2,'Pier',$3,'UTC',0,now(),now())",
      [propertyId, organizationId, 'property-' + propertyId],
    )
})
afterAll(async () => {
  await clean()
  await pool.end()
})

describe('publication order scoped to one current library option set', () => {
  it('records only opaque keys in relative order, survives restore and prefers an unused translation', async () => {
    expect(await read()).toEqual([])
    expect(
      (
        await pool.query(
          'SELECT * FROM reply_library_rotation WHERE organization_id=$1',
          [tenant],
        )
      ).rows,
    ).toHaveLength(0)
    await confirm('front desk wording')
    const exportRows = await pool.query(
      'SELECT * FROM reply_library_rotation WHERE organization_id=$1',
      [tenant],
    )
    expect(exportRows.rows).toEqual([
      {
        organization_id: tenant,
        property_id: first.propertyId,
        set_key: expect.stringMatching(/^[a-f0-9]{64}$/u),
        ordered_keys: [expect.stringMatching(/^[a-f0-9]{64}$/u)],
      },
    ])
    const keys = exportRows.rows[0].ordered_keys
    await pool.query('DELETE FROM reply_library_rotation WHERE organization_id=$1', [
      tenant,
    ])
    await pool.query(
      'INSERT INTO reply_library_rotation (organization_id,property_id,set_key,ordered_keys) VALUES ($1,$2,$3,$4)',
      [tenant, first.propertyId, set.setKey, keys],
    )
    const sameSet = wordingOptions(identity, [...alternatives].reverse())
    expect(
      orderLibraryOptions(alternatives, await read(sameSet), 'other review')[0],
    ).toBe('other wording')
    await confirm('other wording')
    await confirm('front desk wording')
    await confirm('front desk wording')
    expect(await read()).toEqual(['other wording', 'front desk wording'])
    expect(await read(set, second)).toEqual([])
    expect(await read(set, foreign)).toEqual([])
    expect(await read(set, { ...first, organizationId: other })).toEqual([])
  })
  it('serialises overlapping first uses of wording and frame in opposite input order', async () => {
    const apply = (wording: string, index: string, reverse: boolean) =>
      db.transaction((tx) => {
        const changes = [
          { set, option: wording },
          { set: signOff, option: index },
        ]
        return advanceLibraryRotation(tx, first, reverse ? changes.reverse() : changes)
      })
    await Promise.all([
      apply('front desk wording', '0', false),
      apply('other wording', '1', true),
    ])
    expect(new Set(await read())).toEqual(new Set(alternatives))
    expect(await read(signOff)).toEqual(
      (await read()).map((key) => String(alternatives.indexOf(key))),
    )
  })
  it('does nothing on an absent transition, expired source or retired key and rolls back with the enclosing transaction', async () => {
    await confirm('retired')
    await db.transaction((tx) => advanceLibraryRotation(tx, first, null))
    await db.transaction((tx) => advanceLibraryRotation(tx, first, []))
    expect(await read()).toEqual([])
    await expect(
      db.transaction(async (tx) => {
        await advanceLibraryRotation(tx, first, [{ set, option: 'other wording' }])
        throw Error('confirmation rolled back')
      }),
    ).rejects.toThrow('confirmation rolled back')
    expect(await read()).toEqual([])
  })
  it('isolates a recreated version one, other layers, distinct options, cases, languages and voice versions', async () => {
    await confirm('other wording')
    await confirm('1', first, signOff)
    for (const change of [
      { templateId: 'b' },
      { revisionId: 'revision-b' },
      { layer: 'account' as const },
      { revision: 2 },
    ]) {
      expect(
        await read(wordingOptions({ ...identity, ...change }, alternatives)),
      ).toEqual([])
    }
    expect(await read(wordingOptions(identity, ['other wording', 'third']))).toEqual([])
    expect(
      await read(
        frameOptions({ account: 0, property: 2 }, 'stars_3', 'en-Latn', 'signOff', 2),
      ),
    ).toEqual([])
    expect(
      await read(
        frameOptions({ account: 0, property: 1 }, 'stars_4_5', 'en-Latn', 'signOff', 2),
      ),
    ).toEqual([])
    expect(
      await read(
        frameOptions({ account: 0, property: 1 }, 'stars_3', 'bg-Cyrl', 'signOff', 2),
      ),
    ).toEqual([])
    expect(
      await read(
        frameOptions({ account: 0, property: 1 }, 'stars_3', 'en-Latn', 'emoji', 2),
      ),
    ).toEqual([])
  })
  it('drops retired choices with their owner, without erasing another layer, property or tenant', async () => {
    const inherited = wordingOptions({ ...identity, layer: 'account' }, alternatives)
    for (const scope of [first, second, foreign]) {
      await confirm('other wording', scope)
      await confirm('other wording', scope, inherited)
      await confirm('0', scope, signOff)
    }
    await db.transaction((tx) =>
      pruneTemplateOrders(tx, { ...first, scope: 'account', ref: identity.ref }),
    )
    expect(await read(inherited)).toEqual([])
    expect(await read(inherited, second)).toEqual([])
    expect(await read(inherited, foreign)).toEqual(['other wording'])
    expect(await read()).toEqual(['other wording'])
    await db.transaction((tx) =>
      pruneTemplateOrders(tx, { ...first, scope: 'property', ref: identity.ref }),
    )
    expect(await read()).toEqual([])
    expect(await read(set, second)).toEqual(['other wording'])
    expect(await read(signOff)).toEqual(['0'])
    await db.transaction((tx) => pruneFrameOrders(tx, { ...first, scope: 'property' }))
    expect(await read(signOff)).toEqual([])
    expect(await read(signOff, second)).toEqual(['0'])
    await db.transaction((tx) => pruneFrameOrders(tx, { ...first, scope: 'account' }))
    expect(await read(signOff, second)).toEqual([])
    expect(await read(signOff, foreign)).toEqual(['0'])
  })
})
