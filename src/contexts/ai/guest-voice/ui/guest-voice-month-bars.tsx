import { useId } from 'react'
import { formatNumber, formatLocalDate } from '#/shared/format/format'
import { monthSupportText } from './guest-voice-check-in-words'
import { GuestVoiceDisclosure } from './guest-voice-disclosure'
import { GuestVoiceMonthAxis } from './guest-voice-month-axis'
import { monthLabel, windowDates } from './guest-voice-words'

/** The tallest bar, in px; the count above it takes the rest of the column. */
const BAR_AREA_PX = 64

/** What one clipped calendar month holds: live comments and how many were assessed. */
type MonthCoverage = Readonly<{
  textReviewCount: number
  breakdown:
    | Readonly<{
        status: 'known'
        analysedTextReviewCount: number
        pendingTextReviewCount: number
        unavailableTextReviewCount: number
      }>
    | Readonly<{ status: 'unknown' }>
}>

/** One month of a detail's history, clipped to the dates the read covered (`GuestVoiceSupportMonth`). */
export type GuestVoiceMonthPoint = Readonly<{
  month: string
  startLocalDate: string
  endLocalDate: string
  partialStart: boolean
  partialEnd: boolean
  /** Distinct reviews supporting this exact issue or report in the month. */
  reviewCount: number
  coverage: MonthCoverage
}>

type MonthState =
  | Readonly<{ kind: 'no_comments' }>
  | Readonly<{ kind: 'gap' }>
  | Readonly<{ kind: 'partial_zero' }>
  | Readonly<{ kind: 'counted'; value: number }>

/**
 * A figure only where comments were assessed: no comments is empty, and a month whose
 * comments are unknown or none assessed is a gap, never a zero. A zero is drawn only when
 * every comment of the month was assessed; among some of them it is not a true zero.
 */
function monthState(point: GuestVoiceMonthPoint): MonthState {
  const { reviewCount } = point
  const { textReviewCount, breakdown } = point.coverage
  if (textReviewCount === 0) return { kind: 'no_comments' }
  if (breakdown.status === 'unknown' || breakdown.analysedTextReviewCount === 0)
    return { kind: 'gap' }
  if (reviewCount === 0 && breakdown.analysedTextReviewCount < textReviewCount)
    return { kind: 'partial_zero' }
  return { kind: 'counted', value: reviewCount }
}

function monthWords(point: GuestVoiceMonthPoint, unit: 'reports' | 'reviews'): string {
  const { textReviewCount, breakdown } = point.coverage
  const known = breakdown.status === 'known' ? breakdown : null
  return monthSupportText({
    support: point.reviewCount,
    assessed: known?.analysedTextReviewCount ?? null,
    comments: textReviewCount,
    pending: known?.pendingTextReviewCount ?? null,
    unavailable: known?.unavailableTextReviewCount ?? null,
    unit,
  })
}

function MonthColumn({
  state,
  peak,
  vertical,
}: Readonly<{ state: MonthState; peak: number; vertical: boolean }>) {
  const value = state.kind === 'counted' ? state.value : 0
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5">
      <span
        className="whitespace-nowrap text-sm leading-none text-muted-foreground tabular-nums"
        style={
          vertical
            ? { writingMode: 'vertical-rl', transform: 'rotate(180deg)' }
            : undefined
        }
      >
        {state.kind === 'counted'
          ? formatNumber(value)
          : state.kind === 'no_comments'
            ? ''
            : '–'}
      </span>
      {state.kind === 'gap' || state.kind === 'partial_zero' ? (
        <span className="w-full border-t border-dashed border-muted-foreground/60" />
      ) : (
        <span
          className="w-full rounded-t-sm bg-muted-foreground/60"
          style={{
            height:
              value === 0 ? 0 : Math.max(2, Math.round((value / peak) * BAR_AREA_PX)),
          }}
        />
      )}
    </div>
  )
}

function historyText(series: readonly GuestVoiceMonthPoint[]): string {
  const first = series.at(0)
  const last = series.at(-1)
  if (!first || !last) return ''
  return [
    `Available history covers ${windowDates(first.startLocalDate, last.endLocalDate)}.`,
    first.month === last.month && (first.partialStart || last.partialEnd)
      ? 'This is a partial month.'
      : first.partialStart && last.partialEnd
        ? 'The first and last months are partial.'
        : first.partialStart
          ? 'The first month is partial.'
          : last.partialEnd
            ? 'The last month is partial.'
            : null,
  ]
    .filter((part) => part !== null)
    .join(' ')
}

/**
 * The months of one issue or serious report: a bar for the reviews that support it in
 * each month, beside how many comments that month had and how many were assessed. The
 * bars are for the eye; every figure is read out as a list, and a month without a
 * figure is named as a gap rather than drawn as zero.
 */
export function GuestVoiceMonthBars({
  series,
  unit,
}: Readonly<{ series: readonly GuestVoiceMonthPoint[]; unit: 'reports' | 'reviews' }>) {
  const noteId = useId()
  const states = series.map(monthState)
  const peak = Math.max(
    0,
    ...states.map((state) => (state.kind === 'counted' ? state.value : 0)),
  )
  const gaps = series.filter((_, index) => states[index]?.kind === 'gap')
  const vertical = series.length > 6 && peak >= 100
  return (
    <figure className="flex flex-col gap-2" aria-describedby={noteId}>
      <figcaption className="text-base font-bold">
        {unit === 'reports'
          ? 'Reports each month'
          : 'Reviews that mention it, each month'}
      </figcaption>
      <div aria-hidden="true" className="flex flex-col gap-1">
        <div
          className="flex items-end gap-1 border-b"
          style={{ height: BAR_AREA_PX + (vertical ? 60 : 20) }}
        >
          {series.map((point, index) => (
            <MonthColumn
              key={point.month}
              state={states[index] ?? { kind: 'no_comments' }}
              peak={peak}
              vertical={vertical}
            />
          ))}
        </div>
        <GuestVoiceMonthAxis months={series} gap="compact" />
      </div>
      <p id={noteId} className="text-sm text-muted-foreground">
        {historyText(series)}
        {gaps.length
          ? ` No figure for ${gaps.map((point) => monthLabel(point.month).long).join(', ')}: ${gaps.length === 1 ? 'none of its' : 'none of their'} comments are assessed, or their state is unknown.`
          : null}
      </p>
      <ul className="sr-only" aria-label="Monthly figures">
        {series.map((point) => (
          <li key={point.month}>
            {monthLabel(point.month).long}: {monthWords(point, unit)} ·{' '}
            {formatLocalDate(point.startLocalDate)} to{' '}
            {formatLocalDate(point.endLocalDate)}
          </li>
        ))}
      </ul>
      <GuestVoiceDisclosure label="See monthly counts and dates">
        <ul className="divide-y text-sm">
          {series.map((point) => {
            const { breakdown } = point.coverage
            return (
              <li key={point.month} className="flex flex-col gap-1 py-2">
                <span className="font-semibold">
                  {windowDates(point.startLocalDate, point.endLocalDate)}
                </span>
                <span>{monthWords(point, unit)}</span>
                {breakdown.status === 'known' &&
                breakdown.analysedTextReviewCount > 0 &&
                breakdown.analysedTextReviewCount < point.coverage.textReviewCount ? (
                  <span className="text-muted-foreground">
                    {formatNumber(breakdown.pendingTextReviewCount)} pending ·{' '}
                    {formatNumber(breakdown.unavailableTextReviewCount)} unavailable
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      </GuestVoiceDisclosure>
    </figure>
  )
}
