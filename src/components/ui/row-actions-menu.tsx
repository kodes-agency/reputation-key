// The "more actions" menu of one row, card or block.
//
// - The trigger is a ghost `IconButton` named "More actions for {name}" with no
//   tooltip, because the menu it opens says what it is.
// - `triggerLabel` swaps the glyph for a word, for a menu that stands in a tool
//   row among worded buttons. The accessible name follows the same rule. With
//   `iconBelow` the glyph comes back where the row has no room for the word.
// - `destructive` marks an action the person cannot take back; `opensDialog` one
//   that asks for more first, which ends its label in an ellipsis. A link item
//   (`asChild`) spells its own ellipsis.
//
// A dialog an item opens is held by the caller, outside the menu: one mounted
// inside a menu item closes with the menu.
import type { ComponentProps, ReactNode } from 'react'
import { Ellipsis, type LucideIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MENU_COLLISION_PADDING_PX,
} from '#/components/ui/dropdown-menu'
import { IconButton, type IconButtonProps } from '#/components/ui/icon-button'
import { Button, Spinner } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'

const ELLIPSIS = '…'

/** The trigger's accessible name: one phrasing, with no colon. */
export function rowActionsLabel(name: string): string {
  return `More actions for ${name}`
}

/**
 * `default` is a control (32px from `md`, a tap target below it). `small` is for
 * a dense feed row (24px from `md`) that stays a tap target on a phone.
 */
const TRIGGER_SIZE = {
  default: { size: 'icon-sm', touch: false },
  small: { size: 'icon-xs', touch: true },
} as const

/**
 * `bar` is for the end of a phone's header bar, across from the back arrow: ghost, in the
 * arrow's ink, with its dots rather than its box on the bar's gutter. That leaves no room
 * for a focus ring around it on a phone, so there the ring is inside.
 */
const TRIGGER_LOOK = {
  ghost: { variant: 'ghost', className: 'text-muted-foreground' },
  outline: { variant: 'outline', className: undefined },
  bar: {
    variant: 'ghost',
    className: '-mr-2 max-md:-mr-3.5 max-md:focus-visible:-outline-offset-2',
  },
} as const

/** `wide` is for items that carry a second line of explanation. */
const CONTENT_WIDTH = { default: 'min-w-48', wide: 'w-72' } as const

type TriggerProps = Omit<
  IconButtonProps,
  'label' | 'children' | 'size' | 'variant' | 'tooltip' | 'asChild'
>

type Props = TriggerProps &
  Readonly<{
    /** What the menu acts on: a row's name. The trigger reads "More actions for {name}". */
    name: string
    /** `ghost` in a row; `outline` when the menu sits among outline controls; `bar` ends a header bar. */
    variant?: keyof typeof TRIGGER_LOOK
    size?: keyof typeof TRIGGER_SIZE
    /** A worded trigger (a text Button) in place of the three dots. */
    triggerLabel?: string
    /** The worded trigger is the three dots again in a container below this width. */
    iconBelow?: '@narrow'
    width?: keyof typeof CONTENT_WIDTH
    /** Runs after the menu has closed, to hand focus to something it opened. */
    onCloseAutoFocus?: ComponentProps<typeof DropdownMenuContent>['onCloseAutoFocus']
    /**
     * Control the open state, for a menu that must stay open while an item runs
     * (`RowActionsItem` `pending`) and close itself when the action settles.
     * Both or neither; left out, the menu opens and closes by itself.
     */
    open?: boolean
    onOpenChange?: (open: boolean) => void
    children: ReactNode
  }>

export function RowActionsMenu({
  name,
  variant = 'ghost',
  size = 'default',
  triggerLabel,
  iconBelow,
  width = 'default',
  onCloseAutoFocus,
  open,
  onOpenChange,
  className,
  children,
  ...trigger
}: Props) {
  const look = TRIGGER_LOOK[variant]
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      {/* The trigger is told it is disabled too: Radix opens on pointer down, which a disabled button can still receive. */}
      <DropdownMenuTrigger asChild disabled={trigger.disabled}>
        {triggerLabel === undefined ? (
          <IconButton
            {...trigger}
            {...TRIGGER_SIZE[size]}
            variant={look.variant}
            tooltip={false}
            label={rowActionsLabel(name)}
            className={cn(look.className, className)}
          >
            <Ellipsis aria-hidden="true" />
          </IconButton>
        ) : (
          <Button
            {...trigger}
            type="button"
            size="sm"
            variant={look.variant}
            iconBelow={iconBelow}
            aria-label={rowActionsLabel(name)}
            className={cn(look.className, className)}
          >
            {iconBelow === undefined ? (
              triggerLabel
            ) : (
              <>
                <Ellipsis aria-hidden="true" className="hidden @max-[23.75rem]:block" />
                <span className="@max-[23.75rem]:hidden">{triggerLabel}</span>
              </>
            )}
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={MENU_COLLISION_PADDING_PX}
        onCloseAutoFocus={onCloseAutoFocus}
        className={CONTENT_WIDTH[width]}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type ItemProps = Omit<ComponentProps<typeof DropdownMenuItem>, 'variant' | 'asChild'> &
  Readonly<{
    /** The action cannot be taken back: the red item, like a destructive confirmation. */
    destructive?: boolean
    /** The glyph before the label. Every item in a menu has one, or none does. */
    icon?: LucideIcon
    /** A second line under the label, for an item whose effect needs a sentence. */
    description?: string
    /**
     * The action is in flight: the glyph becomes the Button's spinner, the item
     * is `aria-busy` and ignores another choice. It stays `aria-disabled` rather
     * than `disabled`, so a keyboard user's focus is not dropped from the menu
     * while it runs. Not drawn for a link item (`asChild`), as with `Button`.
     */
    pending?: boolean
    /** Replaces the label while `pending`; without it the label stays. */
    pendingLabel?: string
  }> &
  (
    | Readonly<{
        /** The item is its element (a router `Link`), which writes its own label. */
        asChild: true
        opensDialog?: undefined
      }>
    | Readonly<{
        asChild?: false
        /** The item opens a dialog that asks for more first: its label ends in "…". */
        opensDialog?: boolean
      }>
  )

/**
 * An item's label with its second line: what `description` draws, exported for
 * an `asChild` item (a link), which writes its own label. The space between the
 * lines is for the accessible name: a flex column drops it from the layout, but
 * without it the name runs the two lines together where no stylesheet applies.
 */
export function RowActionsItemText({
  label,
  description,
}: Readonly<{ label: ReactNode; description: ReactNode }>) {
  return (
    <span className="flex flex-col">
      <span>{label}</span>{' '}
      <span className="text-xs text-muted-foreground">{description}</span>
    </span>
  )
}

export function RowActionsItem({
  destructive = false,
  opensDialog = false,
  icon: Icon,
  description,
  pending: isPending = false,
  pendingLabel,
  asChild = false,
  children,
  onSelect,
  ...props
}: ItemProps) {
  const pending = isPending && !asChild
  let glyph: ReactNode = null
  if (pending) glyph = <Spinner />
  else if (Icon !== undefined) glyph = <Icon aria-hidden="true" />
  const label = (
    <>
      {pending ? (pendingLabel ?? children) : children}
      {opensDialog ? ELLIPSIS : null}
    </>
  )
  return (
    <DropdownMenuItem
      asChild={asChild}
      variant={destructive ? 'destructive' : 'default'}
      // Spread only while pending: a prop set to `undefined` would also wipe the
      // `aria-disabled` Radix itself writes for a `disabled` item.
      {...(pending ? { 'aria-busy': true, 'aria-disabled': true } : {})}
      onSelect={(event) => {
        // Another choice while the action runs is not an action: the menu stays
        // open on the running item instead of closing on a click that did nothing.
        if (pending) event.preventDefault()
        else onSelect?.(event)
      }}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {glyph}
          {description === undefined ? (
            label
          ) : (
            <RowActionsItemText label={label} description={description} />
          )}
        </>
      )}
    </DropdownMenuItem>
  )
}

export const RowActionsSeparator = DropdownMenuSeparator
export const RowActionsLabel = DropdownMenuLabel
