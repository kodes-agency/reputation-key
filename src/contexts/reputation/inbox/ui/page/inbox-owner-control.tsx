import { ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Fact } from '#/components/ui/fact'
import { OwnerDisc } from '#/components/ui/owner-disc'
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { cn } from '#/shared/class-names/utils'
import { usePermissions } from '#/shared/hooks/usePermissions'
import type { ReactNode } from 'react'
import type { Permission } from '#/shared/domain/permissions'
import type { SourceType } from '#/contexts/reputation/public-api'
import {
  resolveInboxOwner,
  type InboxAssignmentOption,
  type InboxOwnerView,
} from './inbox-owner-view'
// The viewer has ONE definition for the whole pane, in the pure selector module
// every surface above this control already imports from; see its comment.
import type { InboxCurrentUser } from '../inbox-case-toolbar-props'
import { CaseMenu, type CasePart } from '../inbox-case-member'
import { CaseActionLabel, CaseFactMark, CaseSpareGlyph } from '../inbox-case-phone-layout'

/**
 * Mirror of `SOURCE_HANDLE_PERMISSION` in
 * `contexts/reputation/inbox/inbox-access.server.ts`: every command that acts on an
 * item — assigning, reopening, escalating it — is `inbox.write` **and** the owning
 * context's handle permission, so `inbox.write` alone is not a licence to
 * touch private feedback. Shared with the case toolbar so the two gates cannot
 * drift, and `satisfies` keeps the record total: a third source type fails the
 * build here rather than silently defaulting open.
 */
export const INBOX_SOURCE_HANDLE_PERMISSION = {
  review: 'review.read',
  feedback: 'feedback.handle',
} as const satisfies Readonly<Record<SourceType, Permission>>

type AssignmentChoice = Readonly<{
  /** `null` releases the item. */
  userId: string | null
  label: string
  isCurrent: boolean
}>

/** What the control shows for the holder: the words, and the mark. */
type Props = Readonly<{
  assignedTo: string | null
  /** Decides the second half of the server's handle gate, with `inbox.write`. */
  sourceType: SourceType
  assignmentOptions: ReadonlyArray<InboxAssignmentOption>
  currentUser?: InboxCurrentUser
  isPending: boolean
  onAssign: (assignedToUserId: string | null) => void
  part?: CasePart
}>

/**
 * The item carries an opaque user id and no name; the detail payload adds
 * none. Resolve through the viewer, then the option list, then a neutral
 * placeholder — a raw id is never rendered, as a label OR as initials.
 *
 * Initials come from a PERSON's name, never from the label: the placeholder
 * `Assigned` would otherwise draw an `A` for someone who is not called that,
 * and `You` a `Y`. So the two fallbacks (`Unassigned`, `Assigned`) carry no
 * initials and the control draws the person glyph.
 *
 * For the viewer, the session name wins and the directory name is the
 * fallback — the member directory can exclude the viewer (see `buildChoices`),
 * and the session can lack a name, but rarely both. A blank directory name is
 * treated as unresolvable: it would otherwise render an empty label and an
 * accessible name of `Assignment: `.
 */
/**
 * `assign-inbox-item.server.ts` lets `inbox.write` claim an item that is unassigned or
 * already theirs and release one they hold, and nothing else; every wider move
 * — including stealing an item held by someone else to assign it to yourself —
 * needs `inbox.manage`.
 *
 * The caller reaches this function only once the source conjunct has passed —
 * `assign-inbox-item.server.ts:52` runs `canHandleInboxSource` after its write check,
 * so a custom role holding `inbox.write` and only `feedback.read` may read a
 * private-feedback item but not assign it. Within that envelope the menu
 * offers exactly what the caller may do, so the server never has to refuse a
 * choice this control presented. An empty list means a static fact rather
 * than an empty menu.
 */
function buildChoices(
  assignedTo: string | null,
  assignmentOptions: ReadonlyArray<InboxAssignmentOption>,
  canManage: boolean,
  currentUserId?: string,
): ReadonlyArray<AssignmentChoice> {
  const holdsIt = currentUserId !== undefined && assignedTo === currentUserId
  const release: AssignmentChoice = {
    userId: null,
    label: 'Unassign',
    isCurrent: false,
  }

  if (!canManage) {
    if (holdsIt) return [release]
    if (assignedTo === null && currentUserId !== undefined) {
      return [{ userId: currentUserId, label: 'Assign to me', isCurrent: false }]
    }
    return []
  }

  // Candidates are drawn from the member directory, which can exclude the
  // viewer (or be empty); without this the only manager on a small account
  // could assign everyone but themselves.
  const self: ReadonlyArray<AssignmentChoice> =
    currentUserId !== undefined &&
    !holdsIt &&
    !assignmentOptions.some((option) => option.userId === currentUserId)
      ? [{ userId: currentUserId, label: 'Assign to me', isCurrent: false }]
      : []
  const listed = assignmentOptions.map((option) => ({
    userId: option.userId,
    label: option.name,
    isCurrent: option.userId === assignedTo,
  }))

  // Releasing an already-unassigned item is a no-op the server short-circuits.
  return assignedTo === null ? [...self, ...listed] : [...self, ...listed, release]
}

/*
 * Geometry. From `md` a control is an outlined 32 px button inside ONE
 * `ButtonGroup`, and the group owns the corner radii of its members
 * (`ui/button-group.tsx:12` squares every inner edge and drops the doubled
 * left border). So neither look sets a radius or a pill shape of its own: the
 * member keeps `Button`'s default `rounded-md` and the group squares it. That
 * also means this component must render exactly ONE element — the group's
 * `[&>*]` selectors only reach direct children, and Radix's `DropdownMenu`
 * root renders no DOM, so the trigger `Button` is that child.
 *
 * On a phone the TRIGGER is one of three equal buttons: the short word (`phoneLabel`)
 * beside its mark, cut where the button ends, and no chevron. The FACT prints the whole
 * label at every width (see `Fact`), and in the phone's line of facts it wraps instead of
 * being cut.
 *
 * `max-w-40 truncate` caps a long directory name at 160 px in the group so one person
 * cannot push the reply-due fact off the toolbar; the full name stays in
 * the accessible name.
 *
 * In the group the trigger is also the member that gives when the group is wider
 * than the toolbar (the detail pane is 424 px of toolbar at its narrowest, and an
 * escalated, Urgent item needs more): a name is the one thing in the row that
 * still reads when cut short, because the disc says who and the accessible name
 * is the whole of it, while the status word must print whole. `md:flex-1` makes
 * the trigger take what room is LEFT rather than keep its own width, down to
 * `md:min-w-18` (the disc, the chevron and their padding), and only then does the
 * status truncate. A plain `shrink` would split a shortage between the owner and
 * the status in proportion to their widths, and `Open` would lose a few pixels
 * and print `Op…`.
 */
const NAME_CLASS = 'max-w-40 truncate'

/**
 * The trigger's word on a phone: the move when nobody has the item, and the
 * first name of whoever does (`You` and `Assigned` are one word already).
 */
function phoneLabel({ isAssigned, label }: InboxOwnerView): string {
  return isAssigned ? label.replace(/\s.*$/su, '') : 'Assign'
}

/**
 * The disc's own classes for the trigger (`OwnerDisc`, in `ui/`, owns the tones:
 * purple is interactive-only, so only the trigger's disc is accent). The
 * outline button's `hover:bg-accent` is the same fill as the accent disc's
 * ground, which would swallow the disc on hover; `group-hover/owner:bg-background`
 * keeps the disc a disc. The group is NAMED because a bare `group-hover` matches
 * ANY hovered `.group` ancestor, so a row or panel above the pane could repaint
 * the disc from a hover nowhere near it. Both tones pull 2 px left from `md` up.
 */
const DISC_CLASS = {
  control: 'md:-ml-0.5 group-hover/owner:bg-background',
  fact: 'md:-ml-0.5',
} as const

/**
 * The holder's mark: a 20 px initials disc (18 px in a `line`), or a person glyph. The
 * glyph says WHETHER someone holds the item even when no name can be found for them —
 * `UserRound` for nobody, `UserRoundCheck` for a holder the directory cannot
 * name (a Member has no `member.list`, so every colleague's item resolves to
 * `Assigned`) or a viewer with no session name. On a phone `Assign` and
 * `Assigned` are two letters apart, so the two glyphs are what tells an item a
 * colleague holds from one that is free to claim.
 */
function OwnerMark({
  owner,
  tone,
  size,
}: Readonly<{
  owner: InboxOwnerView
  tone: keyof typeof DISC_CLASS
  size?: 'line'
}>): ReactNode {
  return (
    <OwnerDisc
      initials={owner.initials}
      isAssigned={owner.isAssigned}
      size={size}
      tone={tone === 'control' ? 'accent' : 'neutral'}
      className={DISC_CLASS[tone]}
    />
  )
}

/**
 * The phone button's mark and word. A name is cut where the button ends; `Assign` and
 * `Assigned` never are, and `Assigned`, which needs the whole of a narrow button, leaves
 * out the glyph that says the same.
 */
function PhoneOwnerLabel({ owner }: Readonly<{ owner: InboxOwnerView }>) {
  const mark = <OwnerMark owner={owner} tone="control" />
  const isNamed = owner.initials !== null
  return (
    <CaseActionLabel>
      {owner.isAssigned && !isNamed ? <CaseSpareGlyph>{mark}</CaseSpareGlyph> : mark}
      <span className={isNamed ? 'min-w-0 truncate' : 'shrink-0'}>
        {phoneLabel(owner)}
      </span>
    </CaseActionLabel>
  )
}

/**
 * Owner member of the case toolbar: who holds the item, and the moves available. The
 * toolbar composes it; it draws no group of its own.
 */
export function InboxOwnerControl({
  assignedTo,
  sourceType,
  assignmentOptions,
  currentUser,
  isPending,
  onAssign,
  part,
}: Props) {
  const { can } = usePermissions()
  const owner = resolveInboxOwner(assignedTo, assignmentOptions, currentUser)
  const canHandle = can('inbox.write') && can(INBOX_SOURCE_HANDLE_PERMISSION[sourceType])
  const choices = canHandle
    ? buildChoices(assignedTo, assignmentOptions, can('inbox.manage'), currentUser?.id)
    : []

  // A caller with no move gets a fact, not an empty menu (contract,
  // "Permission pairs") — and a fact is text, not a box: the same `Fact` an
  // open item's status uses.
  if (choices.length === 0) {
    if (part === 'action') return null
    if (part === 'fact') {
      return (
        <Fact className="items-start">
          <CaseFactMark>
            <OwnerMark owner={owner} tone="fact" size="line" />
          </CaseFactMark>
          <span className="min-w-0">{owner.label}</span>
        </Fact>
      )
    }
    return (
      <Fact>
        <OwnerMark owner={owner} tone="fact" />
        <span className={NAME_CLASS}>{owner.label}</span>
      </Fact>
    )
  }
  if (part === 'fact') return null

  const trigger = {
    size: 'sm',
    disabled: isPending,
    'aria-label': `Assignment: ${owner.label}`,
  } as const

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {part === 'action' ? (
          // A word makes the button as wide as it needs. A name is cut instead, down to its
          // first letter and the ellipsis.
          <Button
            {...trigger}
            variant="raised"
            className={cn('group/owner', owner.initials !== null && 'min-w-15')}
          >
            <PhoneOwnerLabel owner={owner} />
          </Button>
        ) : (
          <Button
            {...trigger}
            variant="outline"
            className="group/owner md:min-w-18 md:flex-1"
          >
            <OwnerMark owner={owner} tone="control" />
            <span className={NAME_CLASS}>{owner.label}</span>
            <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <CaseMenu>
        {choices.map((choice) => (
          // A menu ITEM is 44 px below `md` whatever it opens from: items stack edge to
          // edge with no gap between neighbours.
          <DropdownMenuItem
            key={choice.userId ?? 'release'}
            aria-current={choice.isCurrent ? 'true' : undefined}
            onSelect={() => onAssign(choice.userId)}
          >
            {choice.label}
            {choice.isCurrent && (
              <span className="ml-auto text-xs text-muted-foreground">Assigned</span>
            )}
          </DropdownMenuItem>
        ))}
      </CaseMenu>
    </DropdownMenu>
  )
}
