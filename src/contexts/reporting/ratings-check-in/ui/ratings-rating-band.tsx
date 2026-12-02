// "How did guests rate you?": the average of the period's stars (from 5
// reviews) and the star mix as paired rows. The period you picked is the thick
// bar on top in one ink, the compared period the thin grey bar below it, each
// with its count and share printed at its end (VISUAL-SYSTEM §7).
import { Star } from 'lucide-react'
import { CheckInSection } from '#/components/ui/check-in-section'
import { CompareKey } from '#/components/ui/compare-key'
import { PairedBars } from '#/components/ui/paired-bars'
import { compareKeyWords } from '#/shared/domain/period/compare-window-words'
import type { RatingsCheckIn } from '../contracts'
import { RatingsChange } from './ratings-band-parts'
import { ratingBandView } from './ratings-rating-view'
import { yearOf } from './ratings-words'

export function RatingsRatingBand({ report }: Readonly<{ report: RatingsCheckIn }>) {
  const view = ratingBandView(report)
  const compared = report.period.comparison
  const comparing = view.beforeTotal !== null && compared !== null
  const key = comparing
    ? compareKeyWords(
        report.period.current,
        compared,
        yearOf(report.period.throughLocalDate),
      )
    : null
  return (
    <CheckInSection
      title="How did guests rate you?"
      icon={<Star aria-hidden="true" className="size-4" />}
      answer={view.answer}
      hint={view.hint}
    >
      <div className="flex flex-col gap-3 py-2">
        <p className="text-sm font-medium">Reviews by stars</p>
        {key === null ? null : (
          <CompareKey shown={key.shown} compared={key.compared} shape="bar" />
        )}
        <PairedBars
          aria-label="Reviews by stars"
          rows={view.rows.map((row) => ({
            key: String(row.stars),
            label: `${row.stars}★`,
            shown: row.count,
            shownValue: row.shownText,
            compared: comparing ? row.before : null,
            ...(row.beforeText === null ? {} : { comparedValue: row.beforeText }),
            change: row.change === null ? null : <RatingsChange view={row.change} />,
          }))}
        />
      </div>
    </CheckInSection>
  )
}
