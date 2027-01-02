import { useEffect, useState, type ComponentProps } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Fact } from '#/components/ui/fact'
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { TONE_INK } from '#/components/ui/tone'
import { cn } from '#/shared/class-names/utils'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { INBOX_PRIORITY_LEVELS } from '#/contexts/reputation/inbox/contracts'
import type { InboxItem, InboxPriority } from '#/contexts/reputation/public-api'
import type { InboxCurrentUser, InboxPriorityMenuBox } from '../inbox-case-toolbar-props'
import { CaseMenu, type CasePart } from '../inbox-case-member'
import { CaseActionLabel } from '../inbox-case-phone-layout'
import { INBOX_SOURCE_HANDLE_PERMISSION } from './inbox-owner-control'
import type { InboxAssignmentOption } from './inbox-owner-view'
import { InboxPriorityGlyph } from './inbox-priority-glyph'
import {
  PRIORITY_WORD,
  presentInboxPriority,
  type InboxPriorityView,
} from './inbox-priority-view'

type Props = Readonly<{
  item: Pick<
    InboxItem,
    'sourceType' | 'managerPriority' | 'managerPrioritySetBy' | 'managerPrioritySetAt'
  >
  /** The review's current AI attention; null for feedback, none, or AI off. */
  suggestion: InboxPriority | null
  assignmentOptions: ReadonlyArray<InboxAssignmentOption>
  currentUser?: InboxCurrentUser
  isPending: boolean
  onSetPriority: (priority: InboxPriority | null) => void
  /** Filled with this menu's opener while it is mounted, for the `p` shortcut. */
  menuRef?: InboxPriorityMenuBox
  /** Fixes the source line's age; stories and tests pass it. */
  now?: Date
  part?: CasePart
}>

/**
 * Urgent prints in the negative tone (the #857 red), Not set recedes to the
 * muted ink, and every other level keeps the toolbar's own ink. Applied to the
 * glyph and the word rather than the button, so the outline button's hover ink
 * cannot take the red away.
 */
function inkFor(level: InboxPriority | null): string | undefined {
  if (level === 'urgent') return TONE_INK.negative
  return level === null ? TONE_INK.neutral : undefined
}

/**
 * A viewer without the command sees a level only when it asks for attention:
 * Urgent or High as a box-less fact (copy C-11). Medium, Low and Not set print
 * nothing, as an item with no escalation prints no escalation fact.
 */
function PriorityFact({ view }: Readonly<{ view: InboxPriorityView }>) {
  if (!view.keepsWordWhenNarrow) return null
  return (
    <Fact className={cn('shrink-0', inkFor(view.level))}>
      <InboxPriorityGlyph level={view.level} className="size-3.5" />
      <span className="sr-only">Priority: </span>
      {view.word}
    </Fact>
  )
}

/**
 * The menu, top to bottom (plan §3.1): the label, one muted line saying where
 * the level comes from, the four levels as radios, and — only while a person
 * has set one — the way back. The check mark shows a level a PERSON set only;
 * the AI's level carries a trailing "Suggested", as the owner menu tags who
 * holds the item. Typeahead reaches every row by its first letter: U, H, M, L,
 * then B ("Back to suggestion") or R ("Remove priority").
 */
function PriorityMenuItems({
  view,
  onSetPriority,
}: Readonly<{
  view: InboxPriorityView
  onSetPriority: (priority: InboxPriority | null) => void
}>) {
  return (
    <>
      <DropdownMenuLabel>Priority</DropdownMenuLabel>
      <DropdownMenuLabel className="pt-0 text-xs font-normal text-muted-foreground">
        {view.sourceLine}
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={view.setLevel ?? ''}
        // A radio item selects on its checked value too: picking the level
        // already set must not send a command.
        onValueChange={(next) => {
          if (next !== view.setLevel) onSetPriority(next as InboxPriority)
        }}
      >
        {INBOX_PRIORITY_LEVELS.map((level) => (
          <DropdownMenuRadioItem
            key={level}
            value={level}
            textValue={PRIORITY_WORD[level]}
          >
            <InboxPriorityGlyph level={level} className={cn('size-4', inkFor(level))} />
            {PRIORITY_WORD[level]}
            {level === view.suggestion && (
              <span className="ml-auto text-xs text-muted-foreground">Suggested</span>
            )}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {view.resetLabel !== null && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onSetPriority(null)}>
            {view.resetLabel}
          </DropdownMenuItem>
        </>
      )}
    </>
  )
}

/**
 * The button that opens the menu: one of a phone's three, or a member of the group. The
 * menu adds its own props and ref to it, and they all go on to the Button.
 */
function PriorityTrigger({
  view,
  part,
  ...trigger
}: Readonly<{ view: InboxPriorityView; part?: CasePart }> &
  Pick<ComponentProps<typeof Button>, 'disabled'>) {
  const ink = inkFor(view.level)
  const glyph = <InboxPriorityGlyph level={view.level} className={cn('size-4', ink)} />
  const suggested = view.isSuggested && (
    <span className="text-xs font-normal text-muted-foreground @max-lg:sr-only">
      Suggested
    </span>
  )
  if (part === 'action') {
    return (
      <Button {...trigger} size="sm" variant="raised" aria-label={view.accessibleName}>
        <CaseActionLabel>
          {glyph}
          <span className={view.level === null ? undefined : ink}>{view.word}</span>
          {suggested}
        </CaseActionLabel>
      </Button>
    )
  }
  return (
    <Button
      {...trigger}
      size="sm"
      variant="outline"
      iconBelow={view.keepsWordWhenNarrow ? undefined : '@lg'}
      aria-label={view.accessibleName}
    >
      {glyph}
      <span className={cn(ink, !view.keepsWordWhenNarrow && '@max-lg:sr-only')}>
        {view.word}
      </span>
      {suggested}
      <ChevronDown className="size-3.5 opacity-60 @max-lg:hidden" aria-hidden="true" />
    </Button>
  )
}

/**
 * The priority member of the case toolbar, between the owner
 * and the escalation (owner P-8): the level a manager sees and the one control
 * that changes it. A pick saves at once; picking the suggested level stores it
 * as the manager's own (there is no "Accept"). Priority and Escalate stay
 * independent, so this member wears signal bars and Escalate keeps its flag.
 *
 * The gate copies Escalate's exactly: `inbox.write`, the source's handle
 * permission and `inbox.manage` (`inbox-detail-manager-actions.tsx`).
 *
 * Geometry. One element, like the owner control: Radix's root draws no DOM, so
 * the trigger `Button` is the group's direct child. It sizes itself by the room
 * the TOOLBAR has (the section is the `@container`), not by the window, because a
 * pane's width is not the window's: the detail pane is 472 px at its narrowest,
 * which is a 1280 px laptop with the app sidebar open, and 424 px inside the
 * toolbar's padding. With Priority in full, an owner with a long name makes the
 * group 57 + 226 + 108 + 95 = 486 px there, and the status, then the only member
 * built to give, was squeezed to its dot.
 *
 * So below 32rem (`@max-lg:`) Urgent and High keep their word, because the word is
 * the signal, and drop the chevron and the "Suggested" tag; Medium, Low and Not
 * set become a glyph square (`iconBelow="@lg"`), the word kept for a screen
 * reader. It is a square only in a narrow pane from `md`, and a word on every
 * phone, where it is the middle one of three equal buttons: bars alone do not
 * say what they are. With no level the word keeps the button's own ink there
 * and only the bars are grey, so the control does not look switched off. From
 * 32rem up the control is whole: the word, "Suggested" and the chevron, 32rem
 * being the first width at which the busiest everyday row (a closed review held
 * by a named colleague with a suggested High, 508 px) fits without cutting a
 * name. Whoever changes `@lg` changes the three `@max-lg:` above with it.
 */
export function InboxPriorityControl({
  item,
  suggestion,
  assignmentOptions,
  currentUser,
  isPending,
  onSetPriority,
  menuRef,
  now,
  part,
}: Props) {
  const { can } = usePermissions()
  const [open, setOpen] = useState(false)
  const canCommand =
    can('inbox.write') &&
    can(INBOX_SOURCE_HANDLE_PERMISSION[item.sourceType]) &&
    can('inbox.manage')

  const hasMenu = canCommand && part !== 'fact'
  useEffect(() => {
    if (!menuRef || !hasMenu) return undefined
    const openMenu = () => setOpen(true)
    menuRef.current = openMenu
    return () => {
      if (menuRef.current === openMenu) menuRef.current = null
    }
  }, [menuRef, hasMenu])

  const view = presentInboxPriority({
    item,
    suggestion,
    assignmentOptions,
    currentUser,
    now,
  })
  if (!canCommand) return part === 'action' ? null : <PriorityFact view={view} />
  if (!hasMenu) return null

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <PriorityTrigger view={view} part={part} disabled={isPending} />
      </DropdownMenuTrigger>
      <CaseMenu className="min-w-52">
        <PriorityMenuItems view={view} onSetPriority={onSetPriority} />
      </CaseMenu>
    </DropdownMenu>
  )
}
