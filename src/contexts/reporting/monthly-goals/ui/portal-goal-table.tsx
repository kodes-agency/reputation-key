import { Link } from '@tanstack/react-router'
import {
  CalendarClock,
  ChevronRight,
  PanelsTopLeft,
  QrCode,
  Scan,
  Star,
  Target,
} from 'lucide-react'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '#/components/ui/data-table'
import { ROW_NAME_LINK } from '#/components/ui/row-link'
import { RegionError } from '#/components/ui/region-error'
import { Skeleton } from '#/components/ui/skeleton'
import { StatusBadge } from '#/components/ui/status-badge'
import { cn } from '#/shared/class-names/utils'
import { portalGoalRows, type GoalTableInputs } from './portal-goal-table-view'

const ICONS = {
  portal: QrCode,
  portal_group: PanelsTopLeft,
  property: Target,
  calendar: CalendarClock,
  average: Star,
  target: Target,
  several: Scan,
}

export function PortalGoalTable({
  propertyId,
  month,
  failure,
  ...inputs
}: GoalTableInputs &
  Readonly<{
    propertyId: string
    month: string
    failure?: Readonly<{ onRetry: () => void; retrying: boolean }>
  }>) {
  const rows = portalGoalRows(inputs)
  if (rows.length === 0) return null
  return (
    <>
      {failure ? (
        <RegionError message="This month’s figures couldn’t be loaded." {...failure} />
      ) : null}
      <DataTable label="Portal goals" busy={rows.some((row) => row.loading)}>
        <DataTableHeader>
          {['Goal', 'Scope', 'Measure', month, 'Status'].map((label) => (
            <DataTableHead key={label} align={label === 'Status' ? 'end' : 'start'}>
              {label}
            </DataTableHead>
          ))}
        </DataTableHeader>
        <DataTableBody>
          {rows.map((row) => {
            const Icon = ICONS[row.icon]
            const target = row.monthly
              ? ({
                  to: '/properties/$propertyId/goals/portals',
                  params: { propertyId },
                } as const)
              : ({
                  to: '/properties/$propertyId/goals/$goalId',
                  params: { propertyId, goalId: row.id },
                } as const)
            return (
              <DataTableRow key={row.id} className="relative items-center gap-x-2">
                <DataTableCell className="row-span-2 min-w-0 whitespace-normal">
                  <div className="flex items-center gap-2 @4xl:gap-3">
                    <span className="hidden size-8 shrink-0 items-center justify-center rounded-lg bg-muted @xs:flex">
                      <Icon aria-hidden="true" className="size-4" />
                    </span>
                    <span className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
                      <Link
                        {...target}
                        aria-label={
                          row.name === row.measure
                            ? row.name
                            : row.name + ' · ' + row.measure
                        }
                        className={cn(
                          'font-medium after:absolute after:inset-0',
                          ROW_NAME_LINK,
                        )}
                      >
                        {row.name}
                      </Link>
                      <span className="text-xs text-muted-foreground @4xl:hidden">
                        {row.scope} · {row.measure}
                      </span>
                    </span>
                  </div>
                </DataTableCell>
                <DataTableCell className="hidden text-muted-foreground">
                  {row.scope}
                </DataTableCell>
                <DataTableCell className="hidden whitespace-normal text-muted-foreground">
                  {row.measure}
                </DataTableCell>
                <DataTableCell className="col-start-2 row-start-1 max-w-36 justify-self-end text-right font-medium whitespace-normal tabular-nums @4xl:text-left">
                  {row.loading ? <Skeleton className="h-4 w-16" /> : row.figure}
                </DataTableCell>
                <DataTableCell className="col-start-2 row-start-2 max-w-36 text-right">
                  <span className="inline-flex items-center gap-2">
                    {row.loading ? (
                      <Skeleton className="h-4 w-20" />
                    ) : (
                      <StatusBadge {...row.status} wrap />
                    )}
                    <ChevronRight
                      className="hidden size-4 shrink-0 text-muted-foreground @4xl:block"
                      aria-hidden="true"
                    />
                  </span>
                </DataTableCell>
              </DataTableRow>
            )
          })}
        </DataTableBody>
      </DataTable>
    </>
  )
}
