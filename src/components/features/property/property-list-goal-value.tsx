// The Properties list's "Google goal" cell (decision 13), from the stored goal
// the fleet read carries: a goal's target and status open the goal's page,
// "Set goal" opens the wizard on the Goals page, and a dash says there is
// neither. In the table the target and the status are two deliberate lines
// (the target never breaks; the longest status, "New reviews too low", gets a
// line of its own); stacked on a phone they are one quiet line of the row,
// "Goal: 4.5 · On pace", whose link is padded into a tap target that stays inside
// the row's gaps. "Set goal" is the column's one action, so it is in the medium
// weight with a chevron that says it goes on (to the wizard), in the text's ink as
// every link in a row but the name (`row-link.ts`). It is not an add, so not a Plus
// (`AddAction`), and the chevron is the sidebar's, already in first paint.
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { RATING_GOAL_ARRIVAL_SEARCH } from '#/contexts/reporting/rating-goals/ui/rating-goal-arrival-search'
import { Skeleton } from '#/components/ui/skeleton'
import { ROW_FIGURE_LINK } from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { googleGoalCell } from './property-list-goal'
import type {
  DataState,
  PropertyComparison,
} from '../../../contexts/property/lifecycle/ui/list/property-list-view'

/** Stacked on a phone the link is the 44px target; in the table it is the text it holds. */
const PHONE_TAP_AREA = 'max-md:min-h-(--control-touch) max-md:min-w-(--control-touch)'

/** The table's column header names the figure; stacked, its own label does. */
const GOAL_LABEL = (
  <>
    <span aria-hidden="true" className="@4xl:hidden">
      Goal:
    </span>
    <span className="sr-only">Google goal: </span>
  </>
)

/** Stacked, the label and the link are level; in the table only the link is drawn. */
const LABELLED = '@max-4xl:inline-flex @max-4xl:items-center @max-4xl:gap-1'

/**
 * "4.5" over "On pace" in the table (the goal's page), "Set goal" (the wizard),
 * or a dash. Stacked on a phone it is one quiet line, named "Goal"; in
 * the table the column header names it.
 */
export function GoogleGoalValue({
  comparison,
  fleet,
  propertyId,
  propertyName,
}: Readonly<{
  comparison: PropertyComparison | undefined
  fleet: DataState
  propertyId: string
  propertyName: string
}>) {
  const { can } = usePermissions()
  if (!comparison) {
    return fleet === 'loading' ? (
      <Skeleton className="h-4 w-20" aria-hidden="true" />
    ) : null
  }
  const cell = googleGoalCell(comparison.ratingGoal, can('goal.create'))
  if (cell.kind === 'none') {
    return (
      <span className={cn('text-muted-foreground', LABELLED)}>
        {GOAL_LABEL}
        <span aria-hidden="true">–</span>
        <span className="sr-only">none</span>
      </span>
    )
  }
  if (cell.kind === 'set') {
    return (
      <span className={LABELLED}>
        {GOAL_LABEL}
        <Link
          to="/properties/$propertyId/goals"
          params={{ propertyId }}
          search={RATING_GOAL_ARRIVAL_SEARCH}
          aria-label={`Set goal: Google rating goal for ${propertyName}`}
          className={cn(
            'inline-flex items-center gap-1 align-middle font-medium whitespace-nowrap',
            PHONE_TAP_AREA,
            ROW_FIGURE_LINK,
          )}
        >
          Set goal
          <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
        </Link>
      </span>
    )
  }
  return (
    <span className={LABELLED}>
      {GOAL_LABEL}
      <Link
        to="/properties/$propertyId/goals/google-rating"
        params={{ propertyId }}
        aria-label={`${cell.text}: Google rating goal for ${propertyName}`}
        className={cn(
          'inline-flex items-center align-middle tabular-nums @4xl:flex-col @4xl:items-start @4xl:gap-0.5',
          PHONE_TAP_AREA,
          ROW_FIGURE_LINK,
        )}
      >
        <span className="whitespace-nowrap @4xl:font-medium">{cell.target}</span>
        {cell.status === null ? null : (
          <span className="@4xl:text-xs @4xl:text-muted-foreground">
            <span aria-hidden="true" className="mx-1 @4xl:hidden">
              ·
            </span>
            {cell.status}
          </span>
        )}
      </Link>
    </span>
  )
}
