import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { StatusBadge } from '#/components/ui/status-badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table'
import { TONE_INK } from '#/components/ui/tone'
import { cn } from '#/shared/class-names/utils'
import type { resultsComparison } from './portal-goal-results-grid-view'

type Comparison = ReturnType<typeof resultsComparison>
type Cell = Comparison['rows'][number]['cells'][number]

export function ResultsWindow({
  comparison,
  move,
}: Readonly<{
  comparison: Comparison
  move: (key: string) => void
}>) {
  return (
    <div role="group" aria-label="Months compared" className="flex items-center gap-2">
      <Button
        type="button"
        aria-label="Earlier month"
        size="icon"
        variant="outline"
        disabled={!comparison.previous}
        onClick={() => {
          if (comparison.previous) move(comparison.previous)
        }}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <span aria-live="polite" className="text-sm font-medium tabular-nums">
        {comparison.label}
      </span>
      <Button
        type="button"
        aria-label="Later month"
        size="icon"
        variant="outline"
        disabled={!comparison.next}
        onClick={() => {
          if (comparison.next) move(comparison.next)
        }}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  )
}

function MonthStatus({ cell }: Readonly<{ cell: Cell }>) {
  if (!cell) return null
  const { verdict } = cell
  const tone =
    verdict.kind === 'met' ? 'positive' : verdict.kind === 'missed' ? 'warn' : 'neutral'
  return <StatusBadge wrap tone={tone} label={verdict.text} />
}

function ResultCell({
  cell,
  label,
  select,
}: Readonly<{ cell: Cell; label: string; select: (id: string) => void }>) {
  if (!cell)
    return (
      <span className="text-muted-foreground">
        <span aria-hidden="true">—</span>
        <span className="sr-only">No goal for this month</span>
      </span>
    )
  const { actual, target, verdict } = cell
  const result =
    actual === null ? 'No figure, target ' + target : actual + ' of ' + target
  return (
    <Button
      type="button"
      variant="link"
      size="inline"
      touch
      id={'result-' + cell.id}
      aria-label={label + ', ' + result + ', ' + verdict.text}
      onClick={() => select(cell.id)}
    >
      <span className="flex flex-col items-center gap-0.5 text-xs tabular-nums sm:text-sm">
        <span
          className={cn(
            'inline-flex flex-wrap items-center justify-center gap-x-0.5',
            verdict.kind === 'met' ? TONE_INK.positive : 'text-foreground',
          )}
        >
          {verdict.kind === 'met' ? (
            <Check aria-hidden="true" className="size-3" />
          ) : null}
          {actual === null ? (
            '—'
          ) : (
            <>
              {actual}
              <span className="text-muted-foreground">/</span>
              {target}
            </>
          )}
        </span>
        {verdict.kind === 'missed' ? (
          <span className="text-xs font-normal whitespace-normal text-muted-foreground">
            {verdict.text}
          </span>
        ) : null}
      </span>
    </Button>
  )
}

export function PortalGoalResultsGrid({
  comparison,
  select,
}: Readonly<{ comparison: Comparison; select: (id: string) => void }>) {
  const { visible, rows } = comparison
  return (
    <div className="@container flex flex-col gap-3">
      <Table aria-label="Actual and target by month" className="table-fixed">
        <TableHeader>
          <TableRow className="border-0 bg-muted/50 hover:bg-muted/50">
            <TableHead
              scope="col"
              className="w-[36%] rounded-l-md px-1 text-xs text-muted-foreground @xl:px-3"
            >
              Goal
            </TableHead>
            {visible.map((month) => (
              <TableHead
                scope="col"
                key={month.key}
                className="px-0 text-center text-xs text-muted-foreground"
              >
                <span aria-hidden="true">{month.short}</span>
                <span className="sr-only">{month.full}</span>
              </TableHead>
            ))}
            <TableHead
              scope="col"
              className="hidden w-[22%] rounded-r-md text-xs text-muted-foreground @3xl:table-cell"
            >
              Status
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableHead
                scope="row"
                className="px-1 py-3 text-[13px] whitespace-normal [overflow-wrap:anywhere] @xl:px-3 @xl:text-sm"
              >
                {row.name}
                <span className="block text-xs font-normal text-muted-foreground">
                  {row.measure}
                </span>
              </TableHead>
              {visible.map((month, index) => (
                <TableCell key={month.key} className="px-0 py-2 text-center">
                  <ResultCell
                    cell={row.cells[index] ?? null}
                    label={[row.name, row.measure, month.full].join(', ')}
                    select={select}
                  />
                </TableCell>
              ))}
              <TableCell className="hidden whitespace-normal @3xl:table-cell">
                <MonthStatus cell={row.cells.at(-1) ?? null} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-sm text-muted-foreground">
        Each month shows the actual figure and its target. A dash means no figure is
        available. Select a result to check the target and when it was counted.
      </p>
    </div>
  )
}
