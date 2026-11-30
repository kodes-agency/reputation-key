// The Google page's period control (ADR 0050 §10): which period the report
// covers and what it is compared with, drawn once for every width. From `md` it
// is the shared RangeControl (7 days, 28 days, 3 months, 6 months), a "Pick a
// month" button that opens the shared month grid, and a Select for the
// comparison that names each choice's exact dates. Below `md` it is two pickers
// that show the period and the comparison with their dates and open sheets.
//
// The control is controlled and remembers nothing. `period` and `compare` are
// what is on screen; `pending` is what was just chosen and is still loading. While
// it loads the control keeps naming the shown period and puts a spinner and
// "Loading…" on the control that was used, so a manager sees both what they are
// reading and that the next one is coming.
import { useState } from 'react'
import { Button, Spinner } from '#/components/ui/button'
import { MonthPicker, MONTH_PICKER_LABEL } from '#/components/ui/month-picker'
import { RangeControl, type RangeOption } from '#/components/ui/range-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import {
  isGooglePerformancePreset,
  type GooglePerformanceCompare,
  type GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import { googlePerformanceMonths, planGooglePerformancePeriod } from '../contracts'
import { CompareSheet, PhonePicker, RangeSheet } from './google-performance-period-sheets'
import {
  formatGooglePerformanceRange,
  googlePerformanceCompareLabel,
  googlePerformanceCompareOptions,
  googlePerformancePeriodLabel,
  googlePerformancePeriodOptions,
  googlePerformanceSelectionAfter,
  type GooglePerformanceSelection,
} from './google-performance-period-words'

export type GooglePerformancePeriodControlProps = Readonly<{
  /** The period on screen. */
  period: GooglePerformancePeriod
  /** The comparison on screen. */
  compare: GooglePerformanceCompare
  /** The latest day Google's figures are confirmed for (Property-local). */
  confirmedThroughLocalDate: string
  /** What was just chosen and is still loading; the control keeps naming the shown period. */
  pending?: GooglePerformanceSelection | null
  onChange: (next: GooglePerformanceSelection) => void
}>

const PERIOD_LABEL = 'Time range'
const COMPARE_LABEL = 'Compare with'
const SPIN = (
  <span className="inline-flex size-3.5 shrink-0 text-primary [&_svg]:size-full">
    <Spinner />
  </span>
)

function yearOf(localDate: string): number {
  return Number(localDate.slice(0, 4))
}

type CompareOption = ReturnType<typeof googlePerformanceCompareOptions>[number]
type PeriodMonths = Readonly<{
  earliest: string
  latest: string
  latestInProgress: boolean
}>

/** What the control says about the shown selection, worked out once per render. */
function describeControl({
  period,
  compare,
  pending,
  through,
}: Readonly<{
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompare
  pending: GooglePerformanceSelection | null
  through: string
}>) {
  const plan = planGooglePerformancePeriod({
    period,
    compare,
    confirmedThroughLocalDate: through,
  })
  const planned = plan.status === 'planned' ? plan.plan : null
  const compareOptions = googlePerformanceCompareOptions(period, through)
  const shownCompare = compareOptions.find((option) => option.value === compare)
  const presets = googlePerformancePeriodOptions(through)
  const months = googlePerformanceMonths(through)
  const latest = months.at(-1) ?? period
  return {
    periodLabel: googlePerformancePeriodLabel(period, planned?.monthInProgress ?? false),
    compareLabel: googlePerformanceCompareLabel(period, compare),
    periodDates: planned
      ? formatGooglePerformanceRange(planned.current, yearOf(through))
      : '',
    compareOptions,
    compareDates: shownCompare?.dates ?? shownCompare?.reason ?? '',
    periodPending: pending !== null && pending.period !== period,
    comparePending:
      pending !== null && pending.period === period && pending.compare !== compare,
    presets,
    rangeOptions: presets.map(({ value, label }): RangeOption<string> => ({
      value,
      label,
    })),
    months: {
      earliest: months[0] ?? period,
      latest,
      latestInProgress: monthIsInProgress(latest, through),
    } satisfies PeriodMonths,
  }
}

/** From `md`: the preset buttons and the month picker. */
function DesktopPeriodPicker({
  period,
  periodLabel,
  presets,
  months,
  pending,
  periodPending,
  onChoose,
}: Readonly<{
  period: GooglePerformancePeriod
  periodLabel: string
  presets: ReadonlyArray<RangeOption<string>>
  months: PeriodMonths
  pending: GooglePerformanceSelection | null
  periodPending: boolean
  onChoose: (next: GooglePerformancePeriod) => void
}>) {
  const [monthOpen, setMonthOpen] = useState(false)
  const isPreset = isGooglePerformancePreset(period)
  const pendingPreset =
    pending !== null && periodPending && isGooglePerformancePreset(pending.period)
  const pendingMonth =
    pending !== null && periodPending && !isGooglePerformancePreset(pending.period)
  const choose = (next: GooglePerformancePeriod) => {
    setMonthOpen(false)
    onChoose(next)
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-muted-foreground">{PERIOD_LABEL}</span>
      <div className="flex items-center gap-2">
        <RangeControl
          label={PERIOD_LABEL}
          value={isPreset ? period : ''}
          options={presets}
          pendingValue={pendingPreset ? pending.period : undefined}
          onValueChange={(next) => {
            if (isGooglePerformancePreset(next)) choose(next)
          }}
        />
        <MonthPicker
          value={isPreset ? null : period}
          earliest={months.earliest}
          latest={months.latest}
          latestInProgress={months.latestInProgress}
          earliestReason="Google keeps about 18 months"
          open={monthOpen}
          onOpenChange={setMonthOpen}
          onValueChange={(month) => choose(month as GooglePerformancePeriod)}
        >
          <Button
            type="button"
            variant={isPreset ? 'outline' : 'secondary'}
            size="sm"
            aria-haspopup="dialog"
            aria-pressed={!isPreset}
          >
            {pendingMonth ? SPIN : null}
            {isPreset ? MONTH_PICKER_LABEL : periodLabel}
          </Button>
        </MonthPicker>
      </div>
    </div>
  )
}

/** From `md`: the comparison Select, each choice naming its exact dates. */
function DesktopCompareSelect({
  compare,
  compareLabel,
  compareDates,
  options,
  isLoading,
  onChoose,
}: Readonly<{
  compare: GooglePerformanceCompare
  compareLabel: string
  compareDates: string
  options: ReadonlyArray<CompareOption>
  isLoading: boolean
  onChoose: (next: GooglePerformanceCompare) => void
}>) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-muted-foreground">{COMPARE_LABEL}</span>
      <Select
        value={compare}
        onValueChange={(next) => {
          const option = options.find((candidate) => candidate.value === next)
          if (option && !option.disabled) onChoose(option.value)
        }}
      >
        <SelectTrigger aria-label={COMPARE_LABEL} variant="wide">
          <SelectValue>
            {isLoading ? SPIN : null}
            <span>{compareLabel}</span>
            <span className="text-muted-foreground">
              {isLoading ? 'Loading…' : compareDates}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              <span>{option.label}</span>
              <span className="text-muted-foreground">
                {option.dates ?? option.reason}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function GooglePerformancePeriodControl({
  period,
  compare,
  confirmedThroughLocalDate: through,
  pending = null,
  onChange,
}: GooglePerformancePeriodControlProps) {
  const [sheet, setSheet] = useState<'range' | 'compare' | null>(null)
  const view = describeControl({ period, compare, pending, through })
  const isPreset = isGooglePerformancePreset(period)

  const choose = (next: GooglePerformancePeriod) => {
    setSheet(null)
    onChange(googlePerformanceSelectionAfter({ period, compare }, { period: next }))
  }
  const chooseCompare = (next: GooglePerformanceCompare) => {
    setSheet(null)
    onChange(googlePerformanceSelectionAfter({ period, compare }, { compare: next }))
  }

  return (
    <section
      aria-label="Period"
      aria-busy={pending !== null || undefined}
      className="flex flex-col gap-3"
    >
      <div className="grid grid-cols-2 gap-2 md:hidden">
        <PhonePicker
          name={PERIOD_LABEL}
          value={view.periodLabel}
          dates={view.periodDates}
          isLoading={view.periodPending}
          onOpen={() => setSheet('range')}
        />
        <PhonePicker
          name={COMPARE_LABEL}
          value={view.compareLabel}
          dates={view.compareDates}
          isLoading={view.comparePending}
          onOpen={() => setSheet('compare')}
        />
      </div>

      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 max-md:hidden">
        <DesktopPeriodPicker
          period={period}
          periodLabel={view.periodLabel}
          presets={view.rangeOptions}
          months={view.months}
          pending={pending}
          periodPending={view.periodPending}
          onChoose={choose}
        />
        <DesktopCompareSelect
          compare={compare}
          compareLabel={view.compareLabel}
          compareDates={view.compareDates}
          options={view.compareOptions}
          isLoading={view.comparePending}
          onChoose={chooseCompare}
        />
      </div>

      <RangeSheet
        open={sheet === 'range'}
        onOpenChange={(open) => setSheet(open ? 'range' : null)}
        preset={isPreset ? period : null}
        month={isPreset ? null : period}
        presets={view.presets}
        earliestMonth={view.months.earliest}
        latestMonth={view.months.latest}
        latestMonthInProgress={view.months.latestInProgress}
        earliestReason="Google keeps about 18 months"
        onChoose={choose}
      />
      <CompareSheet
        open={sheet === 'compare'}
        onOpenChange={(open) => setSheet(open ? 'compare' : null)}
        value={compare}
        options={view.compareOptions}
        onChoose={chooseCompare}
      />
    </section>
  )
}

/** The latest month still runs when the confirmed day is not its last. */
function monthIsInProgress(month: GooglePerformancePeriod, through: string): boolean {
  const outcome = planGooglePerformancePeriod({
    period: month,
    compare: 'month_before',
    confirmedThroughLocalDate: through,
  })
  return outcome.status === 'planned' && outcome.plan.monthInProgress
}
