// Property context — domain rules tests
// Per architecture: "Pure unit, no setup, no mocks. Run in milliseconds."
// 100% coverage on rules.

import { describe, it, expect } from 'vitest'
import {
  normalizeSlug,
  validateSlug,
  validatePropertyName,
  validateTimezone,
} from './rules'
import { can } from '#/shared/domain/permissions'
import { VALID_TIMEZONES } from '#/shared/domain/timezones'

// ── normalizeSlug ──────────────────────────────────────────────────

describe('normalizeSlug', () => {
  it('lowercases and replaces spaces with hyphens', () => {
    expect(normalizeSlug('Grand Hotel')).toBe('grand-hotel')
  })

  it('strips special characters', () => {
    expect(normalizeSlug("O'Brien's Inn!")).toBe('obriens-inn')
  })

  it('replaces multiple spaces with single hyphen', () => {
    expect(normalizeSlug('My   Cool   Place')).toBe('my-cool-place')
  })

  it('collapses multiple hyphens', () => {
    expect(normalizeSlug('a---b')).toBe('a-b')
  })

  it('strips leading and trailing hyphens', () => {
    expect(normalizeSlug('-hello-world-')).toBe('hello-world')
  })

  it('caps at 64 characters', () => {
    expect(normalizeSlug('a'.repeat(100)).length).toBe(64)
  })

  it('handles empty string', () => {
    expect(normalizeSlug('')).toBe('')
  })
})

// ── validateSlug ───────────────────────────────────────────────────

describe('validateSlug', () => {
  it('accepts valid slugs', () => {
    expect(validateSlug('grand-hotel').isOk()).toBe(true)
    expect(validateSlug('main-lobby').isOk()).toBe(true)
    expect(validateSlug('abc123').isOk()).toBe(true)
  })

  it('rejects single character slugs', () => {
    const result = validateSlug('a')
    expect(result.isErr()).toBe(true)
    if (result.isErr()) expect(result.error.code).toBe('invalid_slug')
  })

  it('rejects slugs starting with hyphen', () => {
    const result = validateSlug('-invalid')
    expect(result.isErr()).toBe(true)
  })

  it('rejects slugs ending with hyphen', () => {
    const result = validateSlug('invalid-')
    expect(result.isErr()).toBe(true)
  })

  it('rejects slugs with uppercase', () => {
    const result = validateSlug('Invalid')
    expect(result.isErr()).toBe(true)
    if (result.isErr()) expect(result.error.code).toBe('invalid_slug')
  })

  it('rejects slugs with spaces', () => {
    const result = validateSlug('hello world')
    expect(result.isErr()).toBe(true)
  })

  it('rejects empty string', () => {
    const result = validateSlug('')
    expect(result.isErr()).toBe(true)
  })
})

// ── validatePropertyName ───────────────────────────────────────────

describe('validatePropertyName', () => {
  it('accepts valid names', () => {
    const result = validatePropertyName('Grand Hotel')
    expect(result.isOk()).toBe(true)
    if (result.isOk()) expect(result.value).toBe('Grand Hotel')
  })

  it('trims whitespace', () => {
    const result = validatePropertyName('  Hotel  ')
    expect(result.isOk()).toBe(true)
    if (result.isOk()) expect(result.value).toBe('Hotel')
  })

  it('rejects empty name', () => {
    const result = validatePropertyName('')
    expect(result.isErr()).toBe(true)
    if (result.isErr()) expect(result.error.code).toBe('invalid_name')
  })

  it('rejects whitespace-only name', () => {
    const result = validatePropertyName('   ')
    expect(result.isErr()).toBe(true)
  })

  it('rejects name over 100 characters', () => {
    const result = validatePropertyName('a'.repeat(101))
    expect(result.isErr()).toBe(true)
    if (result.isErr()) expect(result.error.code).toBe('invalid_name')
  })

  it('accepts name at exactly 100 characters', () => {
    const result = validatePropertyName('a'.repeat(100))
    expect(result.isOk()).toBe(true)
  })
})

// ── validateTimezone ───────────────────────────────────────────────

describe('validateTimezone', () => {
  it('accepts runtime-supported IANA timezones and UTC', () => {
    expect(validateTimezone('America/New_York').isOk()).toBe(true)
    expect(validateTimezone('Europe/London').isOk()).toBe(true)
    expect(validateTimezone('Europe/Sofia').isOk()).toBe(true)
    expect(validateTimezone('Asia/Tokyo').isOk()).toBe(true)
    expect(validateTimezone('UTC').isOk()).toBe(true)
  })

  it('answers with the modern name of a zone given under its old one', () => {
    expect(validateTimezone('Asia/Calcutta')._unsafeUnwrap()).toBe('Asia/Kolkata')
    expect(validateTimezone('Asia/Kolkata')._unsafeUnwrap()).toBe('Asia/Kolkata')
  })

  it('rejects unknown timezones', () => {
    const result = validateTimezone('Invalid/Zone')
    expect(result.isErr()).toBe(true)
    if (result.isErr()) expect(result.error.code).toBe('invalid_timezone')
  })

  it('rejects empty string', () => {
    const result = validateTimezone('')
    expect(result.isErr()).toBe(true)
  })

  it('validates all entries in VALID_TIMEZONES are accepted', () => {
    for (const tz of VALID_TIMEZONES) {
      expect(validateTimezone(tz).isOk()).toBe(true)
    }
  })
})

// ── Authorization rules (centralized permission system) ────────────
// These tests verify the permission table entries for property actions.
// The can() function lives in shared/domain/permissions.ts.

describe('property.create permission', () => {
  it('allows PropertyManager and AccountAdmin', () => {
    expect(can('AccountAdmin', 'property.create')).toBe(true)
    expect(can('PropertyManager', 'property.create')).toBe(true)
  })

  it('rejects Member', () => {
    expect(can('Member', 'property.create')).toBe(false)
  })
})

describe('property.update permission', () => {
  it('allows PropertyManager and AccountAdmin', () => {
    expect(can('AccountAdmin', 'property.update')).toBe(true)
    expect(can('PropertyManager', 'property.update')).toBe(true)
  })

  it('rejects Member', () => {
    expect(can('Member', 'property.update')).toBe(false)
  })
})

describe('property.delete permission', () => {
  it('allows only AccountAdmin', () => {
    expect(can('AccountAdmin', 'property.delete')).toBe(true)
    expect(can('PropertyManager', 'property.delete')).toBe(false)
    expect(can('Member', 'property.delete')).toBe(false)
  })
})

describe('recoverable Property lifecycle permissions', () => {
  it.each(['property.archive', 'property.restore', 'property.disconnect'] as const)(
    'allows only AccountAdmin for %s',
    (permission) => {
      expect(can('AccountAdmin', permission)).toBe(true)
      expect(can('PropertyManager', permission)).toBe(false)
      expect(can('Member', permission)).toBe(false)
    },
  )
})
