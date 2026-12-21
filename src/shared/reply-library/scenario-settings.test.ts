import { describe, expect, it } from 'vitest'
import {
  scenarioRowSchema,
  voiceDetailSchema,
  scopeKey,
  scenarioOptions,
} from './scenario-settings'

const row = { scenario: 'money', language: 'es-Latn', settings: { opening: 'regret' } }
const title = {
  id: 'new-gm',
  kind: 'signer',
  revision: 1,
  label: 'Duty manager',
  forms: { 'es-Latn': { title: 'Gerente' } },
}
describe('property scenario choices', () => {
  it('requires an explicit language and keeps distinct inherited and omitted fields', () => {
    const saved = scenarioRowSchema.parse({
      ...row,
      settings: { signature: { action: 'omit' } },
    })
    expect(saved).toEqual({
      scenario: 'money',
      topic: 'base',
      language: 'es-Latn',
      settings: { signature: { action: 'omit' } },
    })
    expect(scopeKey(saved)).toBe(scopeKey(scenarioRowSchema.parse(row)))
    expect(scopeKey(saved)).not.toBe(scopeKey({ ...saved, language: 'all' }))
  })
  it.each([
    { language: undefined },
    { language: 'es-Latn-MX' },
    { topic: null },
    { scenario: 'star_3' },
    { scenario: 'stars_1_2', topic: 'parking' },
    { settings: { greeting: { action: 'omit', value: 'hi' } } },
    { settings: { contact: { action: 'use', value: 'hello@example.com' } } },
    { settings: { length: { min: 1, max: 10 } } },
    { settings: { order: 'praise_first' } },
    { settings: { variety: null } },
    { settings: { opening: 'thanks' } },
    { settings: { emojiMode: 'positive' } },
    { settings: { signature: { action: 'inherit' } } },
    { settings: { length: { min: 21, max: 20 } } },
    { scenario: 'praise', settings: { order: 'praise_first' } },
    { scenario: 'unclear', settings: { register: 'conversational' } },
    { scenario: 'serious', settings: { detail: 'specific' } },
    { scenario: 'star_5', settings: { length: { min: 2, max: 21 } } },
  ])('refuses incompatible or ambiguous fields %j', (delta) => {
    expect(scenarioRowSchema.safeParse({ ...row, ...delta }).success).toBe(false)
  })
  it('keeps the same choices before and after splitting a rating', () => {
    expect(scenarioOptions('star_1')).toEqual(scenarioOptions('stars_1_2'))
    expect(scenarioOptions('star_5')).toEqual(scenarioOptions('stars_4_5'))
  })
  it('accepts title alone and independently confirmed contact forms', () => {
    expect(voiceDetailSchema.parse(title)).toEqual(title)
    expect(
      voiceDetailSchema.parse({
        ...title,
        kind: 'contact',
        forms: { all: ' +44 (0)20 1234 5678 ', 'bg-Cyrl': 'team@example.com' },
      }).forms.all,
    ).toBe('+44 (0)20 1234 5678')
  })
  it.each([
    {},
    { all: {} },
    { all: { name: 'Maya\nThanks' } },
    { all: { title: '{contact}' } },
    { all: { team: '😃' } },
    { all: { name: 'https://example.com' } },
    { 'es-Latn-MX': { name: 'Juan' } },
    { all: 'manager@example.com' },
    { all: { title: '  ' } },
  ])('rejects unusable signer forms %j', (forms) => {
    expect(voiceDetailSchema.safeParse({ ...title, forms }).success).toBe(false)
  })
  it.each([
    '{contact}',
    'https://example.com',
    '555',
    'hello@example.com\nCall us',
    '   ',
    '+123-45abcde',
    '4412345678 or 1122334455',
  ])('checks the complete contact %s', (value) => {
    expect(
      voiceDetailSchema.safeParse({ ...title, kind: 'contact', forms: { all: value } })
        .success,
    ).toBe(false)
  })
})
