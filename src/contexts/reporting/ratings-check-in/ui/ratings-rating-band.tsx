// "How did guests rate you?": the average of the period's stars (from 5
// reviews) and the star mix as rows, with the earlier period beside each row
// while the Compare switch is on.
import { Star } from 'lucide-react'
import { BandSwatch } from '#/components/ui/check-in-parts'
import { CheckInSection } from '#/components/ui/check-in-section'
import { formatNumber } from '#/shared/format/format'
import type { RatingsCheckIn } from '../contracts'
import { EARLIER_INK, RatingsChange, STAR_INK } from './ratings-band-parts'
import { ratingBandView, type StarRowView } from './ratings-rating-view'
import { windowText, yearOf } from './ratings-words'

function BarTrack({
  value,
  max,
  ink,
}: Readonly<{ value: number; max: number; ink: string }>) {
  return (
    <span className="block h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <span
        className="block h-full rounded-full"
        style={{ width: `${max === 0 ? 0 : (value / max) * 100}%`, background: ink }}
      />
    </span>
  )
}

function StarRow({
  row,
  max,
  showEarlier,
}: Readonly<{ row: StarRowView; max: number; showEarlier: boolean }>) {
  return (
    <li className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-sm @xl:grid-cols-[2.25rem_minmax(0,1fr)_minmax(9rem,auto)]">
      <span className="font-medium tabular-nums">{row.stars}★</span>
      <span className="flex min-w-0 flex-col gap-1">
        {showEarlier ? (
          <BarTrack value={row.before ?? 0} max={max} ink={EARLIER_INK} />
        ) : null}
        <BarTrack value={row.count} max={max} ink={STAR_INK[row.stars] ?? EARLIER_INK} />
      </span>
      <span className="col-start-2 flex flex-wrap items-baseline gap-x-2 tabular-nums @xl:col-start-3 @xl:justify-end">
        <span>
          {formatNumber(row.count)}
          {row.share === null ? null : (
            <span className="text-muted-foreground"> · {row.share}</span>
          )}
        </span>
        {row.change === null ? null : <RatingsChange view={row.change} />}
      </span>
    </li>
  )
}

export function RatingsRatingBand({ report }: Readonly<{ report: RatingsCheckIn }>) {
  const view = ratingBandView(report)
  const earlier = report.period.comparison
  const referenceYear = yearOf(report.period.throughLocalDate)
  const showEarlier = view.beforeTotal !== null
  const max = Math.max(1, ...view.rows.flatMap((row) => [row.count, row.before ?? 0]))
  return (
    <CheckInSection
      title="How did guests rate you?"
      icon={<Star aria-hidden="true" className="size-4" />}
      answer={view.answer}
      hint={view.hint}
      tone={view.tone}
    >
      <div className="flex flex-col gap-3 py-2">
        <p className="text-sm font-medium">
          Reviews by stars
          {showEarlier ? (
            <span className="font-normal text-muted-foreground">
              {' '}
              · grey is the earlier period
            </span>
          ) : null}
        </p>
        {showEarlier && earlier !== null ? (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <BandSwatch ink="bg-positive" />
              {windowText(report.period.current, referenceYear)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <BandSwatch ink="bg-muted-foreground/35" />
              {windowText(earlier, referenceYear)}
            </span>
          </p>
        ) : null}
        <ul aria-label="Reviews by stars" className="flex flex-col gap-2.5">
          {view.rows.map((row) => (
            <StarRow key={row.stars} row={row} max={max} showEarlier={showEarlier} />
          ))}
        </ul>
      </div>
    </CheckInSection>
  )
}
