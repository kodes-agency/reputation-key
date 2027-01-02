import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isRegionTimezone,
  isValidIanaTimezone,
  modernTimezone,
  VALID_TIMEZONES,
} from './timezones'

// The names Node and Chrome list and a Debian PostgreSQL does not know, each
// with the name both of them know.
const OLD_AND_MODERN = [
  ['Africa/Asmera', 'Africa/Asmara'],
  ['America/Buenos_Aires', 'America/Argentina/Buenos_Aires'],
  ['America/Catamarca', 'America/Argentina/Catamarca'],
  ['America/Cordoba', 'America/Argentina/Cordoba'],
  ['America/Godthab', 'America/Nuuk'],
  ['America/Indianapolis', 'America/Indiana/Indianapolis'],
  ['America/Jujuy', 'America/Argentina/Jujuy'],
  ['America/Louisville', 'America/Kentucky/Louisville'],
  ['America/Mendoza', 'America/Argentina/Mendoza'],
  ['Asia/Calcutta', 'Asia/Kolkata'],
  ['Asia/Katmandu', 'Asia/Kathmandu'],
  ['Asia/Rangoon', 'Asia/Yangon'],
  ['Asia/Saigon', 'Asia/Ho_Chi_Minh'],
  ['Atlantic/Faeroe', 'Atlantic/Faroe'],
  ['Europe/Kiev', 'Europe/Kyiv'],
  ['Pacific/Enderbury', 'Pacific/Kanton'],
  ['Pacific/Ponape', 'Pacific/Pohnpei'],
  ['Pacific/Truk', 'Pacific/Chuuk'],
] as const

/** What a clock in the zone reads, across daylight saving and old rule changes. */
const clockReadings = (timezone: string) =>
  ['1999-01-15', '2005-07-15', '2015-07-15', '2026-01-15', '2026-07-15'].map((day) =>
    new Date(`${day}T12:00:00Z`).toLocaleString('en-US', { timeZone: timezone }),
  )

describe('a zone with an old and a modern name', () => {
  it.each(OLD_AND_MODERN)('reads %s as %s, the same clock', (old, modern) => {
    expect(modernTimezone(old)).toBe(modern)
    expect(modernTimezone(modern)).toBe(modern)
    expect(clockReadings(old)).toEqual(clockReadings(modern))
  })

  it.each(OLD_AND_MODERN)(
    'accepts both %s and %s and offers the second',
    (old, modern) => {
      expect([old, modern].map(isValidIanaTimezone)).toEqual([true, true])
      expect([old, modern].map(isRegionTimezone)).toEqual([true, true])
      expect(VALID_TIMEZONES).toContain(modern)
      expect(VALID_TIMEZONES).not.toContain(old)
    },
  )

  it.each([
    'Europe/Sofia',
    'UTC',
    'America/Coral_Harbour',
    'Not/AZone',
    '',
    'constructor',
  ])('leaves every other name as it is: %j', (name) => {
    expect(modernTimezone(name)).toBe(name)
  })
})

/** The catalogue module as a runtime that lists these zones would load it. */
async function catalogueListing(zones: readonly string[]) {
  vi.spyOn(Intl, 'supportedValuesOf').mockReturnValue([...zones])
  vi.resetModules()
  return import('./timezones')
}

describe('timezone catalogue', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Safari's runtime lists every Etc/GMT±N fixed offset; Node and Chrome list
  // none. An offset has no daylight saving, and the server never accepts one.
  it('never offers a fixed-offset zone, whatever the runtime lists', async () => {
    const { VALID_TIMEZONES, isValidIanaTimezone } = await catalogueListing([
      'Etc/GMT-3',
      'Etc/GMT+5',
      'Europe/Kyiv',
      'Europe/Sofia',
    ])

    expect(VALID_TIMEZONES).toEqual(['Europe/Kyiv', 'Europe/Sofia', 'UTC'])
    expect(isValidIanaTimezone('Etc/GMT-3')).toBe(false)
  })

  it('lists a zone once, in order, when the runtime lists both of its names', async () => {
    const catalogue = await catalogueListing([
      'America/Buenos_Aires',
      'Asia/Calcutta',
      'Asia/Kolkata',
      'America/Chicago',
    ])

    expect(catalogue.VALID_TIMEZONES).toEqual([
      'America/Argentina/Buenos_Aires',
      'America/Chicago',
      'Asia/Kolkata',
      'UTC',
    ])
  })

  it('accepts a region zone the runtime spells differently from its own list', async () => {
    const { isRegionTimezone } = await catalogueListing(['Asia/Kolkata', 'Europe/Kyiv'])

    expect(isRegionTimezone('Asia/Calcutta')).toBe(true)
    expect(isRegionTimezone('Europe/Kiev')).toBe(true)
    expect(isRegionTimezone('UTC')).toBe(true)
  })

  it.each([
    'Etc/GMT-3',
    '+03:00',
    'EST',
    'US/Eastern',
    'Europe/sofia',
    'Europe/Atlantis',
  ])('refuses a name that is not a region zone: %s', async (timezone) => {
    const { isRegionTimezone } = await catalogueListing(['Europe/Sofia'])

    expect(isRegionTimezone(timezone)).toBe(false)
  })
})
