// The sheets the period control opens, and the picker that names the comparison
// below `md`. The time range button opens its sheet at every width; that sheet
// also holds the month grid, so a month is one tap away without a second
// surface. Each sheet is a radio group of choices that name their dates.
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState, type Ref, type RefObject } from 'react'
import { MonthGrid } from '#/components/ui/month-picker'
import { Button, Spinner } from '#/components/ui/button'
import { PickerButton } from '#/components/ui/button-layouts'
import { Label } from '#/components/ui/label'
import { RadioGroup, RadioGroupItem } from '#/components/ui/radio-group'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '#/components/ui/sheet'
import { cn } from '#/shared/class-names/utils'
import { monthKeyLabel } from '#/shared/format/month-names'
import {
  isPeriodMonth,
  type Period,
  type PeriodComparison,
} from '#/shared/domain/period/period-vocabulary'
import {
  PICK_A_MONTH_COMPARE,
  type CompareMonthGrid,
  type PeriodCompareOption,
  type PeriodOption,
} from './period-control-words'

export type PhonePickerProps = Readonly<{
  /** "Time range" or "Compare with": the control's name. */
  name: string
  /** What is on screen: "28 days", "Previous period". */
  value: string
  /** The exact dates it covers, or a short problem ("No figures from Google"). */
  dates: string
  /** A newly chosen value is loading: a spinner and "Loading…" in place of the dates. */
  isLoading: boolean
  onOpen: () => void
  /** For the sheet to hand focus back to when it closes. */
  ref?: Ref<HTMLButtonElement>
}>

/** A tap target that names the shown choice and its dates and opens a sheet. */
export function PhonePicker({
  name,
  value,
  dates,
  isLoading,
  onOpen,
  ref,
}: PhonePickerProps) {
  return (
    <PickerButton
      ref={ref}
      type="button"
      aria-haspopup="dialog"
      aria-label={`${name}: ${value}. Change`}
      onClick={onOpen}
    >
      <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold [overflow-wrap:anywhere]">
        {isLoading ? (
          <span className="inline-flex size-3.5 shrink-0 text-primary [&_svg]:size-full">
            <Spinner />
          </span>
        ) : null}
        {value}
      </span>
      <ChevronDown
        aria-hidden="true"
        className="col-start-2 row-span-2 size-4 text-muted-foreground"
      />
      <span className="text-xs font-normal text-muted-foreground">
        {isLoading ? 'Loading…' : dates}
      </span>
    </PickerButton>
  )
}

type RowProps = Readonly<{
  id: string
  value: string
  label: string
  detail: string
  disabled?: boolean
}>

function ChoiceRow({ id, value, label, detail, disabled = false }: RowProps) {
  return (
    <Label
      htmlFor={id}
      className={cn(
        'flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 py-1.5',
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-muted',
      )}
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs font-normal text-muted-foreground">{detail}</span>
      </span>
      <RadioGroupItem id={id} value={value} disabled={disabled} touch />
    </Label>
  )
}

type SheetShellProps = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Read aloud only: what the sheet is for. */
  description: string
  /** What opened the sheet; these sheets have no trigger of their own to return to. */
  opener: RefObject<HTMLButtonElement | null>
  /** A way back to the sheet's first view; a chevron beside the title. */
  onBack?: () => void
  children: React.ReactNode
}>

function SheetShell({
  open,
  onOpenChange,
  title,
  description,
  opener,
  onBack,
  children,
}: SheetShellProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener.current?.focus()
        }}
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-t-2xl"
      >
        <SheetHeader>
          <div className="flex items-center gap-1">
            {onBack ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Back"
                onClick={onBack}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
            ) : null}
            <SheetTitle>{title}</SheetTitle>
          </div>
          <SheetDescription className="sr-only">{description}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  )
}

export type RangeSheetProps = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  opener: SheetShellProps['opener']
  /** The chosen preset, or null while a month is chosen. */
  preset: string | null
  month: string | null
  presets: readonly PeriodOption[]
  earliestMonth: string
  latestMonth: string
  latestMonthInProgress: boolean
  earliestReason: string
  note: string
  onChoose: (period: Period) => void
}>

export function RangeSheet(props: RangeSheetProps) {
  const { onChoose } = props
  return (
    <SheetShell
      open={props.open}
      onOpenChange={props.onOpenChange}
      opener={props.opener}
      title="Time range"
      description="Choose the time range the page shows."
    >
      <RadioGroup
        aria-label="Time range"
        value={props.preset ?? ''}
        onValueChange={(next) => {
          const option = props.presets.find((candidate) => candidate.value === next)
          if (option) onChoose(option.value)
        }}
        className="gap-0"
      >
        {props.presets.map((option) => (
          <ChoiceRow
            key={option.value}
            id={`period-${option.value}`}
            value={option.value}
            label={option.label}
            detail={option.dates}
          />
        ))}
      </RadioGroup>
      <MonthGrid
        value={props.month}
        earliest={props.earliestMonth}
        latest={props.latestMonth}
        latestInProgress={props.latestMonthInProgress}
        earliestReason={props.earliestReason}
        note={props.note}
        onValueChange={(month) => {
          if (isPeriodMonth(month)) onChoose(month)
        }}
      />
    </SheetShell>
  )
}

export type CompareSheetProps = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  opener: SheetShellProps['opener']
  value: string
  options: readonly PeriodCompareOption[]
  /** The month grid behind "Pick a month…"; null for a preset, which has none. */
  months: CompareMonthGrid | null
  onChoose: (compare: PeriodComparison) => void
}>

const PICK_ROW_ID = 'period-compare-pick-a-month'

export function CompareSheet({
  open,
  onOpenChange,
  opener,
  value,
  options,
  months,
  onChoose,
}: CompareSheetProps) {
  const [picking, setPicking] = useState(false)
  const change = (next: boolean) => {
    if (!next) setPicking(false)
    onOpenChange(next)
  }
  return (
    <SheetShell
      open={open}
      onOpenChange={change}
      opener={opener}
      title={
        picking && months
          ? `Compare ${monthKeyLabel(months.shownMonth)} with`
          : 'Compare with'
      }
      description={
        picking
          ? 'Choose the month to compare with.'
          : 'Choose what the page compares with.'
      }
      onBack={picking && months ? () => setPicking(false) : undefined}
    >
      {picking && months ? (
        <MonthGrid
          value={isPeriodMonth(value) ? value : null}
          {...months}
          onValueChange={(month) => {
            setPicking(false)
            if (isPeriodMonth(month)) onChoose(month)
          }}
        />
      ) : (
        <>
          <RadioGroup
            aria-label="Compare with"
            value={value}
            onValueChange={(next) => {
              const option = options.find((candidate) => candidate.value === next)
              if (option && !option.disabled) onChoose(option.value)
            }}
            className="gap-0"
          >
            {options.map((option) => (
              <ChoiceRow
                key={option.value}
                id={`period-compare-${option.value}`}
                value={option.value}
                label={option.label}
                detail={option.dates ?? option.reason ?? ''}
                disabled={option.disabled}
              />
            ))}
          </RadioGroup>
          {months ? (
            <Button
              id={PICK_ROW_ID}
              type="button"
              variant="choice-row"
              touch
              onClick={() => setPicking(true)}
            >
              {PICK_A_MONTH_COMPARE}
              <ChevronRight aria-hidden="true" />
            </Button>
          ) : null}
        </>
      )}
    </SheetShell>
  )
}
