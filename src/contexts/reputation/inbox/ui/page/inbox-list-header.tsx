import { useState, type ReactNode } from 'react'
import { ArrowDownUp, Search, Rows2, Rows4 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { SearchField } from '#/components/ui/search-field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
} from '#/components/ui/select'
import type { InboxQueue, InboxSort } from '#/contexts/reputation/public-api'
import { useIsMobile } from '#/components/hooks/use-mobile'
import { InboxFilterPopover } from './inbox-filter-popover'
import { InboxFilterSheet } from './inbox-filter-sheet'
import type { InboxListFilterValues } from './inbox-filters'
import { InboxListSearch } from './inbox-list-search'
import { IconButton } from '#/components/ui/icon-button'

type Props = Readonly<{
  /** The queue in view: it decides which filters are offered. */
  queue: InboxQueue
  queueLabel: string
  finding?: ReactNode
  scopeLabel: string
  /** Replaces the plain scope line when the scope can be changed from here. */
  scopeControl?: ReactNode
  totalCount: number
  /** What the queue holds before any search or filter; null until its count has arrived. */
  queueTotal: number | null
  searchQ: string | undefined
  filters: InboxListFilterValues
  sort: InboxSort
  /** The list is on its way: the phone sheet's results button stops quoting a count. */
  isLoading?: boolean
  onSearchChange: (q: string | undefined) => void
  onFiltersChange: (patch: Partial<InboxListFilterValues>) => void
  onSortChange: (sort: InboxSort) => void
  /** Drops the search and every filter in one navigation; the sort stays. */
  onClearFilters: () => void
  onStartSelection?: () => void
  isCompactLayout?: boolean
  compactRows?: boolean
  onCompactRowsChange?: (compact: boolean) => void
  selectionToolbar?: ReactNode
}>

type ControlsProps = Readonly<{
  rowSpacing?: ReactNode
  queue: InboxQueue
  filters: InboxListFilterValues
  sort: InboxSort
  onOpenSearch: () => void
  onFiltersChange: (patch: Partial<InboxListFilterValues>) => void
  onSortChange: (sort: InboxSort) => void
  onStartSelection?: () => void
}>

type SelectButtonProps = Readonly<{ className: string; onClick: () => void }>

function SelectButton({ className, onClick }: SelectButtonProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
      aria-label="Select items"
      onClick={onClick}
    >
      Select
    </Button>
  )
}

/**
 * Phone bar: 36px controls on the 44px bar. Sort lives in the filter sheet, so
 * nothing here needs a select trigger, which `data-[size=sm]:h-8` would pin to
 * 32px whatever a breakpoint utility says. Select is a text button, so
 * `-mr-2` (its px-2) puts the word, not the box, on the 16px gutter.
 *
 * Phone or not is `useIsMobile`'s answer, on the server as on the client, so the
 * first paint gets whichever bar that hook decides, the same way the compact
 * layout follows `useInboxCompactLayout`.
 */
function PhoneControls({
  queue,
  rowSpacing,
  filters,
  sort,
  totalCount,
  isLoading,
  onOpenSearch,
  onFiltersChange,
  onSortChange,
  onClearFilters,
  onStartSelection,
}: ControlsProps &
  Readonly<{
    totalCount: number
    isLoading: boolean
    onClearFilters: () => void
  }>) {
  return (
    <>
      <IconButton variant="ghost" size="icon" label="Search" onClick={onOpenSearch}>
        <Search />
      </IconButton>
      <InboxFilterSheet
        queue={queue}
        rowSpacing={rowSpacing}
        filters={filters}
        sort={sort}
        totalCount={totalCount}
        isLoading={isLoading}
        onFiltersChange={onFiltersChange}
        onSortChange={onSortChange}
        onClearFilters={onClearFilters}
      />
      {onStartSelection && (
        <SelectButton className="-mr-2 h-9 px-2" onClick={onStartSelection} />
      )}
    </>
  )
}

function SortReviews({
  sort,
  onSortChange,
}: Pick<ControlsProps, 'sort' | 'onSortChange'>) {
  return (
    <Select value={sort} onValueChange={(value) => onSortChange(value as InboxSort)}>
      <SelectTrigger size="sm" aria-label="Sort reviews">
        <ArrowDownUp className="size-4" aria-hidden="true" />
        <span>{sort === 'newest' ? 'Newest' : 'Oldest'}</span>
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectGroup>
          <SelectItem value="newest">Newest</SelectItem>
          <SelectItem value="oldest">Oldest</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

/**
 * The queue's name, its count and the scope under it. The name is the page's one h1 at
 * every width: on a phone the queue bar above draws it, so the heading is read, not
 * drawn.
 */
function QueueHeading({
  queueLabel,
  scopeLabel,
  scopeControl,
  totalCount,
  isLoading,
}: Readonly<
  Pick<Props, 'queueLabel' | 'scopeLabel' | 'scopeControl' | 'totalCount'> & {
    isLoading: boolean
  }
>) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="truncate text-lg font-semibold tracking-tight max-md:sr-only">
          {queueLabel}
        </h1>
        <span className="text-xs tabular-nums text-muted-foreground max-md:hidden">
          {isLoading ? <span aria-hidden="true">–</span> : totalCount}
        </span>
      </div>
      {scopeControl ?? (
        <p className="truncate text-xs text-muted-foreground max-md:text-[13px] max-md:font-medium max-md:text-foreground">
          {scopeLabel}
        </p>
      )}
    </div>
  )
}

function RowSpacing({
  isMobile,
  compact,
  onChange,
}: Readonly<{
  isMobile: boolean
  compact: boolean
  onChange: (compact: boolean) => void
}>) {
  return (
    <SegmentedControl
      aria-label="Row spacing"
      value={compact ? 'compact' : 'roomy'}
      onValueChange={(value) => onChange(value === 'compact')}
      options={[
        {
          value: 'roomy',
          label: isMobile ? 'Roomy' : '',
          accessibleLabel: 'Roomy rows',
          icon: <Rows2 className="size-4" aria-hidden />,
        },
        {
          value: 'compact',
          label: isMobile ? 'Compact' : '',
          accessibleLabel: 'Compact rows',
          icon: <Rows4 className="size-4" aria-hidden />,
        },
      ]}
    />
  )
}

type QueueHeaderProps = Props &
  Readonly<{
    heading: ReactNode
    spacing: ReactNode
  }>

function DesktopListHeader({
  heading,
  spacing,
  queue,
  sort,
  filters,
  searchQ,
  onSearchChange,
  onSortChange,
  onFiltersChange,
  onStartSelection,
}: QueueHeaderProps) {
  return (
    <header data-inbox-list-header className="shrink-0 px-4">
      <div className="flex min-w-0 items-center gap-2 border-b py-4">
        {heading}
        <SortReviews sort={sort} onSortChange={onSortChange} />
        {onStartSelection ? (
          <SelectButton className="h-8 px-2" onClick={onStartSelection} />
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-2 py-2">
        <div className="flex min-w-0 flex-1">
          <SearchField
            label="Search reviews"
            value={searchQ ?? ''}
            onValueChange={(next) => onSearchChange(next || undefined)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onSearchChange(undefined)
            }}
          />
        </div>
        <InboxFilterPopover queue={queue} value={filters} onChange={onFiltersChange} />
        {spacing}
      </div>
    </header>
  )
}

/**
 * Search and the selection toolbar take the whole header over, the drawn heading with
 * it. The page keeps its one h1 (FRAME-10), read and not drawn.
 */
const takesHeaderOver = (selectionToolbar: ReactNode, searchVisible: boolean) =>
  (selectionToolbar ?? null) !== null || searchVisible

function ListToolbar({
  heading,
  spacing,
  queueLabel,
  selectionToolbar,
  searchVisible,
  setSearchOpen,
  searchQ,
  totalCount,
  isLoading = false,
  queueTotal,
  onSearchChange,
  queue,
  filters,
  sort,
  onFiltersChange,
  onSortChange,
  onClearFilters,
  onStartSelection,
}: QueueHeaderProps &
  Readonly<{
    searchVisible: boolean
    setSearchOpen: (open: boolean) => void
  }>) {
  return (
    <header
      data-inbox-list-header
      className="flex h-14 shrink-0 items-center border-b px-3 max-md:h-11 max-md:px-4"
    >
      {takesHeaderOver(selectionToolbar, searchVisible) ? (
        <h1 className="sr-only">{queueLabel}</h1>
      ) : null}
      {selectionToolbar ??
        (searchVisible ? (
          <InboxListSearch
            value={searchQ}
            totalCount={totalCount}
            isLoading={isLoading}
            queueTotal={queueTotal}
            onChange={onSearchChange}
            onClose={() => setSearchOpen(false)}
          />
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {heading}
            <PhoneControls
              rowSpacing={spacing}
              queue={queue}
              filters={filters}
              sort={sort}
              totalCount={totalCount}
              isLoading={isLoading}
              onOpenSearch={() => setSearchOpen(true)}
              onFiltersChange={onFiltersChange}
              onSortChange={onSortChange}
              onClearFilters={onClearFilters}
              onStartSelection={onStartSelection}
            />
          </div>
        ))}
    </header>
  )
}

export function InboxListHeader(props: Props) {
  const {
    finding,
    queueLabel,
    scopeLabel,
    scopeControl,
    totalCount,
    isLoading = false,
    selectionToolbar,
    compactRows = false,
    onCompactRowsChange,
    isCompactLayout,
    onStartSelection,
  } = props
  const [searchOpen, setSearchOpen] = useState(false)
  const isMobile = useIsMobile()
  if (finding && !selectionToolbar)
    return (
      <header
        data-inbox-list-header
        className="flex flex-col items-start border-b px-4 py-2"
      >
        {finding}
        <h1 className="text-sm font-semibold">
          {queueLabel}
          {!isLoading && totalCount > 0 ? ' · ' + totalCount : ''}
        </h1>
        <p className="text-xs text-muted-foreground">{scopeLabel}</p>
      </header>
    )
  // Only the compact layout offers the Select button.
  const startSelection = isCompactLayout ? onStartSelection : undefined
  const spacing = onCompactRowsChange ? (
    <RowSpacing
      isMobile={isMobile}
      compact={compactRows}
      onChange={onCompactRowsChange}
    />
  ) : null
  const heading = (
    <QueueHeading
      queueLabel={queueLabel}
      scopeLabel={scopeLabel}
      scopeControl={scopeControl}
      totalCount={totalCount}
      isLoading={isLoading}
    />
  )
  const queueHeader = { ...props, heading, spacing, onStartSelection: startSelection }
  if (!isMobile && !selectionToolbar) return <DesktopListHeader {...queueHeader} />
  return (
    <ListToolbar
      {...queueHeader}
      searchVisible={searchOpen || props.searchQ !== undefined}
      setSearchOpen={setSearchOpen}
    />
  )
}
