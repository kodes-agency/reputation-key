// Pick one calendar month from a grid: the months of each year in twelve cells,
// newest year first. A page says how far back it reaches and what the latest
// month is; months outside that window are drawn, disabled, with the reason, so
// a manager sees where the history stops instead of wondering. Hand-built on the
// shared formatters: no date library.
//
// `MonthGrid` is the grid alone (a group of toggle buttons with one tab stop and
// arrow-key movement), for a place that already has a surface, as a phone's
// period sheet does. `MonthPicker` wraps it in a popover from `md` and a bottom
// sheet below it, around the trigger the page passes. A month is a value of the
// form `YYYY-MM`; the control remembers nothing.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useIsMobile } from '#/components/hooks/use-mobile'
import { Popover, PopoverContent, PopoverTrigger } from '#/components/ui/popover'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '#/components/ui/sheet'
import { cn } from '#/shared/class-names/utils'
import { formatMonthName, formatMonthYear } from '#/shared/format/format'

const MONTHS_PER_YEAR = 12
const COLUMNS = 6
const NOT_STARTED = 'Has not started'
export const MONTH_PICKER_LABEL = 'Pick a month'

export type MonthGridProps = Readonly<{
  /** The chosen month (`YYYY-MM`), or none. */
  value: string | null
  onValueChange: (month: string) => void
  /** The first month that can be chosen. Earlier ones are disabled. */
  earliest: string
  /** The last month that can be chosen: the month holding the latest day with data. */
  latest: string
  /** Why months before `earliest` are disabled ("More than 18 months back"). */
  earliestReason: string
  /** The latest month is still running: it reads "so far". Defaults to true. */
  latestInProgress?: boolean
  /**
   * Months inside the window that still cannot be chosen, each with its reason:
   * "This is the month you are looking at", "Still in progress", "Not counted
   * before Jul 14". They are drawn disabled, never hidden.
   */
  disabledMonths?: readonly Readonly<{ month: string; reason: string }>[]
}>

export type MonthGridCell = Readonly<{
  value: string
  /** "Jan" */
  label: string
  /** "November 2026, so far" */
  name: string
  disabled: boolean
  reason: string | null
  soFar: boolean
  chosen: boolean
}>

export type MonthGridYear = Readonly<{ year: number; cells: readonly MonthGridCell[] }>

function monthOrdinal(month: string): number {
  const [year = 0, number = 1] = month.split('-').map(Number)
  return year * MONTHS_PER_YEAR + (number - 1)
}

function monthInstant(year: number, month: number): Date {
  return new Date(Date.UTC(year, month - 1, 1))
}

function pad(month: number): string {
  return String(month).padStart(2, '0')
}

/** The grid's years and cells, newest year first; pure, so it is tested without a DOM. */
export function monthGridYears({
  value,
  earliest,
  latest,
  earliestReason,
  latestInProgress = true,
  disabledMonths = [],
}: Omit<MonthGridProps, 'onValueChange'>): readonly MonthGridYear[] {
  const reasons = new Map(disabledMonths.map(({ month, reason }) => [month, reason]))
  const first = monthOrdinal(earliest)
  const last = monthOrdinal(latest)
  const years: MonthGridYear[] = []
  for (let year = Math.floor(last / MONTHS_PER_YEAR); ; year -= 1) {
    if (year * MONTHS_PER_YEAR + (MONTHS_PER_YEAR - 1) < first) break
    const cells = Array.from({ length: MONTHS_PER_YEAR }, (_, index): MonthGridCell => {
      const month = index + 1
      const key = `${year}-${pad(month)}`
      const ordinal = year * MONTHS_PER_YEAR + index
      const reason =
        ordinal < first
          ? earliestReason
          : ordinal > last
            ? NOT_STARTED
            : (reasons.get(key) ?? null)
      const soFar = ordinal === last && latestInProgress
      const title = formatMonthYear(monthInstant(year, month), 'UTC') ?? key
      return {
        value: key,
        label: (formatMonthName(monthInstant(year, month), 'UTC') ?? key).slice(0, 3),
        name:
          reason === null
            ? `${title}${soFar ? ', so far' : ''}`
            : `${title}, not available: ${reason}`,
        disabled: reason !== null,
        reason,
        soFar,
        chosen: key === value,
      }
    })
    years.push({ year, cells })
  }
  return years
}

/**
 * Where an arrow key moves the focus in the flat list of months (newest year
 * first, six to a row), or null for any other key. It stops at the ends.
 */
export function monthGridMove(count: number, index: number, key: string): number | null {
  const clamp = (target: number) => Math.min(count - 1, Math.max(0, target))
  const rowStart = index - (index % COLUMNS)
  switch (key) {
    case 'ArrowLeft':
      return clamp(index - 1)
    case 'ArrowRight':
      return clamp(index + 1)
    case 'ArrowUp':
      return index - COLUMNS < 0 ? index : index - COLUMNS
    case 'ArrowDown':
      return index + COLUMNS >= count ? index : index + COLUMNS
    case 'Home':
      return clamp(rowStart)
    case 'End':
      return clamp(rowStart + COLUMNS - 1)
    default:
      return null
  }
}

const CELL_CLASS =
  'flex min-h-11 min-w-0 flex-col items-center justify-center rounded-md border border-transparent bg-muted px-0.5 text-sm leading-tight font-medium text-foreground transition-colors outline-none hover:border-border-control hover:bg-card focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-disabled:cursor-not-allowed aria-disabled:border-border aria-disabled:bg-transparent aria-disabled:text-muted-foreground aria-disabled:hover:bg-transparent aria-disabled:hover:border-border'

export function MonthGrid(props: MonthGridProps) {
  const { onValueChange } = props
  const years = monthGridYears(props)
  const cells = years.flatMap((year) => year.cells)
  const rootRef = useRef<HTMLDivElement>(null)
  // One tab stop: the chosen month, else the latest one that can be chosen.
  const fallback =
    cells.find((cell) => cell.chosen && !cell.disabled) ??
    cells.find((cell) => cell.value === props.latest)
  const [stop, setStop] = useState<string | null>(null)
  const stopValue = cells.some((cell) => cell.value === stop)
    ? stop
    : (fallback?.value ?? null)

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = monthGridMove(cells.length, index, event.key)
    const next = target === null ? undefined : cells[target]
    if (!next) return
    event.preventDefault()
    setStop(next.value)
    rootRef.current
      ?.querySelector<HTMLButtonElement>(`[data-month="${next.value}"]`)
      ?.focus()
  }

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={MONTH_PICKER_LABEL}
      data-slot="month-grid"
      className="flex flex-col gap-1"
    >
      {years.map((year) => (
        <section key={year.year} className="flex flex-col gap-1">
          <h3 className="mt-1 text-xs font-semibold text-muted-foreground">
            {year.year}
          </h3>
          <div className="grid grid-cols-6 gap-1">
            {year.cells.map((cell) => {
              const index = cells.indexOf(cell)
              return (
                <button
                  key={cell.value}
                  type="button"
                  data-month={cell.value}
                  aria-label={cell.name}
                  aria-pressed={cell.chosen}
                  aria-disabled={cell.disabled || undefined}
                  title={cell.reason ?? undefined}
                  tabIndex={cell.value === stopValue ? 0 : -1}
                  className={CELL_CLASS}
                  onClick={() => {
                    if (!cell.disabled) onValueChange(cell.value)
                  }}
                  onFocus={() => setStop(cell.value)}
                  onKeyDown={(event) => move(event, index)}
                >
                  {cell.label}
                  {cell.soFar ? (
                    <small className="text-[10.5px] font-normal opacity-80">so far</small>
                  ) : null}
                </button>
              )
            })}
          </div>
        </section>
      ))}
      <p className="mt-1 text-xs text-muted-foreground">
        {`Months from ${earliestName(props.earliest)} on. If Google has nothing for one, the page says so.`}
      </p>
    </div>
  )
}

function earliestName(month: string): string {
  const [year = 0, number = 1] = month.split('-').map(Number)
  return formatMonthYear(monthInstant(year, number), 'UTC') ?? month
}

type MonthPickerProps = MonthGridProps &
  Readonly<{
    /** The trigger: one element, usually a button. It is given the open state's aria. */
    children: ReactNode
    open?: boolean
    onOpenChange?: (open: boolean) => void
  }>

/**
 * The grid in a popover from `md` and a bottom sheet below it, around the
 * trigger given as the child. Choosing a month closes it.
 */
export function MonthPicker({
  children,
  open: openProp,
  onOpenChange,
  onValueChange,
  ...grid
}: MonthPickerProps) {
  const isPhone = useIsMobile()
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const setOpen = (next: boolean) => {
    setOpenState(next)
    onOpenChange?.(next)
  }
  const choose = (month: string) => {
    onValueChange(month)
    setOpen(false)
  }
  const body = <MonthGrid {...grid} onValueChange={choose} />

  if (isPhone) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{children}</SheetTrigger>
        <SheetContent
          side="bottom"
          className={cn('max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-t-2xl')}
        >
          <SheetHeader>
            <SheetTitle>{MONTH_PICKER_LABEL}</SheetTitle>
            <SheetDescription className="sr-only">
              Choose the month the page shows.
            </SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{body}</div>
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[22rem]" aria-label={MONTH_PICKER_LABEL}>
        {body}
      </PopoverContent>
    </Popover>
  )
}
