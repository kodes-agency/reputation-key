// The moment the Inbox of a Property starts: local midnight, so the line falls
// between two days as people at the Property count them.

import { localMidnight } from '#/shared/domain/local-days'
import { propertyWallClockAt } from '#/shared/domain/property-calendar'
import type { InboxHistoryChoice } from '../profile/inbox-history.contracts'

const DAYS_BACK = {
  '30_days': 30,
  '3_months': 90,
  '12_months': 365,
} as const satisfies Record<Exclude<InboxHistoryChoice, 'all'>, number>

/** Null means no line: every review counts. */
export function inboxStartFor(
  history: InboxHistoryChoice,
  addedAt: Date,
  timezone: string,
): Date | null {
  if (history === 'all') return null
  const { year, month, day } = propertyWallClockAt(addedAt, timezone)
  return localMidnight(year, month, day - DAYS_BACK[history], timezone)
}
