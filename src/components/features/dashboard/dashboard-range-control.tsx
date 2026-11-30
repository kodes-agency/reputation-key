// The dashboard's one range control (redesign row 6).
//
// Replaces two: `TimeRangePicker` (7/30/60/90/All, raw buttons, page overview)
// and the insights control (30/90/180/All). The Google page has its own period
// and comparison control (`GooglePerformancePeriodControl`).
//
// The control itself is `RangeControl` (a segmented control, a Select below
// `sm`, a tap target below `md`); this file gives it the dashboard's presets.
// The range lives in the page's `?range=` (`dashboardRangeSearch`), which is
// where a dashboard topic page keeps its state.
import { RangeControl } from '#/components/ui/range-control'
import {
  DASHBOARD_RANGE_OPTIONS,
  type DashboardRange,
} from '#/shared/dashboard/dashboard-range'

export function DashboardRangeControl({
  range,
  onRangeChange,
}: Readonly<{
  range: DashboardRange
  onRangeChange: (range: DashboardRange) => void
}>) {
  return (
    <RangeControl
      value={range}
      onValueChange={onRangeChange}
      options={DASHBOARD_RANGE_OPTIONS}
    />
  )
}
