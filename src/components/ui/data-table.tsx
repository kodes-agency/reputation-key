// The list table shell. One DOM for every width, so a row's name renders once (e2e
// and Storybook compile no container queries and rely on that). Below the frame's
// own container width each row stacks as a small grid and the header row is hidden;
// from it the same markup is a table.
//
// - `layout="rows"` (default): the frame is always drawn, stacked rows divided inside.
// - `layout="cards"`: below the width each row is its own card; the frame appears with the table.
// - `layout="scroll"`: always a framed table, scrolling sideways when wider than its column.
//
// `from` is the container width the table starts at; each class is written out in
// full so Tailwind sees it. `tracks` sets the stacked grid's columns and a cell
// places itself with `col-start-*` / `row-start-*`.
//
// `<DataTableCell actions>` holds a row's actions menu. A ghost trigger has air
// around its glyph (14px at the 44px touch size below `md`, 8px at 32px from it), so
// stacked it is pulled out by that much: the dots meet the text's right edge and add
// no height. Put it in the corner of the first row (`col-start-N row-start-1`) so its
// box never covers a control below; a cell that spans rows is `actions="spanning"`.
import { createContext, use, type ComponentProps, type ReactNode } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp } from 'lucide-react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table'
import { cn } from '#/shared/class-names/utils'

/** The container widths a list of rows becomes a table at, and a list of cards does. */
export type DataTableRowsFrom = '3xl' | '4xl'
export type DataTableCardsFrom = '2xl' | '4xl'
export type DataTableLayout = 'rows' | 'cards' | 'scroll'

// Only the combinations that are used are written out: every class here is a rule
// in the stylesheet every page loads, so a width no table uses is not spelled.

/** The table and its header row, at each width the shell can start at. */
const SHELL = {
  '2xl': { table: 'block @2xl:table', header: 'hidden @2xl:table-header-group' },
  '3xl': { table: 'block @3xl:table', header: 'hidden @3xl:table-header-group' },
  '4xl': { table: 'block @4xl:table', header: 'hidden @4xl:table-header-group' },
} as const

type Recipe = Readonly<{
  /** The frame, drawn only from the width, for a list of cards. */
  frame: string
  body: string
  row: string
  cell: string
  /** What a cell of row actions adds to `cell`. */
  actions: string
}>

const ROWS = {
  '3xl': {
    frame: '',
    body: 'block @3xl:table-row-group',
    row: '@3xl:table-row @3xl:p-0',
    cell: 'p-0 @3xl:table-cell @3xl:px-4 @3xl:py-3',
    actions:
      '-my-2 -mr-3 self-center justify-self-end md:-mr-2 @3xl:px-2 @3xl:text-right',
  },
  '4xl': {
    frame: '',
    body: 'block @4xl:table-row-group',
    row: '@4xl:table-row @4xl:p-0',
    cell: 'p-0 @4xl:table-cell @4xl:px-4 @4xl:py-3',
    actions:
      '-my-2 -mr-3 self-center justify-self-end md:-mr-2 @4xl:px-2 @4xl:text-right',
  },
} as const satisfies Record<DataTableRowsFrom, Recipe>

// A card keeps its border while it is a card; the last row's divider is dropped only
// for table rows, where it would double the frame's edge. Both rules name card rows
// (`data-slot="data-table-card"`) because a section's head row is a plain `TableRow`
// with no border of its own to restore.
const CARDS = {
  '2xl': {
    frame: '@2xl:overflow-hidden @2xl:rounded-lg @2xl:border @2xl:bg-card',
    body: 'block space-y-3 pb-3 @2xl:table-row-group @2xl:space-y-0 @2xl:pb-0 [&_tr[data-slot=data-table-card]:last-child]:border @2xl:[&_tr[data-slot=data-table-card]:last-child]:border-0',
    row: '@2xl:table-row @2xl:rounded-none @2xl:border-0 @2xl:border-b @2xl:bg-transparent @2xl:p-0',
    cell: '',
    actions: '-my-2 -mr-3 self-center justify-self-end md:-mr-2 @2xl:text-right',
  },
  '4xl': {
    frame: '@4xl:overflow-hidden @4xl:rounded-lg @4xl:border @4xl:bg-card',
    body: 'block space-y-3 pb-3 @4xl:table-row-group @4xl:space-y-0 @4xl:pb-0 [&_tr[data-slot=data-table-card]:last-child]:border @4xl:[&_tr[data-slot=data-table-card]:last-child]:border-0',
    row: '@4xl:table-row @4xl:rounded-none @4xl:border-0 @4xl:border-b @4xl:bg-transparent @4xl:p-0',
    cell: '',
    actions: '-my-2 -mr-3 self-center justify-self-end md:-mr-2 @4xl:text-right',
  },
} as const satisfies Record<DataTableCardsFrom, Recipe>

/** A table that scrolls is always a table: nothing stacks, so nothing is conditional. */
const SCROLL = {
  frame: '',
  body: '',
  row: '',
  cell: 'px-4 py-3',
  actions: 'px-2 text-right',
} as const satisfies Recipe

/**
 * A menu beside several rows stands on the first one. On a phone its box starts where
 * that row does: the name there is a tap target too, as tall as the menu's trigger.
 */
const SPANNING_ACTIONS = 'self-start max-md:mt-0'

/** What marks a row of a list of cards, for the rules that treat the last card. */
const CARD_SLOT = 'data-table-card'

/** The stacked grid: one column takes the free width, the rest are as wide as they are. */
const TRACKS = {
  2: 'grid-cols-[minmax(0,1fr)_auto]',
  4: 'grid-cols-[auto_minmax(0,1fr)_auto_auto]',
} as const

/** What the parts of one table read: resolved once by the table, so no part chooses. */
type Shell = Readonly<{
  layout: DataTableLayout
  table: string
  header: string
  recipe: Recipe
}>

const ShellContext = createContext<Shell>({
  layout: 'rows',
  ...SHELL['4xl'],
  recipe: ROWS['4xl'],
})

function resolveShell(layout: DataTableLayout, from: keyof typeof SHELL): Shell {
  if (layout === 'scroll') return { layout, table: '', header: '', recipe: SCROLL }
  // The props allow only the widths each layout has a recipe for.
  const recipe =
    layout === 'cards'
      ? CARDS[from as DataTableCardsFrom]
      : ROWS[from as DataTableRowsFrom]
  return { layout, ...SHELL[from], recipe }
}

type CommonProps = Readonly<{
  /** Names the table for a screen reader: "Properties", "Members". */
  label: string
  /** A new window of data is loading and the figures shown are the previous one's. */
  busy?: boolean
  children: ReactNode
}>

type DataTableProps = CommonProps &
  (
    | Readonly<{ layout?: 'rows'; from?: DataTableRowsFrom }>
    | Readonly<{ layout: 'cards'; from?: DataTableCardsFrom }>
    | Readonly<{ layout: 'scroll'; from?: undefined }>
  )

export function DataTable({
  label,
  from = '4xl',
  layout = 'rows',
  busy = false,
  children,
}: DataTableProps) {
  const shell = resolveShell(layout, from)
  return (
    // The container and the frame are two elements: a container cannot be queried
    // by its own classes, so a frame that appears from a width is drawn by the
    // element inside the one that measures it.
    <div aria-busy={busy || undefined} className="@container">
      <div
        className={
          layout === 'cards'
            ? shell.recipe.frame
            : 'overflow-hidden rounded-lg border bg-card'
        }
      >
        <Table aria-label={label} className={shell.table || undefined}>
          <ShellContext value={shell}>{children}</ShellContext>
        </Table>
      </div>
    </div>
  )
}

/** The header row: not shown while the rows are stacked. */
export function DataTableHeader({ children }: Readonly<{ children?: ReactNode }>) {
  const { header } = use(ShellContext)
  return (
    <TableHeader className={header || undefined}>
      <TableRow className="hover:bg-transparent">{children}</TableRow>
    </TableHeader>
  )
}

type HeadProps = Omit<ComponentProps<typeof TableHead>, 'scope' | 'align'> &
  Readonly<{
    align?: 'start' | 'end'
    /** The column of row actions: named "Actions" for a screen reader, with no word on screen. */
    actions?: boolean
  }>

const HEAD = 'h-10 px-4 text-xs text-muted-foreground'

/** A header cell: the one quiet recipe. */
export function DataTableHead({
  align = 'start',
  actions = false,
  className,
  children,
  ...props
}: HeadProps) {
  return (
    <TableHead
      scope="col"
      className={cn(HEAD, align === 'end' && 'text-right', actions && 'px-2', className)}
      {...props}
    >
      {actions ? <span className="sr-only">Actions</span> : children}
    </TableHead>
  )
}

type SortHeadProps = Readonly<{
  /** The direction this column is ordered in, or null when another column is. */
  direction: 'asc' | 'desc' | null
  onSort: () => void
  align?: 'start' | 'end'
  className?: string
  children: ReactNode
}>

// Sorted, the arrow says which way; unsorted, the cue is the one every list's sort
// menu draws (`ArrowDownUp`), so a column header and the menu read as one control.
const SORT_ICON = { asc: ArrowUp, desc: ArrowDown } as const
const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const

/** A header cell that is a button ordering the table by its column. */
export function DataTableSortHead({
  direction,
  onSort,
  align = 'start',
  className,
  children,
}: SortHeadProps) {
  const Icon = direction === null ? ArrowDownUp : SORT_ICON[direction]
  return (
    <TableHead
      scope="col"
      aria-sort={direction === null ? undefined : ARIA_SORT[direction]}
      className={cn('h-10 px-4', align === 'end' && 'text-right', className)}
    >
      <button
        type="button"
        onClick={onSort}
        className={cn(
          '-mx-1 inline-flex h-8 items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-ring',
          direction !== null && 'text-foreground',
          align === 'end' && 'flex-row-reverse',
        )}
      >
        {children}
        <Icon
          className={cn('size-3.5', direction === null && 'opacity-40')}
          aria-hidden="true"
        />
      </button>
    </TableHead>
  )
}

/** One `<tbody>`; a list of cards spaces its cards, and a table of sections has several. */
export function DataTableBody({ className, ...props }: ComponentProps<typeof TableBody>) {
  const { recipe } = use(ShellContext)
  return <TableBody className={cn(recipe.body, className)} {...props} />
}

type RowProps = ComponentProps<typeof TableRow> &
  Readonly<{
    /** How many columns the stacked grid has. Not used by a table that scrolls. */
    tracks?: keyof typeof TRACKS
  }>

/** A row: a small grid while stacked (a card, in a list of cards), a table row from the width. */
export function DataTableRow({ tracks = 2, className, ...props }: RowProps) {
  const { layout, recipe } = use(ShellContext)
  const stacked =
    layout === 'scroll'
      ? undefined
      : layout === 'cards'
        ? cn('grid gap-x-2 gap-y-3 rounded-lg border bg-card p-4', TRACKS[2], recipe.row)
        : cn(
            'grid gap-x-3 gap-y-1.5 px-4 py-3.5 hover:bg-muted/40',
            TRACKS[tracks],
            recipe.row,
          )
  return (
    <TableRow
      // The body's last-card rule finds a card by this, so a head row never matches it.
      {...(layout === 'cards' ? { 'data-slot': CARD_SLOT } : {})}
      className={cn(stacked, className)}
      {...props}
    />
  )
}

type CellProps = ComponentProps<typeof TableCell> &
  Readonly<{
    /**
     * The cell holds the row's actions menu: it sits in the corner of a stacked row,
     * centered on the first line of the grid. `spanning` is for a cell with `row-span-*`.
     */
    actions?: boolean | 'spanning'
  }>

/**
 * A cell: bare while stacked (the row's grid places it), padded as a table cell from
 * the width. In a list of cards the cells are the caller's, which sets each one's
 * padding for its density.
 */
export function DataTableCell({ actions = false, className, ...props }: CellProps) {
  const { recipe } = use(ShellContext)
  return (
    <TableCell
      className={cn(
        recipe.cell,
        actions && recipe.actions,
        actions === 'spanning' && SPANNING_ACTIONS,
        className,
      )}
      {...props}
    />
  )
}
