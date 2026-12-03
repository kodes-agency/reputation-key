// The month abbreviations, once. A fixed list, not `Intl`, which prints "Sept"
// in some locales while the boards say "Sep"; the same spelling on every
// reader's device and on the server.
export const MONTH_ABBREVIATIONS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

/** "Oct" for month 10; month numbers count from 1. Empty for a number outside 1 to 12. */
export function monthAbbreviation(month: number): string {
  return MONTH_ABBREVIATIONS[month - 1] ?? ''
}
