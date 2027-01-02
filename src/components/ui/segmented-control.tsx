// A segmented control: a short, always-answered choice drawn as one pill of buttons.
// It is a radio group: exactly one option is chosen, the four arrow keys move choice
// and focus together (no `orientation`, so Radix keeps Up and Down working for
// screen-reader users), and Tab enters and leaves the group once. Not `Tabs`:
// nothing here swaps a panel.
import { useContext, type ReactNode } from 'react'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
import { cn } from '#/shared/class-names/utils'
import { ControlSize } from './control-size'
import { SEGMENT_CLASS, SEGMENTED_CONTROL_CLASS } from './segmented-control-styles'

export type SegmentedControlOption = Readonly<{
  value: string
  /** What the segment prints: a code or a short word (`EN`, `30 days`). */
  label: string
  /**
   * The full name for a label that is an abbreviation (`English` for `EN`). The
   * segment's accessible name becomes `EN English`: the visible label stays in
   * the name (WCAG 2.5.3) and the full word follows it. An `sr-only` span is
   * not used because it is absolutely positioned, so its leading space is
   * dropped and the name reads `ENEnglish`. Leave it out when the label already
   * says everything.
   */
  accessibleLabel?: string
  /** A small picture before the label (the print kit's portrait and landscape shapes): decorative, the label names the segment. */
  icon?: ReactNode
  /** The words a pointer reads over a segment that shows a picture alone. */
  title?: string
  disabled?: boolean
}>

/**
 * Names the group. Required, one way or the other: a bare row of `EN BG ES`
 * says nothing on its own. `aria-labelledby` points at a visible label beside
 * the control (the boards' "Print side"), `aria-label` names it when none is drawn.
 */
type Naming =
  | Readonly<{ 'aria-label': string; 'aria-labelledby'?: undefined }>
  | Readonly<{ 'aria-labelledby': string; 'aria-label'?: undefined }>

type Props = Naming &
  Readonly<{
    value: string
    onValueChange: (value: string) => void
    options: ReadonlyArray<SegmentedControlOption>
    disabled?: boolean
    /** The line that says more about the choice (the paper size's note), by its id. */
    'aria-describedby'?: string
    className?: string
  }>

export function SegmentedControl({
  value,
  onValueChange,
  options,
  disabled,
  className,
  ...props
}: Props) {
  const fullSize = useContext(ControlSize) === 'touch'
  return (
    <RadioGroupPrimitive.Root
      data-slot="segmented-control"
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      aria-label={props['aria-label']}
      aria-labelledby={props['aria-labelledby']}
      aria-describedby={props['aria-describedby']}
      className={cn(
        SEGMENTED_CONTROL_CLASS,
        fullSize && 'min-w-0 max-w-full flex-wrap',
        className,
      )}
    >
      {options.map((option) => (
        <RadioGroupPrimitive.Item
          key={option.value}
          data-slot="segmented-control-item"
          value={option.value}
          disabled={option.disabled}
          title={option.title}
          aria-label={
            option.accessibleLabel === undefined
              ? undefined
              : `${option.label} ${option.accessibleLabel}`
          }
          className={cn(
            SEGMENT_CLASS,
            fullSize &&
              'h-auto min-h-(--control-touch) min-w-(--control-touch) flex-auto whitespace-normal wrap-anywhere',
          )}
        >
          {option.icon}
          {option.label}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  )
}
