// The period control (ADR 0050 §10): which period a page covers and, when the
// Compare switch is on, what it is compared with, drawn once for every width and
// for every source; a `PeriodProfile` says how far back the source reaches.
// From `md` it is the shared RangeControl (7 days, 28 days, 3 months, 6
// months), a "Pick a month" button that opens the shared month grid, the
// Compare switch (off by default, owner decision 2026-12-01) and, once it is
// on, a Select for the comparison that names each choice's exact dates. Below
// `md` it is the period picker and the switch, and a second picker for the
// comparison once the switch is on; each picker shows its dates and opens a sheet.
//
// The control is controlled and remembers nothing. `period` and `compare` are
// what is on screen; `pending` is what was just chosen and is still loading. While
// it loads the control keeps naming the shown period and puts a spinner and
// "Loading…" on the control that was used, so a manager sees both what they are
// reading and that the next one is coming.
import { useState } from 'react'
import { Button, Spinner } from '#/components/ui/button'
import { Label } from '#/components/ui/label'
import { MonthPicker, MONTH_PICKER_LABEL } from '#/components/ui/month-picker'
import { RangeControl, type RangeOption } from '#/components/ui/range-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { Switch } from '#/components/ui/switch'
import { compareKeyWords, windowWords } from '#/shared/domain/period/compare-window-words'
import {
  planPeriod,
  periodMonths,
  type PeriodPlan,
} from '#/shared/domain/period/period-plan'
import type { PeriodProfile } from '#/shared/domain/period/period-profile'
import {
  isComparing,
  isPeriodPreset,
  type Period,
  type PeriodCompare,
  type PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'
import { CompareSheet, PhonePicker, RangeSheet } from './period-control-sheets'
import {
  formatPeriodRange,
  periodCompareLabel,
  periodCompareOptions,
  periodLabel,
  periodOptions,
  periodSelectionAfter,
  periodSelectionWithSwitch,
  type PeriodSelection,
} from './period-control-words'

export type PeriodControlProps = Readonly<{
  /** The period on screen. */
  period: Period
  /** The comparison on screen, or `off` while the Compare switch is off. */
  compare: PeriodCompareChoice
  /** The latest day the source's figures cover (Property-local). */
  throughLocalDate: string
  /** The first day the source has data, or null when it reaches the look-back. */
  dataStartLocalDate?: string | null
  /** How the source differs: its look-back, its defaults, its reasons. */
  profile: PeriodProfile
  /** What was just chosen and is still loading; the control keeps naming the shown period. */
  pending?: PeriodSelection | null
  onChange: (next: PeriodSelection) => void
}>

const PERIOD_LABEL = 'Time range'
const COMPARE_LABEL = 'Compare with'
const COMPARE_SWITCH_LABEL = 'Compare'
const SPIN = (
  <span className="inline-flex size-3.5 shrink-0 text-primary [&_svg]:size-full">
    <Spinner />
  </span>
)

function yearOf(localDate: string): number {
  return Number(localDate.slice(0, 4))
}

type CompareOption = ReturnType<typeof periodCompareOptions>[number]
type PeriodMonths = Readonly<{
  earliest: string
  latest: string
  latestInProgress: boolean
  /** Why an older month cannot be picked. */
  earliestReason: string
}>

/**
 * With Compare on, the one line that names both windows: the shown dates in
 * bold, then "against" the compared dates, then the lengths when they differ.
 */
function pairLine(
  planned: PeriodPlan | null,
  comparing: boolean,
  thisYear: number,
): Readonly<{ shown: string; rest: string }> | null {
  if (!comparing || planned === null || planned.comparison === null) return null
  const words = compareKeyWords(planned.current, planned.comparison, thisYear)
  const withYear = words.compared.includes(',') || words.shown.includes(',')
  const shown = windowWords(planned.current, withYear)
  const lengths = words.lengthsDiffer
    ? ` · ${words.shownDays} days against ${words.comparedDays}`
    : ''
  return {
    shown,
    rest: ` against ${windowWords(planned.comparison, withYear)}${lengths}`,
  }
}

/** What the control says about the shown selection, worked out once per render. */
function describeControl({
  period,
  compare,
  pending,
  through,
  profile,
  dataStart,
}: Readonly<{
  period: Period
  compare: PeriodCompareChoice
  pending: PeriodSelection | null
  through: string
  profile: PeriodProfile
  dataStart: string | null
}>) {
  const plan = planPeriod({
    period,
    compare,
    throughLocalDate: through,
    profile,
    dataStartLocalDate: dataStart,
  })
  const planned = plan.status === 'planned' ? plan.plan : null
  const compareOptions = periodCompareOptions(period, through, profile, dataStart)
  const shownCompare = isComparing(compare)
    ? compareOptions.find((option) => option.value === compare)
    : undefined
  const presets = periodOptions(through, profile, dataStart)
  const months = periodMonths(through, profile)
  const latest = months.at(-1) ?? period
  return {
    pair: pairLine(planned, isComparing(compare), yearOf(through)),
    periodLabel: periodLabel(period, planned?.monthInProgress ?? false),
    compareLabel: isComparing(compare) ? periodCompareLabel(period, compare) : '',
    periodDates: planned ? formatPeriodRange(planned.current, yearOf(through)) : '',
    compareOptions,
    compareDates: shownCompare?.dates ?? shownCompare?.reason ?? '',
    periodPending: pending !== null && pending.period !== period,
    comparePending:
      pending !== null &&
      pending.period === period &&
      isComparing(pending.compare) &&
      isComparing(compare) &&
      pending.compare !== compare,
    switchPending:
      pending !== null &&
      pending.period === period &&
      isComparing(pending.compare) !== isComparing(compare),
    presets,
    rangeOptions: presets.map(({ value, label }): RangeOption<string> => ({
      value,
      label,
    })),
    months: {
      earliest: months[0] ?? period,
      latest,
      latestInProgress: monthIsInProgress(latest, through, profile),
      earliestReason: profile.words.monthsUnavailable,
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
  period: Period
  periodLabel: string
  presets: ReadonlyArray<RangeOption<string>>
  months: PeriodMonths
  pending: PeriodSelection | null
  periodPending: boolean
  onChoose: (next: Period) => void
}>) {
  const [monthOpen, setMonthOpen] = useState(false)
  const isPreset = isPeriodPreset(period)
  const pendingPreset =
    pending !== null && periodPending && isPeriodPreset(pending.period)
  const pendingMonth =
    pending !== null && periodPending && !isPeriodPreset(pending.period)
  const choose = (next: Period) => {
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
            if (isPeriodPreset(next)) choose(next)
          }}
        />
        <MonthPicker
          value={isPreset ? null : period}
          earliest={months.earliest}
          latest={months.latest}
          latestInProgress={months.latestInProgress}
          earliestReason={months.earliestReason}
          open={monthOpen}
          onOpenChange={setMonthOpen}
          onValueChange={(month) => choose(month as Period)}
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
  compare: PeriodCompare
  compareLabel: string
  compareDates: string
  options: ReadonlyArray<CompareOption>
  isLoading: boolean
  onChoose: (next: PeriodCompare) => void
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

/**
 * The Compare switch: off by default; on opens the period's default comparison.
 * Exported for the screens that compare without the period control (Staff).
 */
export function CompareSwitch({
  on,
  isLoading,
  onToggle,
}: Readonly<{ on: boolean; isLoading: boolean; onToggle: (on: boolean) => void }>) {
  return (
    <Label className="flex min-h-11 items-center gap-2 pr-1 text-sm font-semibold md:self-end">
      {isLoading ? SPIN : null}
      {COMPARE_SWITCH_LABEL}
      <Switch checked={on} onCheckedChange={onToggle} />
    </Label>
  )
}

export function PeriodControl({
  period,
  compare,
  throughLocalDate: through,
  dataStartLocalDate = null,
  profile,
  pending = null,
  onChange,
}: PeriodControlProps) {
  const [sheet, setSheet] = useState<'range' | 'compare' | null>(null)
  const view = describeControl({
    period,
    compare,
    pending,
    through,
    profile,
    dataStart: dataStartLocalDate,
  })
  const isPreset = isPeriodPreset(period)

  const choose = (next: Period) => {
    setSheet(null)
    onChange(
      periodSelectionAfter({ period, compare }, { period: next }, profile.defaultCompare),
    )
  }
  const toggleCompare = (on: boolean) => {
    setSheet(null)
    onChange(periodSelectionWithSwitch({ period, compare }, on, profile.defaultCompare))
  }
  const chooseCompare = (next: PeriodCompare) => {
    setSheet(null)
    onChange(
      periodSelectionAfter(
        { period, compare },
        { compare: next },
        profile.defaultCompare,
      ),
    )
  }

  return (
    <section
      aria-label="Period"
      aria-busy={pending !== null || undefined}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-2 md:hidden">
        <PhonePicker
          name={PERIOD_LABEL}
          value={view.periodLabel}
          dates={view.periodDates}
          isLoading={view.periodPending}
          onOpen={() => setSheet('range')}
        />
        <CompareSwitch
          on={isComparing(compare)}
          isLoading={view.switchPending}
          onToggle={toggleCompare}
        />
        {isComparing(compare) ? (
          <PhonePicker
            name={COMPARE_LABEL}
            value={view.compareLabel}
            dates={view.compareDates}
            isLoading={view.comparePending}
            onOpen={() => setSheet('compare')}
          />
        ) : null}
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
        <CompareSwitch
          on={isComparing(compare)}
          isLoading={view.switchPending}
          onToggle={toggleCompare}
        />
        {isComparing(compare) ? (
          <DesktopCompareSelect
            compare={compare}
            compareLabel={view.compareLabel}
            compareDates={view.compareDates}
            options={view.compareOptions}
            isLoading={view.comparePending}
            onChoose={chooseCompare}
          />
        ) : null}
      </div>
      {view.pair !== null ? (
        <p className="text-sm text-muted-foreground">
          <b className="font-semibold text-foreground">{view.pair.shown}</b>
          {view.pair.rest}
        </p>
      ) : !isComparing(compare) && view.periodDates !== '' ? (
        <p className="text-sm text-muted-foreground max-md:hidden">{view.periodDates}</p>
      ) : null}

      <RangeSheet
        open={sheet === 'range'}
        onOpenChange={(open) => setSheet(open ? 'range' : null)}
        preset={isPreset ? period : null}
        month={isPreset ? null : period}
        presets={view.presets}
        earliestMonth={view.months.earliest}
        latestMonth={view.months.latest}
        latestMonthInProgress={view.months.latestInProgress}
        earliestReason={view.months.earliestReason}
        onChoose={choose}
      />
      <CompareSheet
        open={sheet === 'compare'}
        onOpenChange={(open) => setSheet(open ? 'compare' : null)}
        value={isComparing(compare) ? compare : ''}
        options={view.compareOptions}
        onChoose={chooseCompare}
      />
    </section>
  )
}

/** The latest month still runs when the confirmed day is not its last. */
function monthIsInProgress(
  month: Period,
  through: string,
  profile: PeriodProfile,
): boolean {
  const outcome = planPeriod({
    period: month,
    compare: 'month_before',
    throughLocalDate: through,
    profile,
  })
  return outcome.status === 'planned' && outcome.plan.monthInProgress
}
