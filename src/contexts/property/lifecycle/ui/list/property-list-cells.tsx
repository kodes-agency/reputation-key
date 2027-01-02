// The Properties list's cells (docs/plan/property-list-table.md rows 4–8).
//
// Only the property name keeps the link accent: it is the row's one way to open
// the property. The attention and setup cells are links too, but figures must
// not turn purple, so those links name their ink;
// what is late or escalated is red.
import { Link } from '@tanstack/react-router'
import { Building2, Check, Link2Off } from 'lucide-react'
import { DotSeparated } from '#/components/ui/dot-separated'
import { RatingFigure } from '#/components/ui/rating-figure'
import { StatusBadge } from '#/components/ui/status-badge'
import { Skeleton } from '#/components/ui/skeleton'
import {
  PHONE_LINK_TOUCH,
  ROW_FIGURE_LINK,
  ROW_NAME_LINK,
} from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'
import { PROPERTY_LIFECYCLE_STATUS } from '#/contexts/property/lifecycle/ui/property-lifecycle-model'
import {
  propertySetupStepLabel,
  propertySetupStepSearch,
  propertySetupStepTarget,
} from '../../../../../components/features/property-setup/property-setup-steps'
import {
  attentionQualifiers,
  googleLinkNotice,
  type DataState,
  type PropertyAttention,
  type PropertyComparison,
  type PropertyListRow,
  type PropertySetupProgress,
} from './property-list-view'
import { formatNumber, formatShortDate } from '#/shared/format/format'

/** A link that keeps its own display and still reaches 44 px on a phone. */
const PHONE_TOUCH_BOX =
  'max-md:min-h-(--control-touch) max-md:min-w-(--control-touch) max-md:content-center'

function Pending({ className }: Readonly<{ className?: string }>) {
  return <Skeleton className={cn('h-4', className)} aria-hidden="true" />
}

export function PropertyNameCell({ row }: Readonly<{ row: PropertyListRow }>) {
  const { property } = row
  const notice = googleLinkNotice(property.googleBindingState)
  const location = property.address?.trim() || row.country
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground @6xl:flex">
        <Building2 className="size-4" aria-hidden="true" />
      </span>
      {/* Stacked, the gap is the grid's own: the address is level with the review count. */}
      <div className="flex min-w-0 flex-col gap-0.5 @max-4xl:gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            to="/properties/$propertyId"
            params={{ propertyId: property.id }}
            className={cn('truncate font-medium', PHONE_LINK_TOUCH, ROW_NAME_LINK)}
          >
            {property.name}
          </Link>
          {row.paused ? (
            <StatusBadge status="suspended" map={PROPERTY_LIFECYCLE_STATUS} />
          ) : null}
        </div>
        {location || notice ? (
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {location ? (
              <span className="truncate" title={location}>
                {location}
              </span>
            ) : null}
            {notice ? (
              <Link
                to="/properties/$propertyId/settings/google"
                params={{ propertyId: property.id }}
                aria-label={`${notice} for ${property.name}`}
                className={cn(
                  'inline-flex items-center gap-1 font-medium text-warn',
                  PHONE_TOUCH_BOX,
                  ROW_NAME_LINK,
                )}
              >
                <Link2Off className="size-3" aria-hidden="true" />
                {notice}
              </Link>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  )
}

type FigureProps = Readonly<{
  comparison: PropertyComparison | undefined
  fleet: DataState
}>

/** No Google numbers for the Property's current binding: a dash, named for a screen reader. */
function NoGoogleNumbers({ what }: Readonly<{ what: string }>) {
  return (
    <span className="text-muted-foreground">
      <span aria-hidden="true">–</span>
      <span className="sr-only">{what}</span>
    </span>
  )
}

/**
 * Google's own number (decision 16). Numbers more than a day old, or read
 * while Google is not linked, are Google's last ones: they keep their date.
 */
export function RatingValue({
  comparison,
  fleet,
  now,
}: FigureProps & Readonly<{ now: Date }>) {
  if (!comparison)
    return fleet === 'loading' ? <Pending className="ml-auto w-10" /> : null
  const { google } = comparison
  if (google === null) return <NoGoogleNumbers what="No rating from Google yet" />
  if (google.shows === null) {
    return <span className="text-muted-foreground">No reviews</span>
  }
  const asOf = google.current
    ? null
    : formatShortDate(google.asOf, comparison.timezone, now)
  return (
    <span className="inline-flex flex-col items-end">
      <RatingFigure value={google.shows} className="font-medium" />
      {asOf === null ? null : (
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          as of {asOf}
        </span>
      )}
    </span>
  )
}

/** Google's own review count. */
export function ReviewsValue({ comparison, fleet }: FigureProps) {
  if (!comparison)
    return fleet === 'loading' ? <Pending className="ml-auto w-12" /> : null
  if (comparison.google === null) {
    return <NoGoogleNumbers what="No review count from Google yet" />
  }
  const count = comparison.google.reviewCount
  return (
    <span className="tabular-nums">
      {formatNumber(count)}
      {/* The column header names the figure in the table; stacked, the words do. */}
      <span className="@4xl:sr-only"> {count === 1 ? 'review' : 'reviews'}</span>
    </span>
  )
}

type RowIdentity = Readonly<{ propertyId: string; propertyName: string }>

/**
 * The late replies' own way in, to the one due first. The Inbox's open queue is
 * the fallback while no such item is known.
 */
function OverdueLink({
  attention: { overdue, oldestOverdueItemId },
  propertyId,
  propertyName,
}: RowIdentity & Readonly<{ attention: PropertyAttention }>) {
  const opens = overdue === 1 ? 'open the reply' : 'open the most overdue one'
  return (
    <Link
      to="/properties/$propertyId/reviews"
      params={{ propertyId }}
      search={{ queue: 'open', itemId: oldestOverdueItemId ?? undefined }}
      aria-label={`${overdue} overdue at ${propertyName}: ${opens}`}
      className={cn(
        PHONE_LINK_TOUCH,
        ROW_FIGURE_LINK,
        'text-xs font-medium text-negative',
      )}
    >
      {overdue} overdue
    </Link>
  )
}

/**
 * What waits at a Property: the open items, the late replies among them, then the
 * facts with no page of their own. The links are siblings, so each has its own
 * tap target and its own name.
 */
export function AttentionValue({
  comparison,
  fleet,
  propertyId,
  propertyName,
}: FigureProps & RowIdentity) {
  if (!comparison) return fleet === 'loading' ? <Pending className="w-16" /> : null
  const { attention } = comparison
  if (attention.total === 0) {
    // Small in the table, as the other words of this column are, so the one line
    // takes little from the columns beside it.
    return (
      <span className="text-muted-foreground @4xl:text-xs @4xl:whitespace-nowrap">
        Nothing needs attention
      </span>
    )
  }
  const qualifiers = attentionQualifiers(attention)
  const { itemsToTriage } = attention
  if (itemsToTriage === 0) {
    // The total is open items plus goals, so only goals are left to name.
    const goals = qualifiers.map((qualifier) => qualifier.text).join(', ')
    return (
      <Link
        to="/properties/$propertyId/goals"
        params={{ propertyId }}
        search={{ view: 'active' }}
        hash="portal-goals"
        aria-label={`${goals} at ${propertyName}`}
        className={cn('text-xs', PHONE_LINK_TOUCH, ROW_FIGURE_LINK)}
      >
        {goals}
      </Link>
    )
  }
  const noun = itemsToTriage === 1 ? 'open item' : 'open items'
  return (
    <DotSeparated
      items={[
        <Link
          key="open"
          to="/properties/$propertyId/reviews"
          params={{ propertyId }}
          search={{ queue: 'open' }}
          aria-label={`${itemsToTriage} ${noun} at ${propertyName}`}
          className={cn(PHONE_LINK_TOUCH, ROW_FIGURE_LINK)}
        >
          <span className="font-semibold tabular-nums">{itemsToTriage}</span>
          {/* The column header names the figure in the table; stacked, the words do. */}
          <span className="text-muted-foreground @4xl:hidden"> {noun}</span>
        </Link>,
        attention.overdue > 0 ? (
          <OverdueLink
            key="overdue"
            attention={attention}
            propertyId={propertyId}
            propertyName={propertyName}
          />
        ) : null,
        ...qualifiers.map((qualifier) => (
          <span
            key={qualifier.text}
            className={cn(
              'text-xs',
              qualifier.urgent ? 'font-medium text-negative' : 'text-muted-foreground',
            )}
          >
            {qualifier.text}
          </span>
        )),
      ]}
    />
  )
}

function Segments({ done, total }: Readonly<{ done: number; total: number }>) {
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={cn(
            'h-1.5 w-2.5 rounded-[2px]',
            index < done ? 'bg-foreground/70' : 'bg-border',
          )}
        />
      ))}
    </span>
  )
}

/**
 * The cell while setup is being read: the two lines it will have, so the row
 * does not grow when the figures arrive (a one-line bar became a progress line
 * and a next-step line, 63 to 79 px, and the rows below moved with it).
 */
function SetupPending() {
  return (
    <span className="flex flex-col gap-0.5" aria-hidden="true">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-4 w-32" />
    </span>
  )
}

/**
 * The next step is one line, whatever it says: the column is 160 to 176px wide
 * and a longer step ("Connect Google Business Profile") wrapped to a second
 * line, which made the loaded cell taller than the placeholder. The whole step
 * stays in `title`, and the link's `aria-label` already carries it.
 */
const NEXT_STEP_LINE = 'block truncate text-xs text-muted-foreground @3xl:max-w-40'

export function SetupValue({
  setup,
  state,
  propertyId,
  propertyName,
}: Readonly<{
  setup: PropertySetupProgress | undefined
  state: DataState
  propertyId: string
  propertyName: string
}>) {
  if (!setup) return state === 'loading' ? <SetupPending /> : null
  const { completedCount, stepCount } = setup
  // An optional step is named only once no required one is open.
  const step = setup.nextRequiredStep ?? setup.nextStep
  if (step === null) {
    return (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <Check className="size-3.5 text-positive" aria-hidden="true" />
        Done
      </span>
    )
  }
  const next =
    step.status === 'needs_admin'
      ? 'Waiting on an account admin'
      : propertySetupStepLabel(step)
  const progress = (
    <span className="inline-flex items-center gap-2">
      <Segments done={completedCount} total={stepCount} />
      <span className="whitespace-nowrap tabular-nums">
        {completedCount} of {stepCount}
      </span>
    </span>
  )
  const target = step.status === 'pending' ? propertySetupStepTarget(step) : null
  if (target === null) {
    return (
      <span className="flex flex-col gap-0.5">
        {progress}
        <span className={NEXT_STEP_LINE} title={next}>
          {next}
        </span>
      </span>
    )
  }
  return (
    <Link
      to={target}
      params={{ propertyId }}
      search={propertySetupStepSearch(step)}
      aria-label={`Setup ${completedCount} of ${stepCount} at ${propertyName}. Next: ${next}`}
      className={cn(
        'flex flex-col gap-0.5 max-md:min-h-(--control-touch) max-md:justify-center',
        ROW_FIGURE_LINK,
      )}
    >
      {progress}
      <span className={NEXT_STEP_LINE} title={`Next: ${next}`}>
        Next: {next}
      </span>
    </Link>
  )
}
