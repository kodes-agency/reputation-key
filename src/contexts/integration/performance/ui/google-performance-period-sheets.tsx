// The phone half of the Google period control: two pickers that show the period
// and the comparison with their dates, and the sheets they open. Each sheet is a
// radio group of choices that name their dates; the time range sheet also holds
// the month grid, so a month is one tap away without a second surface.
import { ChevronDown } from 'lucide-react'
import { MonthGrid } from '#/components/ui/month-picker'
import { Button, Spinner } from '#/components/ui/button'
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
import type { GooglePerformancePeriod } from '#/shared/dashboard/google-performance-search'
import type {
  GooglePerformanceCompareOption,
  GooglePerformancePeriodOption,
} from './google-performance-period-words'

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
}>

/** A tap target that names the shown choice and its dates and opens a sheet. */
export function PhonePicker({ name, value, dates, isLoading, onOpen }: PhonePickerProps) {
  return (
    <Button
      type="button"
      variant="outline"
      wrap
      touch
      aria-haspopup="dialog"
      aria-label={`${name}: ${value}. Change`}
      onClick={onOpen}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center justify-items-start gap-x-1 py-1.5 pr-2 pl-2.5 text-left"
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
    </Button>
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
  children: React.ReactNode
}>

function SheetShell({ open, onOpenChange, title, children }: SheetShellProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-t-2xl"
      >
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">{`Choose the ${title.toLowerCase()} the page shows.`}</SheetDescription>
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
  /** The chosen preset, or null while a month is chosen. */
  preset: string | null
  month: string | null
  presets: readonly GooglePerformancePeriodOption[]
  earliestMonth: string
  latestMonth: string
  latestMonthInProgress: boolean
  earliestReason: string
  onChoose: (period: GooglePerformancePeriod) => void
}>

export function RangeSheet(props: RangeSheetProps) {
  const { onChoose } = props
  return (
    <SheetShell open={props.open} onOpenChange={props.onOpenChange} title="Time range">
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
            id={`google-period-${option.value}`}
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
        onValueChange={(month) => onChoose(month as GooglePerformancePeriod)}
      />
    </SheetShell>
  )
}

export type CompareSheetProps = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  value: string
  options: readonly GooglePerformanceCompareOption[]
  onChoose: (compare: GooglePerformanceCompareOption['value']) => void
}>

export function CompareSheet({
  open,
  onOpenChange,
  value,
  options,
  onChoose,
}: CompareSheetProps) {
  return (
    <SheetShell open={open} onOpenChange={onOpenChange} title="Compare with">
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
            id={`google-compare-${option.value}`}
            value={option.value}
            label={option.label}
            detail={option.dates ?? option.reason ?? ''}
            disabled={option.disabled}
          />
        ))}
      </RadioGroup>
    </SheetShell>
  )
}
