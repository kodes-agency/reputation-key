import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { describe, expect, it } from 'vitest'
import { replyPayloadSafe } from './reply-input-redaction'

// The final outbound check: the serialized provider payload carries none of the
// caller's known identities, however it was escaped, while controlled schema text
// and reviewed synthetic examples pass. Every value here is invented.

const IDENTITIES = [
  'Jordan Blake',
  'María Ortega',
  'Иван Петров',
  'Harbor Light Inn',
  'frontdesk@harborlight.example',
  '+1 (415) 555-0137',
  GOOGLE_LOCATION_PRIMARY_RESOURCE,
] as const

const SCHEMA_AND_EXAMPLES = JSON.stringify({
  instructions:
    'Return JSON with languageCode, replyText and mainPoint. Write one reply in the guest language.',
  schema: { replyText: { type: 'string', minLength: 24 }, mainPoint: { type: 'array' } },
  examples: [
    {
      replyText:
        'Thank you, Elena, for your kind words. The light in the lobby is lovely.',
    },
    { replyText: 'Gracias por su visita. Nos alegra que disfrutara de la terraza.' },
    { replyText: 'Благодарим ви за отзива. Радваме се, че сте харесали стаята.' },
  ],
})

describe('replyPayloadSafe', () => {
  it('accepts controlled schema text and synthetic examples', () => {
    expect(replyPayloadSafe(SCHEMA_AND_EXAMPLES, IDENTITIES)).toBe(true)
  })

  it('does not claim to detect every unlisted person in an arbitrary payload', () => {
    expect(replyPayloadSafe('{"t":"Jordan Blake"}', [])).toBe(true)
  })
  it('keeps unlisted source identifiers out even without a directory', () => {
    expect(
      replyPayloadSafe(
        JSON.stringify({
          data: JSON.stringify({ ref: GOOGLE_LOCATION_PRIMARY_RESOURCE }),
        }),
        [],
      ),
    ).toBe(false)
  })

  it.each([
    ['a plain name', JSON.stringify({ t: 'Signed, Jordan Blake' })],
    ['one part of a name', JSON.stringify({ t: 'Blake was kind' })],
    ['a JSON-escaped accented name', '{"t":"Gracias, Mar\\u00eda"}'],
    ['a name in a JSON key', JSON.stringify({ Jordan: 1 })],
    [
      'a name inside double-encoded JSON',
      JSON.stringify({ inner: JSON.stringify({ t: 'Jordan' }) }),
    ],
    ['an escaped Cyrillic name', '{"t":"\\u0418\\u0432\\u0430\\u043d"}'],
    ['a Cyrillic name in Latin letters', JSON.stringify({ t: 'Thanks, Ivan!' })],
    ['an email in capitals', JSON.stringify({ t: 'FRONTDESK@HARBORLIGHT.EXAMPLE' })],
    ['a phone number with other separators', JSON.stringify({ t: 'call 415.555.0137' })],
    [
      'a raw identifier inside an address',
      JSON.stringify({
        t: `https://x.example/${GOOGLE_LOCATION_PRIMARY_RESOURCE}/reviews`,
      }),
    ],
    ['a business name', JSON.stringify({ t: 'Welcome to the harbor light inn' })],
    ['a leak in text that is not JSON', 'reply: Jordan was here'],
  ])('refuses %s', (_label, serialized) => {
    expect(replyPayloadSafe(serialized, IDENTITIES)).toBe(false)
  })

  it('accepts text that is not JSON when it carries no identity', () => {
    expect(replyPayloadSafe('plain text with the pool and the light', IDENTITIES)).toBe(
      true,
    )
  })

  it('refuses when it cannot check', () => {
    expect(replyPayloadSafe(42 as unknown as string, IDENTITIES)).toBe(false)
    expect(replyPayloadSafe('{}', 'Jordan' as unknown as readonly string[])).toBe(false)
    expect(replyPayloadSafe('{}', ['\ud800'])).toBe(false)
  })
})
