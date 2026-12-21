import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { z } from 'zod/v4'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import {
  issueSettingsReceipt,
  settingsReceiptMatches,
  type SettingsReceiptBinding,
} from './scenario-settings-receipt.server'

const T0 = Date.parse('2026-12-16T10:00:00.000Z')
const MINUTE = 60_000
const keys = {
  hmacKeys: `v1:${randomBytes(32).toString('hex')}`,
  sealKeys: `s1:${randomBytes(32).toString('hex')}`,
}
const service = () => createReplyWebCredentials({ ...keys, now: () => new Date(T0) })

const binding: SettingsReceiptBinding = {
  actor: {
    organizationId: organizationId('org-receipt'),
    propertyId: propertyId('83000000-0000-4000-8000-0000000000b1'),
    actorId: 'user-receipt',
  },
  accountVersion: 1,
  propertyVersion: 5,
  commitment: { facts: { propertyName: 'Pier House' }, absent: undefined, list: [1, 2] },
}

describe('settings-v1 receipt', () => {
  it('binds only IDs, versions and one keyed digest as claims', () => {
    const credentials = service()
    const receipt = issueSettingsReceipt(credentials, binding, new Date(T0 + MINUTE))!
    const claims = credentials
      .purpose(
        'settings-v1',
        z.strictObject({
          propertyId: z.uuid(),
          accountVersion: z.int(),
          propertyVersion: z.int(),
          commitment: z.string(),
        }),
        { maxEncodedLength: 2048 },
      )
      .redeem({ scope: binding.actor, credential: receipt })
    expect(claims.ok && Object.keys(claims.claims).sort()).toEqual([
      'accountVersion',
      'commitment',
      'propertyId',
      'propertyVersion',
    ])
    expect(claims.ok && claims.claims.commitment).toMatch(/^v1\.[A-Za-z0-9_-]{43}$/u)
  })

  it('compares the commitment in canonical form, ignoring key order and absent fields', () => {
    const credentials = service()
    const receipt = issueSettingsReceipt(credentials, binding, new Date(T0 + MINUTE))!
    const reordered = {
      ...binding,
      commitment: { list: [1, 2], facts: { propertyName: 'Pier House' } },
    }
    expect(settingsReceiptMatches(service(), reordered, receipt, T0)).toBe(true)
    expect(
      settingsReceiptMatches(
        service(),
        {
          ...binding,
          commitment: { list: [2, 1], facts: { propertyName: 'Pier House' } },
        },
        receipt,
        T0,
      ),
    ).toBe(false)
    expect(
      settingsReceiptMatches(service(), { ...binding, accountVersion: 2 }, receipt, T0),
    ).toBe(false)
  })

  it('is never issued for more than ten minutes and refuses at its own deadline', () => {
    const credentials = service()
    expect(
      issueSettingsReceipt(credentials, binding, new Date(T0 + 10 * MINUTE + 1)),
    ).toBe(null)
    const receipt = issueSettingsReceipt(credentials, binding, new Date(T0 + 2 * MINUTE))!
    expect(settingsReceiptMatches(credentials, binding, receipt, T0 + 2 * MINUTE)).toBe(
      false,
    )
  })

  it('returns null rather than throwing when the property ID cannot be a claim', () => {
    const odd = { ...binding, actor: { ...binding.actor, propertyId: propertyId('p-1') } }
    expect(issueSettingsReceipt(service(), odd, new Date(T0 + MINUTE))).toBe(null)
  })
})
