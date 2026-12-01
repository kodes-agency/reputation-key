// The Google page's period control (ADR 0050 §10): the shared `PeriodControl`
// under Google's profile (confirmed local yesterday, 18 months back), so the
// page, its stories and its tests keep Google's names.
import { PeriodControl } from '#/components/ui/period-control'
import { GOOGLE_PERIOD_PROFILE } from '#/shared/domain/period/period-profile'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type { GooglePerformanceSelection } from './google-performance-period-words'

export type GooglePerformancePeriodControlProps = Readonly<{
  /** The period on screen. */
  period: GooglePerformancePeriod
  /** The comparison on screen. */
  compare: GooglePerformanceCompareChoice
  /** The latest day Google's figures are confirmed for (Property-local). */
  confirmedThroughLocalDate: string
  /** What was just chosen and is still loading; the control keeps naming the shown period. */
  pending?: GooglePerformanceSelection | null
  onChange: (next: GooglePerformanceSelection) => void
}>

export function GooglePerformancePeriodControl({
  confirmedThroughLocalDate,
  ...rest
}: GooglePerformancePeriodControlProps) {
  return (
    <PeriodControl
      {...rest}
      throughLocalDate={confirmedThroughLocalDate}
      profile={GOOGLE_PERIOD_PROFILE}
    />
  )
}
