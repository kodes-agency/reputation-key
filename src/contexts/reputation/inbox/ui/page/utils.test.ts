import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatCompactAge, formatRelativeTime } from './utils'

describe('formatRelativeTime', () => {
  /**
   * Fixed clock: the repo forbids tests that read the wall clock.
   *
   * Local noon, built from local calendar parts, NOT a `Z` instant. Past a week
   * `formatRelativeTime` prints the viewer's LOCAL calendar day, so an instant
   * fixed in UTC names a different day wherever the zone's offset reaches the
   * twelve hours between UTC noon and midnight: `2026-08-21T12:00Z` is already
   * Aug 22 in Pacific/Auckland (UTC+12) and Pacific/Kiritimati (UTC+14), which
   * failed this suite on an unchanged codebase. A date assembled from local
   * parts is the same calendar day in every zone, and the seven days subtracted
   * below can move it by at most the one DST hour — never across midnight.
   */
  const NOW = new Date(2026, 7, 28, 12)
  const ago = (ms: number) => new Date(NOW.getTime() - ms)
  const MINUTE = 60_000
  const HOUR = 60 * MINUTE
  const DAY = 24 * HOUR

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads anything under a minute as just now', () => {
    expect(formatRelativeTime(NOW)).toBe('just now')
    expect(formatRelativeTime(ago(59_999))).toBe('just now')
  })

  it('reads a timestamp from a clock running ahead as just now, not a negative age', () => {
    expect(formatRelativeTime(ago(-5 * MINUTE))).toBe('just now')
  })

  it('counts whole minutes below the hour', () => {
    expect(formatRelativeTime(ago(MINUTE))).toBe('1m ago')
    expect(formatRelativeTime(ago(59 * MINUTE + 59_999))).toBe('59m ago')
  })

  it('counts whole hours below the day', () => {
    expect(formatRelativeTime(ago(HOUR))).toBe('1h ago')
    expect(formatRelativeTime(ago(DAY - 1))).toBe('23h ago')
  })

  it('counts whole days below the week', () => {
    expect(formatRelativeTime(ago(DAY))).toBe('1d ago')
    expect(formatRelativeTime(ago(7 * DAY - 1))).toBe('6d ago')
  })

  it('switches to an absolute date from the seventh day on', () => {
    expect(formatRelativeTime(ago(7 * DAY))).toBe('Aug 21, 2026')
    expect(formatRelativeTime(new Date(2025, 11, 31, 12))).toBe('Dec 31, 2025')
  })

  it('accepts the string a Date becomes after server-function serialization', () => {
    expect(formatRelativeTime(ago(3 * HOUR).toISOString())).toBe('3h ago')
    // The wire string of a LOCAL noon, for the reason `NOW` gives: a literal
    // `…T12:00:00.000Z` is Aug 2 east of UTC+12.
    expect(formatRelativeTime(new Date(2026, 7, 1, 12).toISOString())).toBe('Aug 1, 2026')
  })
})

describe('formatCompactAge', () => {
  /**
   * Local noon, built from local calendar parts, for the reason `NOW` above
   * gives: past a week the row prints the reader's own day, and an instant fixed
   * in UTC names another day far enough east or west.
   */
  const NOW = new Date(2026, 8, 14, 12)
  const HOUR = 3_600_000

  it('uses the compact row clock', () => {
    expect(formatCompactAge(NOW, NOW)).toBe('now')
    expect(formatCompactAge(new Date(NOW.getTime() - 2 * HOUR), NOW)).toBe('2h')
    expect(formatCompactAge(new Date(2026, 8, 11, 12), NOW)).toBe('3d')
    expect(formatCompactAge(new Date(2026, 8, 1, 12), NOW)).toBe('Sep 1')
  })

  it('keeps the day across New Year while no other year has it in reach', () => {
    const newYear = new Date(2027, 0, 1, 12)

    expect(formatCompactAge(new Date(2026, 11, 23, 12), newYear)).toBe('Dec 23')
    expect(formatCompactAge(new Date(2026, 1, 1, 12), newYear)).toBe('Feb 1')
  })

  it('drops the day for the month and year from the same day a year ago on', () => {
    expect(formatCompactAge(new Date(2025, 8, 15, 0), NOW)).toBe('Sep 15')
    // Later in the day than now, and still a year ago: "Sep 14" would read as today.
    expect(formatCompactAge(new Date(2025, 8, 14, 23), NOW)).toBe('Sep 2025')
    expect(formatCompactAge(new Date(2025, 7, 14, 12), NOW)).toBe('Aug 2025')
    expect(formatCompactAge(new Date(2025, 10, 20, 12), new Date(2026, 11, 20, 12))).toBe(
      'Nov 2025',
    )
  })

  it('accepts the string a Date becomes after server-function serialization', () => {
    expect(formatCompactAge(new Date(2026, 8, 1, 12).toISOString(), NOW)).toBe('Sep 1')
  })

  // The list formats every row through this clock, so a row older than a week
  // must not pay for a new `Intl.DateTimeFormat`, with its day or with its year.
  it('builds no formatter per call', () => {
    const inReach = new Date(2026, 8, 1, 12)
    const longAgo = new Date(2025, 7, 1, 12)
    formatCompactAge(inReach, NOW)
    formatCompactAge(longAgo, NOW)
    const construct = vi.spyOn(Intl, 'DateTimeFormat')
    try {
      expect(formatCompactAge(inReach, NOW)).toBe('Sep 1')
      expect(formatCompactAge(longAgo, NOW)).toBe('Aug 2025')
      expect(construct).not.toHaveBeenCalled()
    } finally {
      construct.mockRestore()
    }
  })
})
