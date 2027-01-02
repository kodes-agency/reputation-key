import { formatDayKey } from '#/shared/format/format'

/** Calendar days at the Property, including through daylight-saving changes. */
export function staffDaysSince(
  value: Date | string | null | undefined,
  now: Date,
  timeZone: string,
): number | null {
  const day = formatDayKey(value, timeZone)
  const today = formatDayKey(now, timeZone)
  if (!day || !today) return null
  return Math.floor((Date.parse(today) - Date.parse(day)) / 86400000)
}

const QUIET_FROM_DAYS = 14

/**
 * What every list and the person sheet say about a person who has gone quiet, or null
 * for one who has not, or who joined too recently to tell.
 */
export function staffQuietWords(
  input: Readonly<{
    access: string
    joinedAt?: Date | string | null
    lastScanAt?: Date | string | null
    now: Date
    timeZone: string
  }>,
): string | null {
  if (input.access !== 'active') return null
  const joinedDays = staffDaysSince(input.joinedAt, input.now, input.timeZone)
  if (joinedDays === null || joinedDays < QUIET_FROM_DAYS) return null
  const scanDays = staffDaysSince(input.lastScanAt, input.now, input.timeZone)
  if (scanDays === null) return 'No scans yet'
  return scanDays >= QUIET_FROM_DAYS ? `No scans for ${scanDays} days` : null
}

/** "Today", "Yesterday", "3 days ago"; a clock running behind the scan still reads as today. */
export function staffLastScanWords(days: number | null): string | null {
  if (days === null) return null
  if (days <= 0) return 'Today'
  return days === 1 ? 'Yesterday' : `${days} days ago`
}

/** The same words after a label, where "Today" and "Yesterday" are mid-sentence. */
export function staffLastScanInSentence(words: string): string {
  return words === 'Today' || words === 'Yesterday' ? words.toLowerCase() : words
}
