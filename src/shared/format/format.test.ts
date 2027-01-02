// One module formats every date and number the interface prints. The cases
// pin what makes it safe to share: a fixed locale (so the server and the browser
// print the same text), a named zone (UTC unless a caller says otherwise), and a
// real answer, never a throw, for an instant that is not one.
import { describe, expect, it } from 'vitest'
import {
  formatClock,
  formatDate,
  formatDayMonthYear,
  formatDayKey,
  formatLocalDate,
  formatLongDate,
  formatMonthDay,
  formatMonthName,
  formatMonthYear,
  formatNumber,
  formatShortDate,
  formatShortMonthYear,
  formatSignedPercent,
  formatTime,
  formatTimestamp,
  formatZonedTimestamp,
  plural,
  toInstant,
} from './format'

const NOON_UTC = new Date('2026-09-12T12:30:00.000Z')

describe('toInstant', () => {
  it('accepts a Date, an ISO string and epoch milliseconds', () => {
    expect(toInstant(NOON_UTC)?.getTime()).toBe(NOON_UTC.getTime())
    expect(toInstant('2026-09-12T12:30:00.000Z')?.getTime()).toBe(NOON_UTC.getTime())
    expect(toInstant(NOON_UTC.getTime())?.getTime()).toBe(NOON_UTC.getTime())
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an unparsable string', 'not a date'],
    ['an Invalid Date', new Date(Number.NaN)],
    ['NaN', Number.NaN],
  ])('is null for %s', (_label, value) => {
    expect(toInstant(value)).toBeNull()
  })
})

describe('formatDate', () => {
  it('prints month-first, in UTC, for the same instant on every machine', () => {
    expect(formatDate(NOON_UTC)).toBe('Sep 12, 2026')
    expect(formatDate('2026-09-30T23:30:00.000Z')).toBe('Sep 30, 2026')
  })

  it('reads the calendar day in the zone it is given', () => {
    const lateEvening = new Date('2026-09-12T23:30:00.000Z')

    expect(formatDate(lateEvening)).toBe('Sep 12, 2026')
    expect(formatDate(lateEvening, 'Pacific/Auckland')).toBe('Sep 13, 2026')
  })

  it('is null for something that is not an instant', () => {
    expect(formatDate(new Date(Number.NaN))).toBeNull()
    expect(formatDate(null)).toBeNull()
    expect(formatDate('')).toBeNull()
  })
})

describe('the other date shapes', () => {
  it('prints a month and day', () => {
    expect(formatMonthDay(NOON_UTC)).toBe('Sep 12')
  })

  it('prints a month by name', () => {
    expect(formatMonthName(NOON_UTC)).toBe('September')
  })

  it('prints a whole month', () => {
    expect(formatMonthYear(NOON_UTC)).toBe('September 2026')
  })

  it('prints a whole month short, in the zone it is given', () => {
    expect(formatShortMonthYear(NOON_UTC)).toBe('Sep 2026')
    // 22:30 UTC on 31 Dec is already January in Sofia.
    expect(formatShortMonthYear('2026-12-31T22:30:00.000Z', 'Europe/Sofia')).toBe(
      'Jan 2027',
    )
  })

  it('prints a long date', () => {
    expect(formatLongDate(NOON_UTC)).toBe('September 12, 2026')
  })

  it('prints a clock time', () => {
    expect(formatTime(NOON_UTC)).toBe('12:30 PM')
    expect(formatTime(NOON_UTC, 'America/New_York')).toBe('8:30 AM')
  })

  it('prints a clock time down to the second for a live status line', () => {
    expect(formatClock(new Date('2026-09-12T12:30:05.000Z'))).toBe('12:30:05 PM')
  })

  it('joins the date and the time with a comma on every engine', () => {
    // WebKit's own glue would read "Sep 12, 2026 at 12:30 PM".
    expect(formatTimestamp(NOON_UTC)).toBe('Sep 12, 2026, 12:30 PM')
    expect(formatTimestamp(NOON_UTC, 'Europe/Sofia')).toBe('Sep 12, 2026, 3:30 PM')
  })

  it.each([
    formatMonthDay,
    formatMonthName,
    formatMonthName,
    formatMonthYear,
    formatShortMonthYear,
    formatLongDate,
    formatTime,
    formatClock,
    formatTimestamp,
  ])('answers null rather than throwing for an Invalid Date', (format) => {
    expect(format(new Date(Number.NaN))).toBeNull()
  })
})

describe('formatLocalDate', () => {
  it('prints a stored calendar day as that day, whatever zone the reader is in', () => {
    expect(formatLocalDate('2026-09-12')).toBe('Sep 12, 2026')
  })

  it('can leave the year out for a day inside the period the page is about', () => {
    expect(formatLocalDate('2026-09-12', { year: false })).toBe('Sep 12')
  })

  it.each(['', 'yesterday', '2026-13-45'])('is null for %j', (value) => {
    expect(formatLocalDate(value)).toBeNull()
  })
})

describe('formatShortDate', () => {
  const SOFIA = 'Europe/Sofia'

  it('leaves the year out for a day in the year the reader is in', () => {
    const day = new Date('2026-10-11T09:00:00.000Z')

    expect(formatShortDate(day, SOFIA, new Date('2026-10-20T09:00:00.000Z'))).toBe(
      'Oct 11',
    )
  })

  it('prints the year of a day in another year', () => {
    const day = new Date('2025-12-20T09:00:00.000Z')

    expect(formatShortDate(day, SOFIA, new Date('2026-01-05T09:00:00.000Z'))).toBe(
      'Dec 20, 2025',
    )
  })

  it('reads the day and both years in the zone it is given', () => {
    // 22:30 UTC on 31 Dec is already 1 Jan 2027 in Sofia.
    const day = new Date('2026-12-31T22:30:00.000Z')
    const now = new Date('2027-01-05T09:00:00.000Z')

    expect(formatShortDate(day, SOFIA, now)).toBe('Jan 1')
    expect(formatShortDate(day, 'UTC', now)).toBe('Dec 31, 2026')
  })

  it('is null for something that is not an instant', () => {
    expect(formatShortDate(new Date(Number.NaN), SOFIA, new Date())).toBeNull()
  })
})

describe('formatDayKey', () => {
  it('names the calendar day an instant falls on in a zone, as a sortable key', () => {
    const lateEvening = new Date('2026-09-12T23:30:00.000Z')

    expect(formatDayKey(lateEvening)).toBe('2026-09-12')
    expect(formatDayKey(lateEvening, 'Europe/Sofia')).toBe('2026-09-13')
  })

  it('is null for something that is not an instant', () => {
    expect(formatDayKey(new Date(Number.NaN))).toBeNull()
  })
})

describe("the viewer's own zone", () => {
  it('is only used when a caller asks for it by name', () => {
    const viewer = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(NOON_UTC)

    expect(formatTime(NOON_UTC, 'viewer')).toBe(viewer)
  })
})

// A clock time is only exact with its zone beside it: "10:31 PM" in a hover
// title read three hours early to a manager in Sofia.
describe('formatZonedTimestamp', () => {
  const LATE = '2026-09-12T22:31:00.000Z'

  it('prints the instant on the clock of the zone it is given, and names that zone', () => {
    expect(formatZonedTimestamp(LATE, 'UTC')).toBe('Sep 12, 2026, 10:31 PM UTC')
    expect(formatZonedTimestamp(LATE, 'Europe/Sofia')).toBe('Sep 13, 2026, 1:31 AM GMT+3')
    expect(formatZonedTimestamp(LATE, 'America/Los_Angeles')).toBe(
      'Sep 12, 2026, 3:31 PM PDT',
    )
  })

  it('names the zone the reader is in when asked for their clock', () => {
    const zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
      .formatToParts(new Date(LATE))
      .find((part) => part.type === 'timeZoneName')?.value

    expect(formatZonedTimestamp(LATE, 'viewer')).toBe(
      `${formatTimestamp(LATE, 'viewer')} ${zone}`,
    )
  })

  it('is null for something that is not an instant', () => {
    expect(formatZonedTimestamp(null, 'UTC')).toBeNull()
    expect(formatZonedTimestamp('not a date', 'UTC')).toBeNull()
  })
})

describe('formatNumber', () => {
  it('groups thousands the same way for every viewer', () => {
    expect(formatNumber(1234567)).toBe('1,234,567')
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(-4200)).toBe('-4,200')
  })

  it('rounds to the digits it is given and drops trailing zeros', () => {
    expect(formatNumber(12.345, { maximumFractionDigits: 1 })).toBe('12.3')
    expect(formatNumber(12, { maximumFractionDigits: 1 })).toBe('12')
  })

  it('keeps a fixed number of digits when asked for a minimum', () => {
    expect(formatNumber(3, { minimumFractionDigits: 2 })).toBe('3.00')
  })

  it('prints money in dollars', () => {
    expect(formatNumber(1234.5, { style: 'currency', currency: 'USD' })).toBe('$1,234.50')
  })
})

describe('dated AI update announcements', () => {
  it('uses day, short month and year in UTC with a safe missing-date result', () => {
    expect(formatDayMonthYear('2026-10-31T23:30:00Z')).toBe('31 Oct 2026')
    expect(formatDayMonthYear('2026-10-31T23:30:00Z', 'Europe/Sofia')).toBe('1 Nov 2026')
    expect(formatDayMonthYear(null)).toBeNull()
    expect(formatDayMonthYear('invalid')).toBeNull()
  })

  it('prints the UTC calendar day with a three-letter month, whatever zone the viewer is in', () => {
    expect(formatDayMonthYear(new Date('2026-09-29T09:00:00Z'))).toBe('29 Sep 2026')
    expect(formatDayMonthYear(new Date('2026-01-05T00:00:00Z'))).toBe('5 Jan 2026')
    expect(formatDayMonthYear(new Date('2026-10-06T23:59:59Z'))).toBe('6 Oct 2026')
    expect(formatDayMonthYear(new Date('2026-10-07T00:00:00Z'))).toBe('7 Oct 2026')
  })
})

describe('plural', () => {
  it('names one with the singular and every other count with the plural', () => {
    expect(plural(1, 'review', 'reviews')).toBe('1 review')
    expect(plural(0, 'review', 'reviews')).toBe('0 reviews')
    expect(plural(3, 'person', 'people')).toBe('3 people')
  })
})

describe('formatSignedPercent', () => {
  it('signs a percent and keeps one decimal under 10', () => {
    expect(formatSignedPercent(12.4)).toBe('+12%')
    expect(formatSignedPercent(-3.46)).toBe('\u22123.5%')
  })

  it('keeps the sign of a move too small to print', () => {
    expect(formatSignedPercent(0.01)).toBe('+<0.1%')
    expect(formatSignedPercent(-0.04)).toBe('\u2212<0.1%')
  })

  it('prints zero without a sign', () => {
    expect(formatSignedPercent(0)).toBe('0%')
  })
})
