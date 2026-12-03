// The label of a `YYYY-MM` month key ("March 2026"), once. It goes through the
// shared formatters, in UTC, so no reader's zone can move a month. The fixed
// abbreviations ("Jan" to "Dec") are in
// `#/shared/domain/period/month-abbreviations`.
import { formatMonthName, formatMonthYear } from '#/shared/format/format'

const MONTH_KEY = /^([0-9]{4})-(0[1-9]|1[0-2])$/

/** The first instant of a `YYYY-MM` month key, or null when it is not one. */
function monthKeyInstant(key: string): Date | null {
  const match = MONTH_KEY.exec(key)
  return match === null
    ? null
    : new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1))
}

/** "March 2026" for `2026-03`; the raw text when it is not a month key. */
export function monthKeyLabel(key: string): string {
  return formatMonthYear(monthKeyInstant(key), 'UTC') ?? key
}

/** "March" for `2026-03`; the raw text when it is not a month key. */
export function monthKeyName(key: string): string {
  return formatMonthName(monthKeyInstant(key), 'UTC') ?? key
}
