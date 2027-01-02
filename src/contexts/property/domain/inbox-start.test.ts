import { describe, expect, it } from 'vitest'
import { inboxStartFor } from './inbox-start'
import type { InboxHistoryChoice } from '../profile/inbox-history.contracts'

const startFor = (history: InboxHistoryChoice, addedAt: string, timezone: string) =>
  inboxStartFor(history, new Date(addedAt), timezone)?.toISOString() ?? null

describe('inboxStartFor', () => {
  it.each([
    ['30_days', '2026-07-13T04:00:00.000Z'],
    ['3_months', '2026-05-14T04:00:00.000Z'],
    ['12_months', '2025-08-12T04:00:00.000Z'],
    ['all', null],
  ] as const)('starts the Inbox for %s at local midnight', (history, expected) => {
    expect(startFor(history, '2026-08-12T12:00:00.000Z', 'America/New_York')).toBe(
      expected,
    )
  })

  it('keeps local midnight across a change of the clock', () => {
    expect(startFor('30_days', '2026-03-20T12:00:00.000Z', 'America/New_York')).toBe(
      '2026-02-18T05:00:00.000Z',
    )
  })

  it('counts from the day at the Property, which may already be the next one', () => {
    expect(startFor('30_days', '2027-01-10T22:30:00.000Z', 'Europe/Sofia')).toBe(
      '2026-12-11T22:00:00.000Z',
    )
  })
})
