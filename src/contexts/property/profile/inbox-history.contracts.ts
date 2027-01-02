// How far back the Inbox of a Property goes, as somebody can answer it.

export const INBOX_HISTORY_CHOICES = ['30_days', '3_months', '12_months', 'all'] as const

export type InboxHistoryChoice = (typeof INBOX_HISTORY_CHOICES)[number]

export const DEFAULT_INBOX_HISTORY = '30_days' satisfies InboxHistoryChoice
