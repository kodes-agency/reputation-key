import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { RowButton as Button } from '#/components/ui/button-layouts'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { useViewportBelow } from '#/components/hooks/use-viewport-below'
import type { GuestVoiceRatingTrend as Trend } from '../contracts'
import { GuestVoiceSection } from './guest-voice-section'
import { GuestVoiceRatingChart } from './guest-voice-rating-chart'
import {
  ratingComparisonLabels,
  trendAnswer,
  trendWithheldText,
} from './guest-voice-check-in-words'
import { formatLocalDate } from '#/shared/format/format'
import { starsText, type CoverageWords } from './guest-voice-words'

/**
 * Whether ratings rose or fell between two parts of the selected period. Without a
 * verdict (the period not fully assessed, or either part too small) neither direction
 * nor the two averages show, and the reason is told apart: too little data is not
 * analysis that is unavailable. The monthly chart is descriptive and always stays.
 */
export function GuestVoiceRatingTrend({
  trend,
  coverage,
}: Readonly<{ trend: Trend; coverage: CoverageWords }>) {
  const withheld = trend.verdict === 'not_enough'
  const phone = useViewportBelow(768)
  const [chosenOpen, setChosenOpen] = useState<boolean | null>(null)
  const open = chosenOpen ?? !phone
  const comparison = (
    <div className="flex flex-col gap-1 text-sm">
      <p className="text-muted-foreground">Guests who left a comment gave</p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {(
          [
            ['Before', trend.before],
            ['Since', trend.recent],
          ] as const
        ).map(([label, period], index) => (
          <p key={label}>
            {index === 1 ? <span aria-hidden="true">→ </span> : null}
            <span className="sr-only">
              {label}: {ratingComparisonLabels(period)} ·{' '}
            </span>
            <span aria-hidden="true">
              {label} {formatLocalDate(trend.recent.startLocalDate, { year: false })}{' '}
              <strong className="font-semibold">
                {period.averageStars === null
                  ? 'Not available'
                  : starsText(period.averageStars)}
              </strong>
            </span>
            <span className="sr-only">
              {period.averageStars === null
                ? 'Not available'
                : `${period.averageStars.toFixed(1)} stars`}
            </span>
          </p>
        ))}
      </div>
    </div>
  )
  return (
    <GuestVoiceSection
      title="Are guests happier lately?"
      icon={withheld ? 'reviews' : trend.verdict === 'slipping' ? 'down' : 'up'}
      answer={
        withheld && trend.reason === 'analysis_incomplete'
          ? 'Not compared'
          : trendAnswer(trend.verdict)
      }
      hint={
        withheld && trend.reason !== 'assessed'
          ? trendWithheldText({
              reason: trend.reason,
              beforeCount: trend.before.reviewCount,
              recentCount: trend.recent.reviewCount,
              coverage,
            })
          : undefined
      }
      tone={
        trend.verdict === 'improving'
          ? 'positive'
          : trend.verdict === 'slipping'
            ? 'warn'
            : 'neutral'
      }
      aside={withheld ? undefined : comparison}
    >
      <Collapsible open={open} onOpenChange={setChosenOpen}>
        <CollapsibleContent>
          <GuestVoiceRatingChart
            months={trend.months}
            recentStart={trend.recent.startLocalDate}
            tone={
              trend.verdict === 'improving'
                ? 'positive'
                : trend.verdict === 'slipping'
                  ? 'warn'
                  : 'neutral'
            }
          />
        </CollapsibleContent>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost">
            {open ? 'Hide each month' : 'See each month'}
            <ChevronDown aria-hidden="true" className={open ? 'rotate-180' : undefined} />
          </Button>
        </CollapsibleTrigger>
      </Collapsible>
    </GuestVoiceSection>
  )
}
