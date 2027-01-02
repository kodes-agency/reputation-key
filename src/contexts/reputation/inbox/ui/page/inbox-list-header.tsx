import { useCallback, useRef, useState, type ReactNode, type Ref } from 'react'
import { ArrowDownUp, ListChecks, Search, Rows2, Rows4 } from 'lucide-react'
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
import { cn } from '#/shared/class-names/utils'
import { InboxFilterPopover } from './inbox-filter-popover'
import { InboxFilterSheet } from './inbox-filter-sheet'
import { countActiveInboxFilters, type InboxListFilterValues } from './inbox-filters'
import { InboxListSearch } from './inbox-list-search'
import { hasQueueBadge } from './inbox-queues'
import { IconButton } from '#/components/ui/icon-button'
import { useIsMobile } from '#/components/hooks/use-mobile'

type Props = Readonly<{
  /** The queue in view: it decides which filters are offered. */
  queue: InboxQueue
  queueLabel: string
  finding?: ReactNode
  /** The queue button, which leads the compact bar. */
  queueControl?: ReactNode
  totalCount: number
  /** What the queue holds before any search or filter; null until its count has arrived. */
  queueTotal: number | null
  searchQ: string | undefined
  filters: InboxListFilterValues
  sort: InboxSort
  /** The total is not known (on its way, or the read failed): no control quotes it. */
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

/** The props as the two headers take them. */
type HeaderProps = Props & Readonly<{ isLoading: boolean; rowSpacing: ReactNode }>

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
 * Select on the compact bar: the word, and below 360px a glyph, which leaves the queue
 * button room for its name. Both are pulled into the bar's gutter: the word by its own
 * padding, so that it ends where the rows do, the glyph's box to the edge of the screen.
 */
function CompactSelectButton({ onClick }: Pick<SelectButtonProps, 'onClick'>) {
  return (
    <>
      <SelectButton className="-mr-2 h-9 px-2 max-[360px]:hidden" onClick={onClick} />
      <IconButton
        className="-mr-3 min-[360px]:hidden"
        label="Select items"
        onClick={onClick}
      >
        <ListChecks />
      </IconButton>
    </>
  )
}

/**
 * The compact layout's controls: 44px controls on a 60px bar below md, and 36px controls
 * on a 52px bar from md. Sort lives in the filter sheet, so nothing here needs a select trigger,
 * which `data-[size=sm]:h-8` would pin to 32px whatever a breakpoint utility says.
 */
function CompactControls({
  queueControl,
  queue,
  rowSpacing,
  filters,
  sort,
  totalCount,
  isLoading,
  searchRef,
  onOpenSearch,
  onFiltersChange,
  onSortChange,
  onClearFilters,
  onStartSelection,
}: HeaderProps &
  Readonly<{ searchRef: Ref<HTMLButtonElement>; onOpenSearch: () => void }>) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      {queueControl}
      <div className="ml-auto flex shrink-0 items-center">
        <IconButton
          ref={searchRef}
          variant="ghost"
          size="icon"
          label="Search"
          onClick={onOpenSearch}
        >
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
        {onStartSelection && <CompactSelectButton onClick={onStartSelection} />}
      </div>
    </div>
  )
}

function SortReviews({ sort, onSortChange }: Pick<Props, 'sort' | 'onSortChange'>) {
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
 * The queue's name, beside the queue rail. Its count stands here only when the rail
 * does not give it: a filter or a search is on, or the rail shows the queue no number.
 */
function QueueHeading({
  queue,
  queueLabel,
  searchQ,
  filters,
  totalCount,
  isLoading,
}: Pick<
  HeaderProps,
  'queue' | 'queueLabel' | 'searchQ' | 'filters' | 'totalCount' | 'isLoading'
>) {
  const showsCount =
    !hasQueueBadge(queue) || !!searchQ || countActiveInboxFilters(filters) > 0
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <h1 className="truncate text-lg font-semibold tracking-tight">{queueLabel}</h1>
      {showsCount && (
        <span className="text-xs tabular-nums text-muted-foreground">
          {isLoading ? <span aria-hidden="true">–</span> : totalCount}
        </span>
      )}
    </div>
  )
}

/** The word in the sheet; beside the rail a glyph, named for a reader and a pointer. */
function rowSpacingName(inSheet: boolean, word: 'Roomy' | 'Compact') {
  if (inSheet) return { label: word }
  return { label: '', accessibleLabel: `${word} rows`, title: `${word} rows` }
}

function RowSpacing({
  inSheet,
  compact,
  onChange,
}: Readonly<{
  /** The filter sheet has room for the words; the header draws the glyphs alone. */
  inSheet: boolean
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
          ...rowSpacingName(inSheet, 'Roomy'),
          icon: <Rows2 className="size-4" aria-hidden />,
        },
        {
          value: 'compact',
          ...rowSpacingName(inSheet, 'Compact'),
          icon: <Rows4 className="size-4" aria-hidden />,
        },
      ]}
    />
  )
}

function DesktopListHeader({
  rowSpacing,
  queue,
  queueLabel,
  totalCount,
  isLoading,
  sort,
  filters,
  searchQ,
  onSearchChange,
  onSortChange,
  onFiltersChange,
  onStartSelection,
}: HeaderProps) {
  return (
    <header data-inbox-list-header className="shrink-0 px-4">
      <div className="flex min-w-0 items-center gap-2 border-b py-4">
        <QueueHeading
          queue={queue}
          queueLabel={queueLabel}
          searchQ={searchQ}
          filters={filters}
          totalCount={totalCount}
          isLoading={isLoading}
        />
        <SortReviews sort={sort} onSortChange={onSortChange} />
        {/* A mouse finds the box by resting on a row; a finger cannot, so it gets Select. */}
        {onStartSelection ? (
          <SelectButton
            className="hidden h-9 px-2 pointer-coarse:inline-flex"
            onClick={onStartSelection}
          />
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
        {rowSpacing}
      </div>
    </header>
  )
}

/**
 * The header as one bar: the compact layout's controls or search, and the selection
 * toolbar in every layout. On a phone it stands on the page's ground, without a line
 * under it, and starts and ends where the card of rows does. None of them draws the
 * queue's name as a heading, so the page keeps its one h1 (FRAME-10) here, read and
 * not drawn.
 */
function ListToolbar({
  queueLabel,
  isCompactLayout,
  children,
}: Pick<Props, 'queueLabel' | 'isCompactLayout'> & Readonly<{ children: ReactNode }>) {
  return (
    <header
      data-inbox-list-header
      className={cn(
        'flex shrink-0 items-center border-b',
        isCompactLayout
          ? 'h-13 px-4 max-md:h-15 max-md:border-b-0 max-md:px-3'
          : 'h-14 px-3',
      )}
    >
      <h1 className="sr-only">{queueLabel}</h1>
      {children}
    </header>
  )
}

/**
 * The compact bar's search. Closing it takes away the button that had the focus, so the
 * Search button gets the focus once it is back: that may be a navigation later, when
 * the address has lost the search too.
 */
function useSearchBar() {
  const [isOpen, setIsOpen] = useState(false)
  const returnsFocus = useRef(false)
  const searchRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !returnsFocus.current) return
    returnsFocus.current = false
    button.focus()
  }, [])
  return {
    isOpen,
    open: () => setIsOpen(true),
    close: () => {
      returnsFocus.current = true
      setIsOpen(false)
    },
    searchRef,
  }
}

export function InboxListHeader(props: Props) {
  const {
    finding,
    queueLabel,
    totalCount,
    searchQ,
    isLoading = false,
    selectionToolbar,
    compactRows = false,
    onCompactRowsChange,
    isCompactLayout = false,
  } = props
  const search = useSearchBar()
  const isMobile = useIsMobile()
  if (finding && !selectionToolbar)
    return (
      <header
        data-inbox-list-header
        className="flex flex-col items-start border-b px-4 py-2 max-md:border-b-0 max-md:px-3"
      >
        {/* On a phone the way back gives up its own padding: its arrow stands on the card's edge. */}
        <div className="flex max-md:-ml-2.5">{finding}</div>
        <h1 className="text-sm font-semibold">
          {queueLabel}
          {!isLoading && totalCount > 0 ? ' · ' + totalCount : ''}
        </h1>
      </header>
    )
  // A phone always draws roomy rows, so it is offered no choice.
  const rowSpacing =
    onCompactRowsChange && !isMobile ? (
      <RowSpacing
        inSheet={isCompactLayout}
        compact={compactRows}
        onChange={onCompactRowsChange}
      />
    ) : null
  const headerProps = { ...props, isLoading, rowSpacing }
  if (!isCompactLayout && !selectionToolbar) return <DesktopListHeader {...headerProps} />
  const compactBar =
    search.isOpen || searchQ !== undefined ? (
      <InboxListSearch
        value={searchQ}
        totalCount={totalCount}
        isLoading={isLoading}
        queueTotal={props.queueTotal}
        onChange={props.onSearchChange}
        onClose={search.close}
      />
    ) : (
      <CompactControls
        {...headerProps}
        searchRef={search.searchRef}
        onOpenSearch={search.open}
      />
    )
  return (
    <ListToolbar queueLabel={queueLabel} isCompactLayout={isCompactLayout}>
      {selectionToolbar ?? compactBar}
    </ListToolbar>
  )
}
