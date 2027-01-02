// How far back the Inbox of a Property goes, as somebody can answer it.

export const INBOX_HISTORY_CHOICES = ['30_days', '3_months', '12_months', 'all'] as const

export type InboxHistoryChoice = (typeof INBOX_HISTORY_CHOICES)[number]

export const DEFAULT_INBOX_HISTORY = '30_days' satisfies InboxHistoryChoice

/** The one wording of each choice, in setup and in the property's settings. */
export const INBOX_HISTORY_LABEL: Readonly<Record<InboxHistoryChoice, string>> = {
  '30_days': 'Last 30 days',
  '3_months': 'Last 3 months',
  '12_months': 'Last 12 months',
  all: 'All reviews',
}
