// The selectable Inbox row keeps its evidence layout beside the separate bulk checkbox.
import { Star, UserRoundCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { Checkbox } from '#/components/ui/checkbox'
import { PHONE_ROW_LINE } from '#/components/ui/phone-list-card'
import { TONE_INK } from '#/components/ui/tone'
import { cn } from '#/shared/class-names/utils'
import { INBOX_BULK_LIMIT } from '#/contexts/reputation/inbox/contracts'
import type { InboxItem } from '#/contexts/reputation/public-api'
import type { InboxCurrentUser } from '../inbox-case-toolbar-props'
import type { InboxAssignmentOption } from './inbox-owner-view'
import { inboxRowView } from './inbox-list-row-view'
import { inboxRowFill, inboxRowFillEdge, inboxRowSignalTone } from './inbox-list-row-tone'
import { STAR_FILLED_CLASS } from '../inbox-detail-helpers'
import { PrivateBadge } from './inbox-kind-marker'
import { formatExactTime } from './utils'

type RowView = ReturnType<typeof inboxRowView>

/** The highest star rating that is drawn as a bad one. */
const LOW_RATING_MAX = 2

type InboxListRowProps = Readonly<{
  finding?: boolean
  item: InboxItem
  isChecked: boolean
  isActive: boolean
  selectionAtLimit: boolean
  compactRows?: boolean
  selectionMode: boolean
  allProperties: boolean
  assignmentOptions: ReadonlyArray<InboxAssignmentOption>
  currentUser?: InboxCurrentUser
  viewedUpTo: Date | null
  onToggleSelect: (id: string) => void
  onOpen: (item: InboxItem) => void
}>

function RowSelectionGutter({
  item,
  view,
  isChecked,
  selectionAtLimit,
  selectionMode,
  isTwoLineCompact,
  onToggleSelect,
}: Pick<
  InboxListRowProps,
  'item' | 'isChecked' | 'selectionAtLimit' | 'selectionMode' | 'onToggleSelect'
> &
  Readonly<{ view: RowView; isTwoLineCompact: boolean }>) {
  const selectionDisabled = selectionAtLimit && !isChecked
  const label = selectionDisabled
    ? `Select item from ${view.name} (${INBOX_BULK_LIMIT} item limit reached)`
    : `Select item from ${view.name}`
  const isSelecting = isChecked || selectionMode

  return (
    <div
      className={cn(
        'flex min-h-5 items-start justify-center pt-0.5',
        // At rest the gutter takes no width: the row text starts on the 16px
        // gutter and the new dot sits centered in the row's left padding. While
        // selecting it is a column, and on a phone the checkbox's left edge stands
        // where the text did.
        isSelecting
          ? 'relative mr-2 w-5 shrink-0 max-md:justify-start'
          : 'absolute top-3 left-0 w-4 md:z-10',
        // The star of a compact row with its property under it stands higher.
        !isSelecting && isTwoLineCompact && 'top-1.5',
      )}
    >
      {view.isNew && !isChecked && !selectionMode && (
        <span className="mt-1.5 size-2 rounded-full bg-foreground transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
          <span className="sr-only">New since your last visit</span>
        </span>
      )}
      <Checkbox
        checked={isChecked}
        disabled={selectionDisabled}
        className={cn(
          // On a phone the after: box is a 44px tap target around the 16px
          // checkbox, above the open button, whose own target there is the whole
          // row. From md the resting target stays 16px: it lies on the open
          // button, over the star, and takes no more of it than that.
          "absolute opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:z-10 max-md:after:absolute max-md:after:-inset-[15px] max-md:after:content-['']",
          // Its fill is solid in both themes, so the star does not show through.
          // On a touch screen the invisible checkbox would be a hidden tap
          // target over the row text. While selecting it stands in its own column,
          // and a finger gets the phone's target on a wide screen too. On a phone
          // that reaches the row's end (the row clips the rest), so a tap that
          // misses the box a little does not open the review.
          isSelecting
            ? "opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-[15px] pointer-coarse:after:content-[''] max-md:after:-bottom-40 max-md:pointer-coarse:after:-bottom-40"
            : 'left-4 bg-background max-md:hidden dark:bg-background pointer-coarse:hidden',
        )}
        onCheckedChange={() => onToggleSelect(item.id)}
        aria-label={label}
      />
    </div>
  )
}

function RowIdentity({ item, view }: Readonly<{ item: InboxItem; view: RowView }>) {
  const isLowRating = item.rating !== null && item.rating <= LOW_RATING_MAX
  return (
    <span
      data-inbox-row-identity
      // Never narrower than its badge and rating: the name gives way down to nothing,
      // then the property beside it, which would otherwise start on top of the rating.
      // On a phone the property goes first (`PROPERTY_SHARE`).
      className="flex h-[18px] min-w-min items-center gap-1 text-[13px] leading-[18px] max-md:h-5 max-md:gap-[5px] max-md:text-[0.90625rem] max-md:leading-5"
    >
      {/* Private feedback says so first, in the rail's words: with a rating it
          printed the same gold star and number as a review. */}
      {item.sourceType === 'feedback' && <PrivateBadge />}
      {item.rating !== null && (
        <>
          <Star
            className={cn(
              'size-3.5 shrink-0 max-md:size-4',
              isLowRating ? ['fill-current', TONE_INK.negative] : STAR_FILLED_CLASS,
            )}
            aria-hidden="true"
          />
          <span
            className={cn(
              'tabular-nums',
              isLowRating && ['font-bold', TONE_INK.negative],
            )}
          >
            {item.rating}
          </span>
        </>
      )}
      {/* In this track the name adds nothing to the least width of the line above. */}
      <span className="grid min-w-0 grid-cols-[minmax(0,max-content)]">
        <span className="truncate font-medium max-md:font-semibold">{view.name}</span>
      </span>
    </span>
  )
}

function RowSignal({ signal }: Readonly<{ signal: string }>) {
  const tone = inboxRowSignalTone(signal)
  const Icon = tone?.Icon
  return (
    <span className={cn('font-medium', tone?.ink ?? 'text-foreground')}>
      {Icon && <Icon className="mr-0.5 inline size-3" aria-hidden="true" />}
      {/* The dot has one space on each side, so the words that follow can wrap after it. */}
      {signal} ·{' '}
    </span>
  )
}

function RowSummary({ view }: Readonly<{ view: RowView }>) {
  // The fallback copy ("Rating only", "Review text is not available") prints
  // in the summary's own ink. It used to be dimmed to 70% of it, which read 2.9 to
  // 3.2:1 in the light theme and under 4.5:1 in the dark on every row fill.
  return (
    <span className="mt-1 line-clamp-2 text-[13px] leading-[18px] text-muted-foreground max-md:mt-[5px] max-md:text-sm max-md:leading-5">
      {view.signals.map((signal) => (
        <RowSignal key={signal} signal={signal} />
      ))}
      {view.content}
    </span>
  )
}

/** The date, at the row's right edge, and left of it who owns the item. */
function RowTrailing({ item, view }: Readonly<{ item: InboxItem; view: RowView }>) {
  let owner: ReactNode = null
  if (view.owner.initials) {
    owner = (
      <span
        title={view.owner.label}
        className="flex size-[18px] items-center justify-center rounded-full bg-border text-[10px] font-semibold"
      >
        {view.owner.initials}
      </span>
    )
  } else if (view.owner.isAssigned) {
    owner = (
      <UserRoundCheck className="size-4 text-muted-foreground" aria-label="Assigned" />
    )
  }

  return (
    // On a phone it lies over the open button's pad, so a pointer still finds its titles.
    <span className="ml-auto flex shrink-0 flex-row-reverse items-center gap-2 text-xs whitespace-nowrap max-md:relative max-md:text-[0.78125rem] max-md:leading-4">
      <time
        className="tabular-nums text-muted-foreground"
        dateTime={new Date(item.sourceDate).toISOString()}
        title={formatExactTime(item.sourceDate)}
      >
        {view.age}
      </time>
      {owner}
    </span>
  )
}

/**
 * On a phone the property gives way before the name, down to this width (or its own, when
 * that is less): 5rem, or what the fullest line of its kind leaves once the name has 3.5rem.
 * `clip` is no scroll container, so the flex minimum is the smaller of the two widths.
 */
const PROPERTY_SHARE = {
  review: 'max-md:w-[min(5rem,100%-12rem)]',
  // Its line also holds the "Private" badge.
  feedback: 'max-md:w-[min(5rem,100%-16.75rem)]',
} as const

function RowOpenButton({
  item,
  view,
  isActive,
  allProperties,
  ownerDescriptionId,
  compact,
  onOpen,
}: Pick<InboxListRowProps, 'item' | 'isActive' | 'allProperties' | 'onOpen'> &
  Readonly<{ view: RowView; ownerDescriptionId: string; compact: boolean }>) {
  const propertyId =
    allProperties && item.propertyName ? 'inbox-property-' + item.id : undefined
  const description = [propertyId, view.owner.isAssigned ? ownerDescriptionId : undefined]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      data-slot="picker-tile"
      type="button"
      aria-current={isActive ? 'true' : undefined}
      aria-label={view.accessibleName}
      aria-describedby={description || undefined}
      className={cn(
        'flex min-w-0 flex-1 rounded-sm text-left focus-ring',
        // On a phone its target is the whole row, edge to edge.
        'max-md:before:absolute max-md:before:inset-0',
        // From md a roomy row with one line of text is 40px of words: two more pixels
        // above and below make it a 44px target without making the row higher.
        compact ? 'min-h-11 gap-2 py-1.5' : '-my-0.5 flex-col py-0.5',
      )}
      onClick={() => onOpen(item)}
    >
      {compact ? (
        <>
          <span className="min-w-0 flex-1 self-center">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 max-w-[55%]">
                <RowIdentity item={item} view={view} />
              </span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {view.signals.map((signal) => (
                  <RowSignal key={signal} signal={signal} />
                ))}
                {view.content}
              </span>
            </span>
            {propertyId ? (
              <span
                id={propertyId}
                className="block truncate text-xs text-muted-foreground"
              >
                {item.propertyName}
              </span>
            ) : null}
          </span>
          <RowTrailing item={item} view={view} />
        </>
      ) : (
        <>
          <span className="flex h-[18px] min-w-0 items-center gap-2 max-md:h-5">
            <RowIdentity item={item} view={view} />
            {propertyId ? (
              <span
                id={propertyId}
                className={cn(
                  'max-w-[40%] min-w-0 truncate text-xs text-muted-foreground max-md:text-[0.78125rem] max-md:leading-4',
                  'max-md:min-w-auto max-md:shrink-[99999] max-md:basis-[max-content] max-md:overflow-clip',
                  PROPERTY_SHARE[item.sourceType],
                )}
              >
                {/* Under 1rem it would be a piece of a letter: then it is not drawn. */}
                <span className="max-md:block max-md:max-w-[calc((100%-1rem)*99)] max-md:truncate">
                  {item.propertyName}
                </span>
              </span>
            ) : null}
            <RowTrailing item={item} view={view} />
          </span>
          <RowSummary view={view} />
        </>
      )}
    </button>
  )
}

export function InboxListRow({
  finding,
  item,
  isChecked,
  isActive,
  compactRows = false,
  selectionAtLimit,
  selectionMode,
  allProperties,
  assignmentOptions,
  currentUser,
  viewedUpTo,
  onToggleSelect,
  onOpen,
}: InboxListRowProps) {
  const view = inboxRowView(item, { assignmentOptions, currentUser, viewedUpTo, finding })
  const ownerDescriptionId = `inbox-owner-${item.id}`
  const fill = inboxRowFill({ isActive, isChecked, isUrgent: view.isUrgent })
  const fillEdge = inboxRowFillEdge(fill)
  return (
    <div
      role="listitem"
      data-inbox-list-row={item.id}
      data-density={compactRows ? 'compact' : 'roomy'}
      data-fill={fillEdge.name}
      className={cn(
        'group relative flex overflow-hidden border-b px-4 transition-colors hover:bg-accent/40 max-md:border-b-0',
        PHONE_ROW_LINE,
        fillEdge.line,
        compactRows ? 'min-h-11 items-center' : 'py-3 max-md:py-3.5',
        // The bar of the open row is drawn over its edge: a border would move the text.
        isActive &&
          'before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary',
        fill,
      )}
    >
      <RowSelectionGutter
        item={item}
        view={view}
        isChecked={isChecked}
        selectionAtLimit={selectionAtLimit}
        selectionMode={selectionMode}
        isTwoLineCompact={compactRows && allProperties && !!item.propertyName}
        onToggleSelect={onToggleSelect}
      />
      <RowOpenButton
        compact={compactRows}
        item={item}
        view={view}
        isActive={isActive}
        allProperties={allProperties}
        ownerDescriptionId={ownerDescriptionId}
        onOpen={onOpen}
      />
      {view.owner.isAssigned && (
        <span id={ownerDescriptionId} className="sr-only">
          Assigned to {view.owner.label}
        </span>
      )}
    </div>
  )
}
