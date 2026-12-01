// What Google showed over a window, from the changes RepKey recorded: the
// number in force when the window opened, each later change, and the number in
// force at the end of the window it is compared with. Records exist only from
// the day RepKey began reading Google's numbers, so "nothing recorded yet" is an
// answer of its own, never a zero. Pure.
import { localDateOf } from '#/shared/domain/local-days'

/** Google's number as one recorded change left it. */
export type RecordedShownNumber = Readonly<{
  at: Date
  averageRating: number | null
  reviewCount: number
}>

export type ShownNumberPoint = Readonly<{
  atLocalDate: string
  rating: number | null
  reviewCount: number
}>

export type ShownNumberComparison =
  | Readonly<{ status: 'off' }>
  | Readonly<{ status: 'ready'; point: ShownNumberPoint }>
  | Readonly<{ status: 'no_earlier_records' }>
  | Readonly<{ status: 'unavailable' }>

export type ShownNumberWindowRead = Readonly<{
  steps: readonly ShownNumberPoint[]
  recordedSince: string | null
  comparison: ShownNumberComparison
}>

/** Google sends one decimal, with a float artefact now and then: show what it showed. */
const toTenth = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 10) / 10

function pointOf(record: RecordedShownNumber, timezone: string): ShownNumberPoint {
  return {
    atLocalDate: localDateOf(record.at, timezone),
    rating: toTenth(record.averageRating),
    reviewCount: record.reviewCount,
  }
}

/**
 * `records` are Google's shown numbers, oldest first, read from the earlier of
 * the comparison's end and the window's start. `comparisonAt` is the instant the
 * comparison window ended (the midnight after its last day), or null when the
 * switch is off; `comparisonOffered` is false when the period offers none.
 */
export function readShownNumbers(
  input: Readonly<{
    records: readonly RecordedShownNumber[]
    timezone: string
    windowFrom: Date
    windowTo: Date
    comparison: Readonly<{ at: Date }> | 'off' | 'unavailable'
  }>,
): ShownNumberWindowRead {
  const { records, timezone, windowFrom, windowTo } = input
  const inForce = records.filter((record) => record.at <= windowFrom).at(-1)
  const inWindow = records.filter(
    (record) => record.at > windowFrom && record.at < windowTo,
  )
  const steps = [...(inForce ? [inForce] : []), ...inWindow].map((record) =>
    pointOf(record, timezone),
  )
  const recordedSince =
    inForce === undefined && inWindow[0] !== undefined
      ? localDateOf(inWindow[0].at, timezone)
      : null
  return {
    steps,
    recordedSince,
    comparison: comparisonOf(input.comparison, records, timezone),
  }
}

function comparisonOf(
  comparison: Readonly<{ at: Date }> | 'off' | 'unavailable',
  records: readonly RecordedShownNumber[],
  timezone: string,
): ShownNumberComparison {
  if (comparison === 'off') return { status: 'off' }
  if (comparison === 'unavailable') return { status: 'unavailable' }
  const earlier = records.filter((record) => record.at <= comparison.at).at(-1)
  if (earlier === undefined) return { status: 'no_earlier_records' }
  return { status: 'ready', point: pointOf(earlier, timezone) }
}
