// The one control for "which window am I looking at": a time range, drawn as one
// Select with a calendar icon at every width.
//
// The control is controlled and remembers nothing: a range is the state of the page
// it filters. Each page brings its own preset list; the control is the shell, not
// the vocabulary.
import { CalendarDays } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { Spinner } from './button'
import { chosenLabel } from './select-chosen-label'

export type RangeOption<T extends string> = Readonly<{ value: T; label: string }>

type Props<T extends string> = Readonly<{
  value: T
  onValueChange: (value: T) => void
  options: ReadonlyArray<RangeOption<T>>
  /** The control's name. */
  label?: string
  /**
   * The option the person chose whose range is still loading. The button keeps
   * naming the range on screen, and a spinner stands in place of its calendar icon.
   */
  pendingValue?: T
}>

const PENDING_ICON = (
  <span className="inline-flex size-3.5 shrink-0 items-center [&_svg]:size-full">
    <Spinner />
  </span>
)

export const RANGE_CONTROL_LABEL = 'Time range'

export function RangeControl<T extends string>({
  value,
  onValueChange,
  options,
  label = RANGE_CONTROL_LABEL,
  pendingValue,
}: Props<T>) {
  // The options are the only source of a value, so a value that is not one of
  // them (a stale event) is dropped here rather than cast to T.
  const choose = (next: string) => {
    const option = options.find((candidate) => candidate.value === next)
    if (option) onValueChange(option.value)
  }
  const isPending = pendingValue !== undefined && pendingValue !== value
  return (
    <Select value={value} onValueChange={choose}>
      <SelectTrigger aria-label={label}>
        <SelectValue>
          {isPending ? PENDING_ICON : <CalendarDays aria-hidden="true" />}
          {chosenLabel(options, value)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
