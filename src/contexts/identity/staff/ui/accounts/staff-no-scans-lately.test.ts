import { describe, expect, it } from 'vitest'
import {
  staffQuietWords,
  staffDaysSince,
  staffLastScanInSentence,
} from './staff-no-scans-lately'
const now = new Date('2026-11-03T00:30:00Z')
const base = {
  access: 'active',
  joinedAt: '2026-10-20T22:00:00Z',
  lastScanAt: null,
  now,
  timeZone: 'Europe/Sofia',
}
describe('A person who has gone quiet', () => {
  it('uses Property days, not fourteen elapsed 24-hour periods across DST', () => {
    expect(staffQuietWords(base)).toBeNull()
    expect(staffQuietWords({ ...base, joinedAt: '2026-10-19T22:00:00Z' })).toBe(
      'No scans yet',
    )
    expect(staffDaysSince('2026-10-19T22:00:00Z', now, 'Europe/Sofia')).toBe(14)
  })
  it('does not mark someone who has not joined or whose join date is unknown', () => {
    expect(
      staffQuietWords({ ...base, access: 'invited', joinedAt: '2026-09-01' }),
    ).toBeNull()
    expect(staffQuietWords({ ...base, joinedAt: null })).toBeNull()
  })
  it('marks an old joined person with no scan, or one exactly fourteen Property days ago', () => {
    const old = { ...base, joinedAt: '2026-09-01' }
    const after = (lastScanAt: Date | string) => staffQuietWords({ ...old, lastScanAt })
    expect(staffQuietWords(old)).toBe('No scans yet')
    expect(after('2026-10-19T22:00:00Z')).toBe('No scans for 14 days')
    expect(after('2026-10-20T22:00:00Z')).toBeNull()
    expect(after(now)).toBeNull()
  })
})

it('starts a day word small after a label and leaves a date as it is', () => {
  expect(
    ['Today', 'Yesterday', '3 days ago', 'Jan 2'].map(staffLastScanInSentence),
  ).toEqual(['today', 'yesterday', '3 days ago', 'Jan 2'])
})
