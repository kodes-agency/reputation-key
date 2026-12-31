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
import { CalendarDays, ChevronDown } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button, Spinner } from '#/components/ui/button'
import { Label } from '#/components/ui/label'
import { MonthPicker, MONTH_PICKER_LABEL } from '#/components/ui/month-picker'
import { RangeControl, type RangeOption } from '#/components/ui/range-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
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
  canonicalCompare,
  isComparing,
  isPeriodMonth,
  isPeriodPreset,
  type Period,
  type PeriodCompareChoice,
  type PeriodComparison,
} from '#/shared/domain/period/period-vocabulary'
import { CompareSheet, PhonePicker, RangeSheet } from './period-control-sheets'
import {
  PICK_A_MONTH_COMPARE,
  compareMonthGrid,
  formatPeriodRange,
  periodCompareLabel,
  periodCompareOptions,
  periodLabel,
  periodOptions,
  periodSelectionAfter,
  periodSelectionWithSwitch,
  type CompareMonthGrid,
  type PeriodSelection,
} from './period-control-words'

export type PeriodControlProps = Readonly<{
  /** For page headers, the existing range sheet holds both presets and months. */
  compact?: boolean
  /** The period on screen. */
  period: Period
  /** The comparison on screen, or `off` while the Compare switch is off. */
  compare: PeriodCompareChoice
  /** The latest day the source's figures cover (Property-local). */
  throughLocalDate: string
  /** The first day the source has data, or null when it reaches the look-back. */
  dataStartLocalDate?: string | null
  /**
   * The first day with a counted reading, as it is (not lifted to a year back),
   * so a month wholly before it is disabled with "Not counted before …". Null
   * when the source has data back to the look-back.
   */
  firstDataLocalDate?: string | null
  /** How the source differs: its look-back, its defaults, its reasons. */
  profile: PeriodProfile
  /** What was just chosen and is still loading; the control keeps naming the shown period. */
  pending?: PeriodSelection | null
  onChange: (next: PeriodSelection) => void
}>

const PERIOD_LABEL = 'Time range'
const COMPARE_LABEL = 'Compare with'
const COMPARE_SWITCH_LABEL = 'Compare'
/** The Select value of the last row; never the selected value, so choosing it always fires. */
const PICK_MONTH_VALUE = 'pick-a-month'
const SPIN = (
  <span className="inline-flex size-3.5 shrink-0 text-primary [&_svg]:size-full">
    <Spinner />
  </span>
)

function yearOf(localDate: string): number {
  return Number(localDate.slice(0, 4))
}

const MONTH_SO_FAR_NOTE = 'Month so far, compared on the same days of each month.'

type CompareOption = ReturnType<typeof periodCompareOptions>[number]
type PeriodMonths = Readonly<{
  earliest: string
  latest: string
  latestInProgress: boolean
  /** Why an older month cannot be picked. */
  earliestReason: string
  note: string
}>

/**
 * With Compare on, the one line that names both windows: the shown dates in
 * bold, then "against" the compared dates, then the lengths when they differ.
 */
function pairLine(
  planned: PeriodPlan | null,
  comparing: boolean,
  thisYear: number,
): Readonly<{ shown: string; rest: string; note: string | null }> | null {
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
    note:
      planned.monthInProgress && planned.comparisonKind === 'month'
        ? MONTH_SO_FAR_NOTE
        : null,
  }
}

/** Which control was just used and is still loading its answer. */
function pendingFlags(
  pending: PeriodSelection | null,
  period: Period,
  compare: PeriodCompareChoice,
) {
  const samePeriod = pending !== null && pending.period === period
  return {
    periodPending: pending !== null && pending.period !== period,
    comparePending:
      samePeriod &&
      isComparing(pending.compare) &&
      isComparing(compare) &&
      pending.compare !== compare,
    switchPending: samePeriod && isComparing(pending.compare) !== isComparing(compare),
  }
}

/**
 * The comparison on screen in words: the choice the planner reads (a month the
 * source cannot compare with is the default, still on), its label and dates, and
 * the choices Compare with offers.
 */
function compareWords(
  input: Readonly<{
    period: Period
    compare: PeriodCompareChoice
    planned: PeriodPlan | null
    through: string
    profile: PeriodProfile
    dataStart: string | null
  }>,
) {
  const { period, planned, through, profile, dataStart } = input
  const shownChoice = planned?.compare ?? canonicalCompare(period, input.compare)
  const compareOptions = periodCompareOptions(
    period,
    through,
    profile,
    dataStart,
    shownChoice,
  )
  const shown = isComparing(shownChoice)
    ? compareOptions.find((option) => option.value === shownChoice)
    : undefined
  return {
    shownChoice,
    compareOptions,
    compareLabel: isComparing(shownChoice) ? periodCompareLabel(period, shownChoice) : '',
    compareDates: shown?.dates ?? shown?.reason ?? '',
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
  firstData,
}: Readonly<{
  period: Period
  compare: PeriodCompareChoice
  pending: PeriodSelection | null
  through: string
  profile: PeriodProfile
  dataStart: string | null
  firstData: string | null
}>) {
  const plan = planPeriod({
    period,
    compare,
    throughLocalDate: through,
    profile,
    dataStartLocalDate: dataStart,
  })
  const planned = plan.status === 'planned' ? plan.plan : null
  const presets = periodOptions(through, profile, dataStart)
  const months = periodMonths(through, profile)
  const latest = months.at(-1) ?? period
  return {
    ...pendingFlags(pending, period, compare),
    ...compareWords({ period, compare, planned, through, profile, dataStart }),
    pair: pairLine(planned, isComparing(compare), yearOf(through)),
    periodLabel: periodLabel(period, planned?.monthInProgress ?? false),
    compareMonths: isPeriodMonth(period)
      ? compareMonthGrid(period, through, profile, firstData)
      : null,
    periodDates: planned ? formatPeriodRange(planned.current, yearOf(through)) : '',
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
      note: profile.words.monthGridNote,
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
          note={months.note}
          open={monthOpen}
          onOpenChange={setMonthOpen}
          onValueChange={(month) => {
            if (isPeriodMonth(month)) choose(month)
          }}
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
  months,
  isLoading,
  onChoose,
}: Readonly<{
  compare: PeriodComparison
  compareLabel: string
  compareDates: string
  options: ReadonlyArray<CompareOption>
  /** The month grid behind "Pick a month…"; null for a preset, which has none. */
  months: CompareMonthGrid | null
  isLoading: boolean
  onChoose: (next: PeriodComparison) => void
}>) {
  const [monthOpen, setMonthOpen] = useState(false)
  // The grid opens once the Select has closed and handed focus back, or that
  // hand-back would count as a click outside the grid and close it again.
  const pickedMonthRow = useRef(false)
  return (
    <div className="relative flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-muted-foreground">{COMPARE_LABEL}</span>
      <Select
        value={compare}
        onValueChange={(next) => {
          if (next === PICK_MONTH_VALUE) {
            pickedMonthRow.current = true
            return
          }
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
        <SelectContent
          onCloseAutoFocus={(event) => {
            if (!pickedMonthRow.current) return
            pickedMonthRow.current = false
            event.preventDefault()
            setMonthOpen(true)
          }}
        >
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
          {months ? (
            <>
              <SelectSeparator />
              <SelectItem value={PICK_MONTH_VALUE}>{PICK_A_MONTH_COMPARE}</SelectItem>
            </>
          ) : null}
        </SelectContent>
      </Select>
      {months ? (
        <MonthPicker
          value={isPeriodMonth(compare) ? compare : null}
          {...months}
          open={monthOpen}
          onOpenChange={setMonthOpen}
          onValueChange={(month) => {
            if (isPeriodMonth(month)) onChoose(month)
          }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0"
          />
        </MonthPicker>
      ) : null}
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

function PeriodCaption({
  view,
  showDates,
}: Readonly<{
  view: ReturnType<typeof describeControl>
  showDates: boolean
}>) {
  if (view.pair)
    return (
      <p className="text-sm text-muted-foreground">
        <b className="font-semibold text-foreground">{view.pair.shown}</b>
        {view.pair.rest}
        {view.pair.note === null ? null : (
          <span className="block text-xs">{view.pair.note}</span>
        )}
      </p>
    )
  if (!showDates || !view.periodDates) return null
  return <p className="text-sm text-muted-foreground max-md:hidden">{view.periodDates}</p>
}

export function PeriodControl({
  compact = false,
  period,
  compare,
  throughLocalDate: through,
  dataStartLocalDate = null,
  firstDataLocalDate = null,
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
    firstData: firstDataLocalDate,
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
  const chooseCompare = (next: PeriodComparison) => {
    setSheet(null)
    onChange(
      periodSelectionAfter(
        { period, compare },
        { compare: next },
        profile.defaultCompare,
      ),
    )
  }

  const rangeButton = (
    <Button
      type="button"
      variant="outline"
      aria-haspopup="dialog"
      aria-label={`${PERIOD_LABEL}: ${view.periodLabel}. Change`}
      onClick={() => setSheet('range')}
    >
      {view.periodPending ? SPIN : <CalendarDays aria-hidden="true" />}
      {view.periodLabel}
      <ChevronDown aria-hidden="true" />
    </Button>
  )
  return (
    <section
      aria-label="Period"
      aria-busy={pending !== null || undefined}
      className="flex flex-col gap-3"
    >
      <div
        className={
          compact
            ? 'flex flex-wrap items-center gap-3 md:hidden'
            : 'flex flex-col gap-2 md:hidden'
        }
      >
        {compact ? (
          rangeButton
        ) : (
          <PhonePicker
            name={PERIOD_LABEL}
            value={view.periodLabel}
            dates={view.periodDates}
            isLoading={view.periodPending}
            onOpen={() => setSheet('range')}
          />
        )}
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
        {compact ? (
          rangeButton
        ) : (
          <DesktopPeriodPicker
            period={period}
            periodLabel={view.periodLabel}
            presets={view.rangeOptions}
            months={view.months}
            pending={pending}
            periodPending={view.periodPending}
            onChoose={choose}
          />
        )}
        <CompareSwitch
          on={isComparing(compare)}
          isLoading={view.switchPending}
          onToggle={toggleCompare}
        />
        {isComparing(view.shownChoice) ? (
          <DesktopCompareSelect
            compare={view.shownChoice}
            compareLabel={view.compareLabel}
            compareDates={view.compareDates}
            options={view.compareOptions}
            months={view.compareMonths}
            isLoading={view.comparePending}
            onChoose={chooseCompare}
          />
        ) : null}
      </div>
      <PeriodCaption view={view} showDates={!compact && !isComparing(compare)} />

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
        note={view.months.note}
        onChoose={choose}
      />
      <CompareSheet
        open={sheet === 'compare'}
        onOpenChange={(open) => setSheet(open ? 'compare' : null)}
        value={isComparing(view.shownChoice) ? view.shownChoice : ''}
        options={view.compareOptions}
        months={view.compareMonths}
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
