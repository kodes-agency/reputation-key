import { Button, type ButtonProps } from './button'
import { cn } from '#/shared/class-names/utils'
type LayoutProps = Omit<ButtonProps, 'size' | 'touch'>
/**
 * Multiline evidence row, a lazy variant of the canonical Button. `tightNarrow` takes
 * less height in a narrow container, where a list of short rows has to stay scannable.
 */
export function RowButton({
  className,
  tightNarrow,
  ...props
}: LayoutProps & Readonly<{ tightNarrow?: boolean }>) {
  return (
    <Button
      {...props}
      size="inline"
      touch
      className={cn(
        'w-full justify-between whitespace-normal px-0 py-3 text-left',
        tightNarrow && '@max-3xl:py-2',
        // A bordered row keeps its words off the border.
        props.variant === 'outline' && 'px-3',
        className,
      )}
    />
  )
}
/**
 * A picker that names its current choice on one line and that choice's detail
 * (dates, a count) on a second, with a chevron beside both: an outline Button
 * that wraps, laid out as a two-column grid.
 */
export function PickerButton({ className, ...props }: LayoutProps) {
  return (
    <Button
      {...props}
      variant="outline"
      wrap
      touch
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center justify-items-start gap-x-1 py-1.5 pr-2 pl-2.5 text-left',
        className,
      )}
    />
  )
}
/** A stable-width pill for a short, repeatable copy action. */
export function SummaryButton({ className, style, ...props }: LayoutProps) {
  return (
    <Button
      {...props}
      size="inline"
      touch
      style={{ ...style, minWidth: '14rem' }}
      className={cn('min-h-11 rounded-full px-4 py-3 text-base font-semibold', className)}
    />
  )
}
