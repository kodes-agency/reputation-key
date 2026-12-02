// The words that name a compared window, once (VISUAL-SYSTEM §4). A window is
// named by its dates, never by its place in time: "Nov 2 – 29", not "earlier".
// The length is added only when the two lengths differ; the year only when the
// windows sit in different years or are not this year.

const MONTHS = [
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

const EN_DASH = '–'
const MS_PER_DAY = 86_400_000

export type WindowDates = Readonly<{ startLocalDate: string; endLocalDate: string }>

type Parts = Readonly<{ year: number; month: number; day: number }>

function parts(localDate: string): Parts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(localDate)
  if (match === null) throw new RangeError(`not a local date: ${localDate}`)
  return { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) }
}

const utc = (date: Parts): number => Date.UTC(date.year, date.month, date.day)

/** Days in the window, both ends included. */
export function windowDays(window: WindowDates): number {
  return (
    Math.round(
      (utc(parts(window.endLocalDate)) - utc(parts(window.startLocalDate))) / MS_PER_DAY,
    ) + 1
  )
}

/** "Oct 31", or "Oct 31, 2025" when the year is asked for. */
export function dayWords(localDate: string, withYear = false): string {
  const date = parts(localDate)
  return `${MONTHS[date.month]} ${date.day}${withYear ? `, ${date.year}` : ''}`
}

/** "Aug 1 – 31", "Oct 5 – Nov 1", with ", 2025" after when asked. */
export function windowWords(window: WindowDates, withYear = false): string {
  const start = parts(window.startLocalDate)
  const end = parts(window.endLocalDate)
  const tail = withYear ? `, ${end.year}` : ''
  if (start.year === end.year && start.month === end.month) {
    return `${MONTHS[start.month]} ${start.day} ${EN_DASH} ${end.day}${tail}`
  }
  const left = `${MONTHS[start.month]} ${start.day}${start.year === end.year ? '' : `, ${start.year}`}`
  return `${left} ${EN_DASH} ${MONTHS[end.month]} ${end.day}${tail}`
}

export type CompareKeyWords = Readonly<{
  shown: string
  compared: string
  shownDays: number
  comparedDays: number
  lengthsDiffer: boolean
}>

/**
 * The key's two chip texts: "Aug 1 – 31 · 31 days" and "Nov 1 – 30 · 30 days".
 * `thisYear` is the page's current year; a window outside it, or two windows in
 * different years, carry the year.
 */
export function compareKeyWords(
  shown: WindowDates,
  compared: WindowDates,
  thisYear: number,
): CompareKeyWords {
  const shownDays = windowDays(shown)
  const comparedDays = windowDays(compared)
  const years = [
    shown.startLocalDate,
    shown.endLocalDate,
    compared.startLocalDate,
    compared.endLocalDate,
  ].map((date) => parts(date).year)
  const withYear = years.some((year) => year !== thisYear)
  const lengthsDiffer = shownDays !== comparedDays
  const chip = (window: WindowDates, days: number): string =>
    `${windowWords(window, withYear)}${lengthsDiffer ? ` · ${days} days` : ''}`
  return Object.freeze({
    shown: chip(shown, shownDays),
    compared: chip(compared, comparedDays),
    shownDays,
    comparedDays,
    lengthsDiffer,
  })
}

/** The pair sentence under the strip: "Aug 1 – 31 against Nov 1 – 30 · 31 days against 30". */
export function pairSentence(
  words: CompareKeyWords,
  shownName: string,
  comparedName: string,
): string {
  const lengths = words.lengthsDiffer
    ? ` · ${words.shownDays} days against ${words.comparedDays}`
    : ''
  return `${shownName} against ${comparedName}${lengths}`
}
