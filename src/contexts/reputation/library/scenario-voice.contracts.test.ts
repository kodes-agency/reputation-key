import { describe, it, expect } from 'vitest'
import {
  SETTINGS_CONFIRMATION_MAX_LENGTH,
  scenarioCommandSchema,
} from './scenario-voice.contracts'
const propertyId = 'b731a10c-063b-4305-9743-0812a4e70e18'
const detail = {
  action: 'create',
  kind: 'signer',
  localId: 'new-sign',
  label: 'Manager',
  forms: { all: { title: 'Manager' } },
  confirmed: true,
}
const row = {
  scenario: 'money',
  language: 'all',
  set: { signature: { action: 'use', value: 'new-sign' } },
  reset: [],
}
const changes = { rows: [row], details: [detail] }
const preview = {
  kind: 'preview',
  scope: 'property',
  propertyId,
  expectedAccountVersion: 0,
  expectedPropertyVersion: 0,
  changes,
}
describe('manual property voice preview', () => {
  it('permits a new reference inside its own patch and canonicalises omitted base', () => {
    expect(scenarioCommandSchema.parse(preview).changes.rows[0]?.topic).toBe('base')
  })
  it.each([
    { scope: 'account' },
    { actorId: 'staff' },
    { kind: 'apply' },
    { confirmation: 'old' },
    { evidenceCount: 10 },
    { expectedAccountVersion: undefined },
    { planned: { propertyName: 'Harbour House', languageTag: 'es-Latn-MX' } },
    { changes: { rows: [], details: [] } },
    { changes: { ...changes, rows: [row, { ...row, topic: 'base' }] } },
    { changes: { ...changes, details: [detail, detail] } },
    { changes: { ...changes, details: [{ ...detail, confirmed: false }] } },
    { changes: { ...changes, rows: [{ ...row, reset: ['signature'] }] } },
    { changes: { ...changes, rows: [{ ...row, reset: ['order', 'order'] }] } },
    { changes: { ...changes, details: [] } },
    { changes: { ...changes, rows: [{ ...row, language: 'unknown' }] } },
    {
      changes: {
        ...changes,
        rows: [{ ...row, set: { ...row.set, order: 'praise_first' } }],
      },
    },
    {
      changes: {
        ...changes,
        details: [{ ...detail, kind: 'contact', forms: { all: 'team@example.com' } }],
      },
    },
  ])('rejects ambiguous or unconfirmed input %j', (delta) => {
    expect(scenarioCommandSchema.safeParse({ ...preview, ...delta }).success).toBe(false)
  })
})
describe('the apply confirmation', () => {
  const sealed = `rv1.settings-v1.v1.s1.${'A'.repeat(16)}.${'B'.repeat(200)}.${'C'.repeat(22)}`
  const apply = (confirmation: unknown) => ({ ...preview, kind: 'apply', confirmation })
  it('accepts the pre-release v1 receipt and a sealed settings-v1 credential', () => {
    expect(
      scenarioCommandSchema.safeParse(apply(`v1.${'1'.repeat(13)}.${'a'.repeat(64)}`))
        .success,
    ).toBe(true)
    expect(scenarioCommandSchema.safeParse(apply(sealed)).success).toBe(true)
  })
  it.each([
    ['another purpose', sealed.replace('settings-v1', 'local-preview-v1')],
    ['another envelope version', sealed.replace('rv1.', 'rv2.')],
    ['a padded field', `${sealed}==`],
    [
      'an oversized credential',
      `rv1.settings-v1.v1.s1.${'A'.repeat(16)}.${'B'.repeat(SETTINGS_CONFIRMATION_MAX_LENGTH)}.${'C'.repeat(22)}`,
    ],
  ])('rejects %s', (_label, confirmation) => {
    expect(scenarioCommandSchema.safeParse(apply(confirmation)).success).toBe(false)
  })
})
