// The selectable Inbox row keeps its evidence layout beside the separate bulk checkbox.
import { Star, UserRoundCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { Checkbox } from '#/components/ui/checkbox'
import { cn } from '#/shared/class-names/utils'
import { INBOX_BULK_LIMIT } from '#/contexts/reputation/inbox/contracts'
import type { InboxItem } from '#/contexts/reputation/public-api'
import type { InboxCurrentUser } from '../inbox-case-toolbar-props'
import type { InboxAssignmentOption } from './inbox-owner-view'
import { inboxRowView } from './inbox-list-row-view'
import { inboxRowFill, inboxRowSignalTone } from './inbox-list-row-tone'
import { STAR_FILLED_CLASS } from '../inbox-detail-helpers'
import { PrivateBadge } from './inbox-kind-marker'
import { formatExactTime } from './utils'

type RowView = ReturnType<typeof inboxRowView>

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
  onToggleSelect,
}: Pick<
  InboxListRowProps,
  'item' | 'isChecked' | 'selectionAtLimit' | 'selectionMode' | 'onToggleSelect'
> &
  Readonly<{ view: RowView }>) {
  const selectionDisabled = selectionAtLimit && !isChecked
  const label = selectionDisabled
    ? `Select item from ${view.name} (${INBOX_BULK_LIMIT} item limit reached)`
    : `Select item from ${view.name}`
  const isSelecting = isChecked || selectionMode

  return (
    <div
      className={cn(
        'relative mr-2 flex min-h-5 w-5 shrink-0 items-start justify-center pt-0.5',
        // Phones select through the header's Select button, so at rest the
        // gutter takes no width: the row text starts on the 16px gutter and the
        // new dot sits centred in the row's left padding (row top padding 12px).
        // While selecting, the checkbox's left edge sits on x=16, like the
        // bulk bar's select-all.
        isSelecting
          ? 'max-md:justify-start'
          : 'max-md:absolute max-md:top-3 max-md:left-0 max-md:mr-0 max-md:w-4',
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
          // checkbox. From md it is not wanted: desktop keeps the 16px target
          // so it cannot overlap the open button beside it.
          "absolute opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:after:absolute max-md:after:-inset-[15px] max-md:after:content-['']",
          // On a touch screen the invisible checkbox would be a hidden tap
          // target over the row text.
          isSelecting ? 'opacity-100' : 'max-md:hidden',
        )}
        onCheckedChange={() => onToggleSelect(item.id)}
        aria-label={label}
      />
    </div>
  )
}

function RowIdentity({ item, view }: Readonly<{ item: InboxItem; view: RowView }>) {
  return (
    <span
      data-inbox-row-identity
      className="flex h-[18px] min-w-0 items-center gap-1 text-[13px] leading-[18px]"
    >
      {/* Private feedback says so first, in the rail's words: with a rating it
          printed the same gold star and number as a review. */}
      {item.sourceType === 'feedback' && <PrivateBadge />}
      {item.rating !== null && (
        <>
          <Star className={`size-3.5 shrink-0 ${STAR_FILLED_CLASS}`} aria-hidden="true" />
          <span className="tabular-nums">{item.rating}</span>
        </>
      )}
      <span className="min-w-0 truncate font-medium">{view.name}</span>
    </span>
  )
}

function RowSignal({ signal }: Readonly<{ signal: string }>) {
  const tone = inboxRowSignalTone(signal)
  const Icon = tone?.Icon
  return (
    <span className={cn('mr-1.5 font-medium', tone?.ink ?? 'text-foreground')}>
      {Icon && <Icon className="mr-0.5 inline size-3" aria-hidden="true" />}
      {signal} ·
    </span>
  )
}

function RowSummary({ view }: Readonly<{ view: RowView }>) {
  // The fallback copy ("Rating only — …", "Content unavailable") prints in the
  // summary's own ink. It used to be dimmed to 70% of it, which read 2.9 to
  // 3.2:1 in the light theme and under 4.5:1 in the dark on every row fill.
  return (
    <span className="mt-1 line-clamp-2 h-9 text-[13px] leading-[18px] text-muted-foreground">
      {view.signals.map((signal) => (
        <RowSignal key={signal} signal={signal} />
      ))}
      {view.content}
    </span>
  )
}

function RowTrailing({
  item,
  view,
  compact,
}: Readonly<{ item: InboxItem; view: RowView; compact: boolean }>) {
  let owner: ReactNode = compact ? null : <span className="size-5" />
  if (view.owner.initials) {
    owner = (
      <span
        title={view.owner.label}
        className="flex size-5 items-center justify-center rounded-full bg-border text-[10px] font-semibold"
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
    <span
      className={cn(
        'flex shrink-0 text-xs',
        compact
          ? 'flex-row-reverse items-center gap-2'
          : 'w-11 flex-col items-end justify-between',
      )}
    >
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
        'flex min-w-0 flex-1 gap-2 rounded-sm text-left focus-ring',
        compact && 'min-h-11 py-1.5',
      )}
      onClick={() => onOpen(item)}
    >
      {compact ? (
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
      ) : (
        <span className="min-w-0 flex-1">
          <RowIdentity item={item} view={view} />
          {propertyId ? (
            <span
              id={propertyId}
              className="mt-1 block truncate text-xs text-muted-foreground"
            >
              {item.propertyName}
            </span>
          ) : null}
          <RowSummary view={view} />
        </span>
      )}
      <RowTrailing item={item} view={view} compact={compact} />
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
  return (
    <div
      role="listitem"
      data-inbox-list-row={item.id}
      data-density={compactRows ? 'compact' : 'roomy'}
      className={cn(
        'group relative flex overflow-hidden border-b px-3 transition-colors hover:bg-accent/40 max-md:px-4',
        compactRows ? 'min-h-11 items-center' : 'min-h-[78px] py-3',
        isActive && 'border-l-2 border-l-primary',
        inboxRowFill({ isActive, isChecked, isUrgent: view.isUrgent }),
      )}
    >
      <RowSelectionGutter
        item={item}
        view={view}
        isChecked={isChecked}
        selectionAtLimit={selectionAtLimit}
        selectionMode={selectionMode}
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
