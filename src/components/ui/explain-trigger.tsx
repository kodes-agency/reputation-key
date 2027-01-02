import * as React from 'react'
import { Info } from 'lucide-react'

import { cn } from '#/shared/class-names/utils'
import { IconButton } from '#/components/ui/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '#/components/ui/popover'
import { PHONE_TOUCH_PAD } from './touch-pad'

/**
 * The cue that text explains itself when asked: a dotted underline in the text's own
 * colour. Text that is interactive without being a link wears this line everywhere. A
 * caller adds only what is its own, such as a solid line while open.
 */
export const EXPLAIN_UNDERLINE =
  'underline decoration-dotted decoration-from-font underline-offset-4'

/**
 * The trigger of an explanation: a real button with the cue, the help cursor and the
 * shared focus ring. A Popover rather than a hover Tooltip on purpose: the explanation
 * has to be reachable by keyboard and on a phone. A trigger that is not plain text
 * draws its own box and puts `EXPLAIN_UNDERLINE` on the words.
 */
function ExplainTrigger({
  className,
  touch = false,
  ...props
}: React.ComponentProps<typeof PopoverTrigger> & { touch?: boolean }) {
  return (
    <PopoverTrigger
      data-slot="explain-trigger"
      className={cn(
        'cursor-help rounded focus-ring',
        EXPLAIN_UNDERLINE,
        // Set in a sentence it keeps the line's own box and wears a 44 px pad on a
        // phone; `touch` is for one that stands on its own.
        touch
          ? 'max-md:min-h-(--control-touch) max-md:min-w-(--control-touch)'
          : PHONE_TOUCH_PAD,
        className,
      )}
      {...props}
    />
  )
}

/** Time a mouse has to cross from the (i) to its text before it closes. */
const HOVER_CLOSE_MS = 150

const keepFocus = (event: Event) => event.preventDefault()

/**
 * An (i) beside a control, saying what the control will do. A mouse or a keyboard
 * focus opens it for as long as it stays; a tap or a press pins it open. The words
 * are always in the document as the button's description, so a screen reader needs
 * no popup.
 */
function ExplainInfo({
  label,
  descriptionId,
  children,
}: Readonly<{
  label: string
  descriptionId: string
  children: React.ReactNode
}>) {
  const [open, setOpen] = React.useState(false)
  const pinned = React.useRef(false)
  const closing = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const content = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => () => clearTimeout(closing.current), [])
  const show = (next: boolean) => {
    clearTimeout(closing.current)
    if (!next) pinned.current = false
    setOpen(next)
  }
  const enter = (event: React.PointerEvent) => {
    if (event.pointerType === 'mouse') show(true)
  }
  const leave = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse' || pinned.current) return
    clearTimeout(closing.current)
    closing.current = setTimeout(() => setOpen(false), HOVER_CLOSE_MS)
  }

  return (
    <>
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <IconButton
            size="icon-sm"
            label={label}
            aria-describedby={descriptionId}
            onPointerEnter={enter}
            onPointerLeave={leave}
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible')) show(true)
            }}
            onBlur={(event) => {
              // A press on the text itself moves the focus into it.
              if (!content.current?.contains(event.relatedTarget)) show(false)
            }}
            onClick={(event) => {
              // Radix would close what hover or focus has just opened.
              event.preventDefault()
              const pin = !pinned.current
              show(pin)
              pinned.current = pin
            }}
          >
            <Info aria-hidden="true" />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent
          ref={content}
          aria-label={label}
          side="top"
          align="start"
          className="max-w-xs text-sm"
          onPointerEnter={enter}
          onPointerLeave={leave}
          // Opening and closing never take the focus from where the person is.
          onOpenAutoFocus={keepFocus}
          onCloseAutoFocus={keepFocus}
        >
          {children}
        </PopoverContent>
      </Popover>
      <span id={descriptionId} className="sr-only">
        {children}
      </span>
    </>
  )
}

export { ExplainInfo, ExplainTrigger }
